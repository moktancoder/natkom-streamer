'use strict';
// Natkom Streamer supervisor: keeps server.js running 24/7.
//  - restarts the server if it crashes, exits, or stops answering /healthz (hung)
//  - writes everything the server prints to logs/natkom-streamer-YYYY-MM-DD.log (kept 14 days)
//  - reads service/config.json (written by install-service.ps1 / install-linux.sh): ffmpeg path, port, https, maintenance settings
// Started at every boot by the "NatkomStreamer" scheduled task / systemd service, or manually:  node service/supervisor.js
const { spawn, execFileSync } = require('child_process'), fs = require('fs'), path = require('path'), http = require('http'), https = require('https');
const ROOT = path.resolve(__dirname, '..'), IS_WIN = process.platform === 'win32';
let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8').replace(/^\uFEFF/, '')); } catch {}
const env = { ...process.env, NATKOM_SUPERVISED: '1' };
if (cfg.ffmpeg) env.FFMPEG_PATH = cfg.ffmpeg;
if (cfg.port) env.PORT = String(cfg.port);
if (cfg.dataDir) env.NATKOM_DATA = String(cfg.dataDir);   // settings live OUTSIDE the program folder, so updates and re-installs never touch them
if (cfg.https) env.HTTPS = '1';   // encrypted dashboard (login password is no longer sent in the clear)
if (cfg.tlsCert && cfg.tlsKey) { env.TLS_CERT = String(cfg.tlsCert); env.TLS_KEY = String(cfg.tlsKey); }   // your own certificate instead of the self-signed one
if (cfg.host) env.HOST = String(cfg.host);   // 127.0.0.1 (this machine only, default) or 0.0.0.0 (whole network)
if (cfg.maintHour !== undefined) env.MAINT_HOUR = String(cfg.maintHour);
if (cfg.maintRestart) env.MAINT_RESTART = '1';
if (cfg.memLimitMb) env.MEM_LIMIT_MB = String(cfg.memLimitMb);
const PORT = +env.PORT || 5131, SCRIPT = process.env.SUPERVISOR_SCRIPT || path.join(ROOT, 'server.js');   // SCRIPT override is for tests
const HEALTH_MS = +process.env.SUPERVISOR_HEALTH_MS || 30000, GRACE_MS = +process.env.SUPERVISOR_GRACE_MS || 60000, MAX_FAILS = 3;
const LOGDIR = cfg.logDir ? String(cfg.logDir) : path.join(ROOT, 'logs'), KEEP_DAYS = 14, WARN_MS = +process.env.SUPERVISOR_WARN_MS || 3600e3;

// ---- daily log files ----
fs.mkdirSync(LOGDIR, { recursive: true });
let cur = '', out = null;
const day = () => new Date().toLocaleDateString('en-CA');   // YYYY-MM-DD, local time
function write(chunk) {
  const d = day();
  if (d !== cur) {
    cur = d; try { out?.end(); } catch {} out = fs.createWriteStream(path.join(LOGDIR, `natkom-streamer-${d}.log`), { flags: 'a' });
    try { for (const f of fs.readdirSync(LOGDIR)) { const fp = path.join(LOGDIR, f); if (/^(streamhub|natkom-streamer)-.*\.log$/.test(f) && Date.now() - fs.statSync(fp).mtimeMs > KEEP_DAYS * 864e5) fs.rmSync(fp, { force: true }); } } catch {}
  }
  out.write(chunk);
}
const say = m => { const l = `[${new Date().toLocaleString()}] [supervisor] ${m}\n`; write(l); process.stdout.write(l); };

// ---- child process ----
let child = null, stopping = false, killing = false, crashes = 0, startedAt = 0, fails = 0;
function launch() {
  startedAt = Date.now(); fails = 0; killing = false;
  say(`starting server (node ${process.version}, port ${PORT}${cfg.ffmpeg ? ', ffmpeg ' + cfg.ffmpeg : ''})`);
  child = spawn(process.execPath, ['--expose-gc', SCRIPT], { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', write); child.stderr.on('data', write);
  child.on('error', e => say(`cannot start server: ${e.message}`));
  child.on('exit', (code, sig) => {
    say(`server exited (code ${code}, signal ${sig})`); child = null;
    if (stopping) return process.exit(0);
    crashes = Date.now() - startedAt > 60000 ? 0 : crashes + 1;                                   // a long run resets the back-off
    const wait = code === 75 ? 1000 : Math.min(30000, 1000 * 2 ** Math.min(crashes, 5));       // 75 = planned restart (maintenance)
    say(`restarting in ${wait / 1000}s`); setTimeout(launch, wait);
  });
}
function killChild() {
  if (!child) return;
  killing = true;
  const pid = child.pid;
  if (IS_WIN) { try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 8000 }); } catch {} }   // server + all its ffmpeg
  else { child.kill('SIGTERM'); setTimeout(() => { try { process.kill(pid, 'SIGKILL'); } catch {} }, 10000).unref(); }                             // SIGTERM = graceful stop of streams
}

// ---- health: the server must answer /healthz (hang detection) and must really serve the login page ----
function get(p) {
  return new Promise(res => {
    const r = (/^(1|true|yes|on)$/i.test(env.HTTPS || '') ? https : http).get({ host: '127.0.0.1', port: PORT, path: p, timeout: 5000, rejectUnauthorized: false }, x => { let b = ''; x.on('data', d => { if (b.length < 4096) b += d; }); x.on('end', () => res({ status: x.statusCode, body: b })); });
    r.on('timeout', () => { r.destroy(); res(null); }); r.on('error', () => res(null));
  });
}
let pinging = false, lastWarn = 0;
const warnOnce = m => { if (Date.now() - lastWarn > WARN_MS) { lastWarn = Date.now(); say(`WARNING: ${m}`); } };
setInterval(async () => {
  if (pinging || !child || stopping || killing || Date.now() - startedAt < GRACE_MS) return;   // one check at a time
  pinging = true; const h = await get('/healthz'); pinging = false;
  if (h && h.status === 200) {
    fails = 0;
    const l = await get('/login.html');   // a missing web file is only reported: restarting would not fix it and would disturb running streams
    if (!l || l.status !== 200) warnOnce(`the server is running but /login.html answers ${l ? 'HTTP ' + l.status : 'nothing'}. The web files may be missing: reinstall from a complete copy. Streams are not affected.`);
    return;
  }
  if (!killing && ++fails >= MAX_FAILS) { say(`server did not answer /healthz ${fails} times: restarting it`); fails = 0; killChild(); }
}, HEALTH_MS);

const bye = () => { if (stopping) return; stopping = true; say('stop requested'); child ? killChild() : process.exit(0); };
['SIGINT', 'SIGTERM', 'SIGBREAK'].forEach(s => process.on(s, bye));
process.on('uncaughtException', e => say(`supervisor error: ${e.stack || e}`));
launch();
