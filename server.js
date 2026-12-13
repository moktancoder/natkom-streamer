// Natkom Streamer - streaming relay/transcoder. Control plane: Node.js. Media engine: FFmpeg.
const express = require('express'), cookieParser = require('cookie-parser'), jwt = require('jsonwebtoken'),
  bcrypt = require('bcryptjs'), fs = require('fs'), path = require('path'), crypto = require('crypto'),
  { spawn, execFileSync } = require('child_process'), os = require('os'), net = require('net'), dgram = require('dgram'), http = require('http');

const PORT = +process.env.PORT || 5131, HOST = process.env.HOST || '127.0.0.1', FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const USE_HTTPS = /^(1|true|yes|on)$/i.test(process.env.HTTPS || '');   // HTTPS=1 encrypts the login and everything else between browser and server
const DATA = process.env.NATKOM_DATA || process.env.STREAMHUB_DATA || path.join(__dirname, 'data'), HLS = path.join(DATA, 'hls'), DBF = path.join(DATA, 'db.json');
fs.mkdirSync(HLS, { recursive: true });

// ---------- storage (JSON file: no native deps, works on Windows/Linux) ----------
// The whole configuration (users, streams, login secret) lives in ONE file, so it is protected carefully:
//  - every save is atomic (temp file, flush to disk, rename): a power cut or reboot can never leave a half-written file;
//  - the previous good version is kept as db.json.bak and a daily snapshot goes to backups/ (14 days);
//  - a damaged or missing file is restored from those copies (the damaged file is kept, never deleted);
//  - a file that merely cannot be read right now (antivirus lock, permissions) is NEVER replaced by an empty configuration.
const BAKDIR = path.join(DATA, 'backups'), sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
fs.mkdirSync(BAKDIR, { recursive: true });
const readJson = f => {
  const t = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '');   // tolerate a BOM (added by Notepad / PowerShell)
  if (!t.trim()) throw new Error('file is empty');
  const j = JSON.parse(t); if (!j || !Array.isArray(j.users) || !Array.isArray(j.streams)) throw new Error('not a Natkom Streamer configuration');
  return j;
};
const readRetry = f => { for (let i = 0; ; i++) { try { return readJson(f); } catch (e) { if (!['EBUSY', 'EPERM', 'EACCES', 'EMFILE', 'EAGAIN'].includes(e.code) || i >= 9) throw e; sleepSync(300); } } };
const snapshots = () => { try { return fs.readdirSync(BAKDIR).filter(f => /^db-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse().map(f => path.join(BAKDIR, f)); } catch { return []; } };
function loadDb() {
  const fromBackup = why => { for (const c of [DBF + '.bak', ...snapshots()]) { try { return { db: readJson(c), note: `${why}; restored from ${c}` }; } catch {} } return null; };
  if (fs.existsSync(DBF)) {
    try { return { db: readRetry(DBF), note: null }; }
    catch (e) {
      if (!(e instanceof SyntaxError) && !/empty|not a Natkom/.test(e.message)) {   // unreadable right now: do not touch anything, let the supervisor retry
        console.error(`[config] cannot read ${DBF}: ${e.message}. Not starting with an empty configuration; will retry.`); process.exit(1);
      }
      const bad = path.join(DATA, `db.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
      try { fs.copyFileSync(DBF, bad); } catch {}
      return fromBackup(`${DBF} was damaged (${e.message}); the damaged file was kept as ${bad}`)
        || { db: null, note: `${DBF} was damaged (${e.message}) and no backup could be read. The damaged file was kept as ${bad}. Starting with an empty configuration.` };
    }
  }
  return fromBackup(`${DBF} was missing`) || { db: null, note: null };   // null note = a genuine first run
}
const loaded = loadDb();
let db = loaded.db || { users: [], streams: [], secret: crypto.randomBytes(32).toString('hex') };
if (loaded.note) console.log(`[config] ${loaded.note}`);
db.streams = db.streams.filter(s => s.input && s.outputs); // drop streams from the older single-protocol format
function snapshot(force) {   // one snapshot per day, newest 14 kept
  const f = path.join(BAKDIR, `db-${new Date().toLocaleDateString('en-CA')}.json`);
  try {
    if (force || !fs.existsSync(f)) fs.copyFileSync(DBF, f);
    for (const o of fs.readdirSync(BAKDIR).filter(x => /^db-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().slice(0, -14)) fs.rmSync(path.join(BAKDIR, o), { force: true });
  } catch {}
}
function save() {
  const tmp = DBF + '.tmp', fd = fs.openSync(tmp, 'w');
  try { fs.writeSync(fd, JSON.stringify(db, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  try { readJson(DBF); fs.copyFileSync(DBF, DBF + '.bak'); } catch {}   // keep the previous good version (never copy a damaged file over the good backup)
  for (let i = 0; ; i++) { try { fs.renameSync(tmp, DBF); break; } catch (e) { if (i >= 9 || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e; sleepSync(200); } }
  snapshot();
}
const uid = () => crypto.randomBytes(6).toString('hex');
if (loaded.db && loaded.note) { save(); console.log('[config] the configuration file was repaired from the backup'); }   // write the recovered configuration back to disk
if (!db.users.length) {
  db.users.push({ id: uid(), username: 'admin', hash: bcrypt.hashSync('admin123', 10), role: 'admin' });
  save(); console.log('First run: created user admin / admin123  (change it in Users tab)');
} else if (fs.existsSync(DBF)) snapshot();

// Recursive deletes are only ever allowed INSIDE the HLS work folder, so a wrong path can never remove program or data files.
function safeRmHls(target) {
  const rel = path.relative(path.resolve(HLS), path.resolve(String(target)));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  fs.rmSync(target, { recursive: true, force: true }); return true;
}

// ---------- RBAC ----------
const PERMS = {
  admin:      ['stream:view', 'stream:write', 'stream:control', 'user:manage', 'system:view', 'system:config'],
  operator:   ['stream:view', 'stream:write', 'stream:control', 'system:view'],
  technician: ['stream:view', 'stream:control', 'system:view'],   // can start/stop only
  viewer:     ['stream:view', 'system:view'],
};
const PRESETS = { source: {}, '1080p': { h: 1080, k: 5000 }, '720p': { h: 720, k: 2800 }, '480p': { h: 480, k: 1200 }, '360p': { h: 360, k: 700 } };
const PROTOCOLS = ['udp', 'mpegts', 'rtmp', 'srt', 'hls'];

const app = express();
app.use(express.json(), cookieParser());
const auth = (req, res, next) => {
  try {
    const t = jwt.verify(req.cookies.token, db.secret);
    const u = db.users.find(x => x.id === t.id);
    if (!u) throw 0;
    req.user = u; next();
  } catch { res.status(401).json({ error: 'Not signed in' }); }
};
const need = perm => (req, res, next) =>
  PERMS[req.user.role]?.includes(perm) ? next() : res.status(403).json({ error: 'Your role cannot do this' });
const pub = u => ({ id: u.id, username: u.username, role: u.role });

// ---------- system monitoring (CPU, memory, disk, network of this machine) ----------
const monitor = require('./monitor')({
  dataDir: DATA,
  getApp: () => {   // which ffmpeg processes belong to running streams
    const pidList = []; let live = 0;
    for (const S of Object.values(sess)) { if (S.istate === 'live') live++; if (S.ingest && S.ingest.pid) pidList.push(S.ingest.pid); for (const x of S.outs) if (x.proc && x.proc.pid) pidList.push(x.proc.pid); }
    return { streams: Object.keys(sess).length, live, pids: pidList };
  },
});

// ---------- passwords are encrypted in the browser before they are sent ----------
// The browser fetches a public key plus a one-time code, encrypts the password with it (RSA-OAEP) and sends only the encrypted text.
// A proxy or a log then shows an unreadable blob instead of the password, and a copied blob cannot be replayed (the code works once, for 2 minutes).
// The private key lives only in memory and is replaced on every start.
const SEAL = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SEAL_PUB = SEAL.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const SEAL_CODES = new Map();
app.get('/api/key', (req, res) => {
  const now = Date.now();
  if (SEAL_CODES.size > 500) for (const [k, t] of SEAL_CODES) if (t < now) SEAL_CODES.delete(k);
  if (SEAL_CODES.size > 5000) return res.status(429).json({ error: 'Too many requests, try again in a minute' });
  const nonce = crypto.randomBytes(16).toString('hex'); SEAL_CODES.set(nonce, now + 120000);
  res.set('Cache-Control', 'no-store'); res.json({ key: SEAL_PUB, nonce });
});
function unseal(req, res, next) {
  const body = req.body || {};
  if (body.enc === undefined) {   // no encrypted part: fine on plain HTTP (old browsers), refused on HTTPS so a password is never accepted in the clear
    if (USE_HTTPS && body.password !== undefined) return res.status(400).json({ error: 'Please reload the page and try again' });
    return next();
  }
  try {
    const m = JSON.parse(crypto.privateDecrypt({ key: SEAL.privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(String(body.enc), 'base64')).toString('utf8'));
    const exp = SEAL_CODES.get(m.n); SEAL_CODES.delete(m.n);
    if (!exp || exp < Date.now()) throw new Error('expired');
    delete m.n; delete body.enc; req.body = { ...body, ...m };
    next();
  } catch { res.status(400).json({ error: 'The page has expired. Reload it and try again' }); }
}

// ---------- auth ----------
app.post('/api/login', unseal, (req, res) => {
  const u = db.users.find(x => x.username === req.body.username);
  if (!u || !bcrypt.compareSync(req.body.password || '', u.hash)) return res.status(401).json({ error: 'Wrong username or password' });
  res.cookie('token', jwt.sign({ id: u.id }, db.secret, { expiresIn: '8h' }), { httpOnly: true, sameSite: 'strict', secure: USE_HTTPS });
  res.json(pub(u));
});
app.post('/api/logout', (req, res) => { res.clearCookie('token'); res.json({ ok: 1 }); });
app.get('/api/me', auth, (req, res) => res.json({ ...pub(req.user), perms: PERMS[req.user.role], presets: Object.keys(PRESETS), protocols: PROTOCOLS }));

// ---------- FFmpeg command builder ----------
// Every endpoint: protocol + mode.  mode 'listen' = we open a socket (bind to chosen interface), 'connect' = we dial out.
//   input : listen = sender pushes to us, connect = we pull.   output: connect = we push, listen = clients pull from us.
const OUTFMT = { udp: 'mpegts', mpegts: 'mpegts', srt: 'mpegts', rtmp: 'flv' };
const mask = s => String(s).replace(/(passphrase=)[^&\s]*/g, '$1***');

function mkUrl(e, dir) {
  if (e.protocol === 'hls') return e.url;
  const listen = e.mode === 'listen', host = e.host || (listen ? '0.0.0.0' : '127.0.0.1');
  const pa = e.path ? '/' + e.path.replace(/^\/+/, '') : '';
  const q = [];
  if (e.protocol === 'udp') {
    if (e.iface) q.push('localaddr=' + e.iface);               // pick outgoing / multicast interface
    dir === 'in' ? q.push('fifo_size=5000000', 'overrun_nonfatal=1') : q.push('pkt_size=1316');
  }
  if (e.protocol === 'srt') { q.push('mode=' + (listen ? 'listener' : 'caller')); if (e.streamid) q.push('streamid=' + e.streamid); }   // e.g. srt://host:8889?streamid=stream
  if (e.protocol === 'mpegts' && listen) q.push('listen=1');
  if (e.params) q.push(e.params.replace(/^[?&]/, ''));
  return `${e.protocol === 'mpegts' ? 'tcp' : e.protocol}://${host}:${e.port}${pa}${q.length ? '?' + q.join('&') : ''}`;
}
const hlsPlayUrl = (s, o) => o.port
  ? `http://${!o.host || o.host === '0.0.0.0' ? 'localhost' : o.host}:${o.port}/${s.id}/${o.id}/index.m3u8`
  : `http://localhost:${PORT}/hls/${s.id}/${o.id}/index.m3u8`;

// Extra HTTP servers so HLS output can be served on a chosen interface:port
const hlsSrv = {};
function ensureHls(host, port, id) {
  const k = `${host || '0.0.0.0'}:${port}`; if (hlsSrv[k]) return;
  const root = path.resolve(HLS);
  const srv = http.createServer((q, r) => {
    r.setHeader('Access-Control-Allow-Origin', '*'); r.setHeader('Cache-Control', 'no-cache');
    let f; try { f = path.join(root, decodeURIComponent(q.url.split('?')[0])); } catch { r.statusCode = 400; return r.end(); }
    if (!path.resolve(f).startsWith(root)) { r.statusCode = 403; return r.end(); }
    fs.readFile(f, (e, d) => {
      if (e) { r.statusCode = 404; return r.end(); }
      r.setHeader('Content-Type', f.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : f.endsWith('.ts') ? 'video/mp2t' : 'application/octet-stream'); r.end(d);
    });
  });
  srv.on('error', e => { log(id, `HLS server ${k}: ${e.message}`); delete hlsSrv[k]; });
  srv.listen(port, host || '0.0.0.0'); hlsSrv[k] = srv;
}

// ---------- process manager ----------
// Architecture: ONE ingest ffmpeg (input -> MPEG-TS on stdout, no re-encode) -> Node fan-out -> ONE ffmpeg PER OUTPUT (stdin).
// Outputs are isolated: a listener output waiting for a client, or a crashed push, never blocks the input or other outputs.
const BASE = ['-hide_banner', '-loglevel', process.env.FF_LOGLEVEL || 'warning', '-fflags', '+genpts'];
function ingestArgs(s) {
  const i = s.input, a = [...BASE];
  if (i.protocol === 'rtmp' && i.mode === 'listen') a.push('-listen', '1');
  if (i.protocol === 'hls') a.push('-re');
  a.push('-probesize', '3000000', '-analyzeduration', '3000000', '-i', mkUrl(i, 'in'), '-map', '0:v:0?', '-map', '0:a:0?', '-c', 'copy', '-f', 'mpegts', '-flush_packets', '1', 'pipe:1');
  return a;
}
function outArgs(s, o) {
  const a = [...BASE, '-probesize', '1000000', '-analyzeduration', '1000000', '-f', 'mpegts', '-i', 'pipe:0', '-map', '0:v:0?', '-map', '0:a:0?'];
  const p = PRESETS[o.rendition] || {};
  if (p.h) a.push('-c:v', 'libx264', '-preset', 'veryfast', '-vf', `scale=-2:${p.h}`, '-b:v', p.k + 'k', '-maxrate', p.k + 'k',
    '-bufsize', p.k * 2 + 'k', '-g', '50', '-sc_threshold', '0', '-c:a', 'aac', '-b:a', '128k');
  else a.push('-c', 'copy');
  if (o.protocol === 'hls') {
    const hls = ['-f', 'hls', '-hls_time', '2', '-hls_list_size', '6'];
    if (o.mode === 'listen') {
      const dir = path.join(HLS, s.id, o.id); safeRmHls(dir); fs.mkdirSync(dir, { recursive: true });
      a.push(...hls, '-hls_flags', 'delete_segments+independent_segments', '-hls_segment_filename', path.join(dir, 'seg_%05d.ts'), path.join(dir, 'index.m3u8'));
      if (o.port) ensureHls(o.host, o.port, s.id);
    } else a.push(...hls, '-hls_flags', 'independent_segments', '-method', 'PUT', '-http_persistent', '1', o.url);
  } else {
    if (o.protocol === 'rtmp' && o.mode === 'listen') a.push('-listen', '1');
    a.push('-f', OUTFMT[o.protocol], mkUrl(o, 'out'));
  }
  return a;
}

const sess = {}, logs = {}, ended = {};
const log = (id, line) => { (logs[id] ||= []).push(`[${new Date().toLocaleTimeString()}] ${line}`); if (logs[id].length > 1000) logs[id].shift(); };
const eachLine = (d, f) => d.toString().split(/\r?\n/).filter(Boolean).forEach(f);

// remember child PIDs so ffmpeg left over from a crashed/closed server is stopped on the next start
const IS_WIN = process.platform === 'win32', sleep = ms => new Promise(r => setTimeout(r, ms));
// Kill a process AND everything it started. Needed because "ffmpeg" is often a launcher (Chocolatey/Scoop shim, wrapper script):
// killing only the launcher leaves the real ffmpeg running and still holding its port. Windows: taskkill /T. Linux/macOS: process group.
function killTreeSync(pid, force) {
  if (!pid) return;
  try {
    if (IS_WIN) execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 8000 });
    else { try { process.kill(-pid, force ? 'SIGKILL' : 'SIGTERM'); } catch { process.kill(pid, force ? 'SIGKILL' : 'SIGTERM'); } }
  } catch {}
}
const groupAlive = pid => { if (IS_WIN) return false; try { process.kill(-pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const PIDF = path.join(DATA, 'pids.json'), BOOT = Math.round((Date.now() - os.uptime() * 1000) / 60000), pids = new Set();
const savePids = () => { try { fs.writeFileSync(PIDF, JSON.stringify({ boot: BOOT, pids: [...pids] })); } catch {} };
try { const j = JSON.parse(fs.readFileSync(PIDF, 'utf8')); if (Math.abs(j.boot - BOOT) <= 2) j.pids.forEach(p => { killTreeSync(p, true); console.log('Stopped leftover ffmpeg process', p); }); } catch {}
function run(args) {
  const p = spawn(FFMPEG, args, { windowsHide: true, detached: !IS_WIN });   // detached = own process group on Linux/macOS, so the whole tree can be killed
  if (p.pid) { pids.add(p.pid); savePids(); p.once('exit', () => { pids.delete(p.pid); savePids(); }); }
  return p;
}
// Stop a process tree and WAIT until it is really gone (so its ports are released before anything is started again).
const kill = async p => {
  if (!p || p.failed || !p.pid) return;
  const gone = () => (p.exitCode !== null || !!p.signalCode) && !groupAlive(p.pid);
  if (gone()) return;
  killTreeSync(p.pid, IS_WIN);                                        // Windows: /F straight away. Others: polite SIGTERM first
  for (let i = 0; i < 120 && !gone(); i++) await sleep(25);           // up to 3 s
  if (!gone()) { killTreeSync(p.pid, true); for (let i = 0; i < 40 && !gone(); i++) await sleep(25); }
};
process.on('exit', () => Object.values(sess).forEach(S => [S.ingest, ...S.outs.map(x => x.proc)].forEach(p => killTreeSync(p?.pid, true))));

// Natkom Streamer's own ffmpeg processes always read or write "pipe:0"/"pipe:1". Find ones still holding a LISTEN port (left behind by a crash or an old version).
function listFfmpeg() {
  try {
    if (IS_WIN) {
      const o = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name like 'ffmpeg%'\" | ForEach-Object { \"$($_.ProcessId)|$($_.CommandLine)\" }"], { encoding: 'utf8', timeout: 10000, windowsHide: true });
      return o.split(/\r?\n/).filter(Boolean).map(l => { const i = l.indexOf('|'); return { pid: +l.slice(0, i), cmd: l.slice(i + 1) }; });
    }
    return execFileSync('ps', ['-axo', 'pid=,args='], { encoding: 'utf8', timeout: 5000 }).split('\n').map(l => l.trim().match(/^(\d+)\s+(.*)$/)).filter(Boolean)
      .map(m => ({ pid: +m[1], cmd: m[2] })).filter(x => /ffmpeg/.test(x.cmd.split(' ')[0]));
  } catch { return []; }
}
const LISTENS = /mode=listener|-listen 1|listen=1|fifo_size=/;   // markers of a listening/receiving endpoint (never a push to someone else's port)
function reclaimOrphans(port, id, what) {
  const mine = new Set(pids), re = new RegExp(`:${port}(?!\\d)`);
  const hit = listFfmpeg().filter(x => x.pid !== process.pid && !mine.has(x.pid) && /pipe:[01]/.test(x.cmd) && LISTENS.test(x.cmd) && re.test(x.cmd));
  hit.forEach(x => { log(id, `Port ${port} (${what}) was held by a leftover Natkom Streamer ffmpeg (pid ${x.pid}); stopping it`); killTreeSync(x.pid, true); });
  return hit.length;
}


// ---------- port preflight: tell the user clearly when a port/interface cannot be used ----------
const FAM = { udp: 'udp', srt: 'udp', mpegts: 'tcp', rtmp: 'tcp', hls: 'tcp' };   // SRT runs on UDP; RTMP/TCP/HLS on TCP
const BIND_ERR = /-10048|Address already in use|Error number -98\b|EADDRINUSE|unable to create\/configure SRT socket/i;
const isMcast = h => /^2(2[4-9]|3\d)\./.test(h);
function binds(s) {
  const r = [], add = (e, what) => { if (e.mode === 'listen' && (e.protocol !== 'hls' || e.port)) r.push({ fam: FAM[e.protocol], host: e.host || '0.0.0.0', port: e.port, what, own: e.protocol === 'hls' }); };
  add(s.input, 'input'); s.outputs.forEach((o, i) => add(o, 'output ' + (i + 1))); return r;
}
const overlap = (a, b) => a.fam === b.fam && a.port === b.port && (a.host === b.host || a.host === '0.0.0.0' || b.host === '0.0.0.0');
const canBind = (fam, host, port) => new Promise(res => {
  const done = e => res(e ? e.code || e.message : null);
  if (fam === 'udp') { const k = dgram.createSocket({ type: 'udp4', reuseAddr: false }); k.once('error', e => { try { k.close(); } catch {} done(e); }); k.bind(port, host, () => k.close(() => done(null))); }
  else { const k = net.createServer(); k.once('error', done); k.listen(port, host, () => k.close(() => done(null))); }
});
async function preflight(s) {
  const mine = binds(s);
  for (let i = 0; i < mine.length; i++) for (let j = i + 1; j < mine.length; j++)
    if (overlap(mine[i], mine[j])) return `${mine[i].what} and ${mine[j].what} both use port ${mine[i].port}/${mine[i].fam.toUpperCase()}. Give them different ports.`;
  for (const [id, X] of Object.entries(sess)) if (id !== s.id && !X.stopping)
    for (const b of binds(X.def)) for (const m of mine) if (overlap(m, b))
      return `Port ${m.port}/${m.fam.toUpperCase()} (${m.what}) is already used by the running stream "${X.def.name}". Stop it or use another port.`;
  // UDP/other outputs sent "through a network card": the chosen local IP must really belong to this computer
  const localIps = Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' || i.family === 4).map(i => i.address);
  for (const [k, o] of [s.input, ...(s.outputs || [])].entries()) if (o.iface && !localIps.includes(o.iface))
    return `${k === 0 ? 'Input' : 'Output ' + k}: local interface ${o.iface} is not an IP address of this computer. Use one of: ${localIps.join(', ')} (see ipconfig). Is the Ethernet cable connected and the adapter up?`;
  for (const m of mine) {
    if (isMcast(m.host) || m.own) continue;
    let e = await canBind(m.fam, m.host, m.port);
    if (e === 'EADDRINUSE' && reclaimOrphans(m.port, s.id, m.what)) e = await canBind(m.fam, m.host, m.port);   // leftover Natkom Streamer ffmpeg (crash / launcher shim): stop it
    for (let i = 0; i < 14 && e === 'EADDRINUSE'; i++) { await sleep(300); e = await canBind(m.fam, m.host, m.port); }   // a just-stopped ffmpeg can hold its port for a moment
    if (!e) continue;
    const hint = process.platform === 'win32' ? `netstat -ano | findstr :${m.port}` : `ss -lunp | grep :${m.port}`;
    return e === 'EADDRINUSE' ? `Port ${m.port}/${m.fam.toUpperCase()} (${m.what}) is already in use by another program. Find it with: ${hint}`
      : e === 'EADDRNOTAVAIL' ? `${m.host} is not an address of this computer (${m.what}). Pick an interface from the list.` : `Cannot open ${m.host}:${m.port} for ${m.what} (${e}).`;
  }
  return null;
}

const LIMIT = 1.5 * 1024 * 1024;   // max backlog per output; beyond this packets are dropped for that output only
function fanout(S, chunk) {
  const buf = S.rest.length ? Buffer.concat([S.rest, chunk]) : chunk, n = buf.length - buf.length % 188;   // keep TS packets whole
  S.rest = buf.subarray(n); if (!n) return;
  const out = buf.subarray(0, n);
  for (const x of S.outs) { const w = x.proc?.stdin; if (w && w.writable && w.writableLength < LIMIT) w.write(out); }
}

function spawnIngest(s, S) {
  const args = ingestArgs(s); log(s.id, '[input] ' + mask('ffmpeg ' + args.join(' ')));
  const p = run(args); S.ingest = p; S.istate = 'waiting'; let done = false;
  p.stdout.on('data', d => { if (S.istate !== 'live') { S.istate = 'live'; S.ierr = ''; S.outs.forEach((x, i) => spawnOut(s, S, x, i)); } fanout(S, d); });   // outputs open once input is flowing
  p.stderr.on('data', d => eachLine(d, l => { S.ierr = mask(l); if (BIND_ERR.test(l)) p.fatal = true; log(s.id, '[input] ' + mask(l)); }));
  const end = code => {
    if (done) return; done = true; if (S.ingest !== p) return; S.ingest = null;
    log(s.id, `[input] ffmpeg exited (code ${code})`); if (S.stopping) return;
    if (s.autoRestart && !p.failed && !p.fatal) {
      S.istate = 'retrying'; S.rest = Buffer.alloc(0);
      // outputs reopen when the new input is flowing, so timestamps start clean. Wait until the old ones are really gone (ports free) first.
      S.killing = Promise.all(S.outs.map(x => { clearTimeout(x.timer); return kill(x.proc); })).then(() => {
        if (sess[s.id] !== S || S.stopping) return;
        S.t = setTimeout(() => { if (sess[s.id] === S && !S.stopping) spawnIngest(s, S); }, 2000);
      });
    } else { ended[s.id] = p.fatal ? `Input cannot listen: port already in use or interface unavailable. Check the port (${S.ierr})` : `Input ended (code ${code}). ${S.ierr || ''}`.trim(); stop(s.id); }
  };
  p.on('error', e => { p.failed = true; S.ierr = `Cannot run "${FFMPEG}": ${e.message}. Install FFmpeg or set FFMPEG_PATH.`; log(s.id, S.ierr); end(-1); });
  p.on('exit', end);
}
function spawnOut(s, S, x, idx) {
  if (S.stopping) return;
  let args; try { args = outArgs(s, x.o); } catch (e) { x.err = e.message; return log(s.id, `[out ${idx + 1}] ${e.message}`); }
  log(s.id, `[out ${idx + 1}] ` + mask('ffmpeg ' + args.join(' ')));
  const p = run(args); x.proc = p; x.since = Date.now();
  p.stdin.on('error', () => {});
  x.fatal = false;
  p.stderr.on('data', d => eachLine(d, l => { x.err = mask(l); if (BIND_ERR.test(l)) x.fatal = true; log(s.id, `[out ${idx + 1}] ` + mask(l)); }));
  let done = false;
  const end = code => {
    if (done) return; done = true; if (x.proc !== p) return; x.proc = null;
    log(s.id, `[out ${idx + 1}] ffmpeg exited (code ${code})`);
    if (S.stopping || p.failed || x.fatal || S.istate !== 'live' || sess[s.id] !== S) return;
    x.timer = setTimeout(() => spawnOut(s, S, x, idx), code === 0 ? 500 : 2000);   // listener outputs re-open for the next client
  };
  p.on('error', e => { p.failed = true; x.err = e.message; end(-1); });
  p.on('exit', end);
}
async function start(s) {
  const cur = sess[s.id]; if (cur) { if (!cur.stopping) return; await cur.done; }
  delete ended[s.id];
  const bad = await preflight(s); if (bad) { ended[s.id] = bad; log(s.id, 'Cannot start: ' + bad); throw new Error(bad); }
  const S = sess[s.id] = { def: s, since: Date.now(), rest: Buffer.alloc(0), outs: s.outputs.map(o => ({ o, proc: null, since: 0, err: '' })), ingest: null, istate: 'waiting', ierr: '' };
  log(s.id, 'Starting');
  spawnIngest(s, S);
}
function stop(id) {
  const S = sess[id]; if (!S) return Promise.resolve();
  if (S.done) return S.done;
  S.stopping = true; clearTimeout(S.t); S.outs.forEach(x => clearTimeout(x.timer));
  return S.done = Promise.all([S.killing, ...[S.ingest, ...S.outs.map(x => x.proc)].map(kill)]).then(() => { if (sess[id] === S) delete sess[id]; log(id, 'Stopped'); });
}
const restart = async s => { await stop(s.id); await start(s); };

const view = (s, u) => {
  const S = sess[s.id], w = PERMS[u?.role]?.includes('stream:write'), strip = e => ({ ...e, params: w ? e.params : e.params ? '(hidden)' : '' });
  const ost = i => { const x = S?.outs[i]; return !S || S.stopping ? 'stopped' : x.fatal ? 'error' : !x.proc ? (S.istate === 'live' ? 'retrying' : 'idle') : Date.now() - x.since > 2000 ? 'running' : 'starting'; };
  return { ...s, input: strip(s.input), outputs: s.outputs.map(strip),
    state: !S ? 'stopped' : S.stopping ? 'stopping' : S.istate, running: !!S && !S.stopping, inErr: S?.ierr || '', endMsg: S ? '' : ended[s.id] || '',
    uptime: S ? Math.round((Date.now() - S.since) / 1000) : 0, inputDesc: mask(mkUrl(s.input, 'in')),
    outputDesc: s.outputs.map(o => o.protocol === 'hls' && o.mode === 'listen' ? hlsPlayUrl(s, o) : mask(mkUrl(o, 'out'))),
    outState: s.outputs.map((o, i) => ost(i)), outErr: s.outputs.map((o, i) => S?.outs[i]?.err || '') };
};

// ---------- streams API ----------
const MODES_OK = (p, dir) => dir === 'in' ? (p === 'udp' ? ['listen', 'multicast'] : p === 'hls' ? ['connect'] : ['listen', 'connect']) : (p === 'udp' ? ['connect', 'multicast'] : ['listen', 'connect']);
function cleanEp(b, dir) {
  const p = b.protocol, label = dir === 'in' ? 'input' : 'output';
  if (!PROTOCOLS.includes(p)) throw new Error('Unknown protocol');
  if (!MODES_OK(p, dir).includes(b.mode)) throw new Error(`${p.toUpperCase()} ${label} does not support ${b.mode} mode`);
  const e = { protocol: p, mode: b.mode, host: (b.host || '').trim(), iface: (b.iface || '').trim(), port: +b.port || 0,
    path: (b.path || '').trim(), url: (b.url || '').trim(), params: (b.params || '').trim(), streamid: (b.streamid || '').trim() };
  if (p === 'udp' && e.mode === 'multicast') {   // one stream to a group address: any PC on the cable/switch that joins the group receives it
    if (!e.host) e.host = '239.255.10.10';
    if (!isMcast(e.host)) throw new Error('Multicast group must be between 224.0.0.0 and 239.255.255.255, e.g. 239.255.10.10');
    if (!e.iface) throw new Error(`UDP ${label}: for multicast choose the network card (local IP) to ${dir === 'in' ? 'receive' : 'send'} through`);
  }
  if (/[&?\s]/.test(e.streamid)) throw new Error('SRT Stream ID cannot contain spaces, & or ?');
  if (p === 'hls') { if (e.mode === 'connect' && !/^https?:\/\//i.test(e.url)) throw new Error(`HLS ${label} needs an http(s) URL`); }
  else {
    if (!(e.port > 0 && e.port < 65536)) throw new Error(`${p.toUpperCase()} ${label} needs a port (1-65535)`);
    if (e.mode === 'connect' && !e.host) throw new Error(`${p.toUpperCase()} ${label} needs a remote host`);
    if (p === 'rtmp' && !e.path) throw new Error('RTMP needs an app/key path, e.g. live/stream');
  }
  return e;
}
function clean(b) {
  if (!b.name?.trim()) throw new Error('Name is required');
  if (!b.outputs?.length) throw new Error('Add at least one output');
  return { name: b.name.trim(), autoRestart: !!b.autoRestart, input: cleanEp(b.input || {}, 'in'),
    outputs: b.outputs.map(o => ({ ...cleanEp(o, 'out'), id: /^\w{4,16}$/.test(o.id || '') ? o.id : uid(), rendition: PRESETS[o.rendition] ? o.rendition : 'source' })) };
}
const wrap = f => (req, res) => { try { f(req, res); } catch (e) { res.status(400).json({ error: e.message }); } };
const find = (req, res) => db.streams.find(x => x.id === req.params.id) || (res.status(404).json({ error: 'Not found' }), null);

app.get('/healthz', (req, res) => res.json({ ok: 1, web: missingFiles().length === 0, uptime: Math.round(process.uptime()), streams: Object.keys(sess).length }));
app.get('/api/interfaces', auth, (req, res) => {
  const out = [{ name: 'All interfaces', address: '0.0.0.0' }];
  for (const [n, l] of Object.entries(os.networkInterfaces())) for (const i of l) if (i.family === 'IPv4' || i.family === 4) out.push({ name: n, address: i.address });
  res.json(out);
});
app.get('/api/streams', auth, need('stream:view'), (req, res) => res.json(db.streams.map(s => view(s, req.user))));
const aw = f => async (req, res) => { try { await f(req, res); } catch (e) { res.status(400).json({ error: e.message }); } };
app.post('/api/streams', auth, need('stream:write'), wrap((req, res) => {
  const s = { id: uid(), ...clean(req.body) }; db.streams.push(s); save(); res.json(view(s, req.user));
}));
app.put('/api/streams/:id', auth, need('stream:write'), aw(async (req, res) => {
  const s = find(req, res); if (!s) return;
  const c = clean(req.body), was = !!sess[s.id]; await stop(s.id); Object.assign(s, c); save();
  if (was) await start(s);
  res.json(view(s, req.user));
}));
app.delete('/api/streams/:id', auth, need('stream:write'), aw(async (req, res) => {
  await stop(req.params.id); db.streams = db.streams.filter(x => x.id !== req.params.id); save();
  safeRmHls(path.join(HLS, req.params.id)); res.json({ ok: 1 });
}));
app.post('/api/streams/:id/start', auth, need('stream:control'), aw(async (req, res) => { const s = find(req, res); if (s) { await start(s); s.run = true; save(); res.json(view(s, req.user)); } }));
app.post('/api/streams/:id/stop', auth, need('stream:control'), aw(async (req, res) => { const s = db.streams.find(x => x.id === req.params.id); if (s) { s.run = false; save(); } await stop(req.params.id); res.json({ ok: 1 }); }));
app.post('/api/streams/:id/restart', auth, need('stream:control'), aw(async (req, res) => { const s = find(req, res); if (s) { await restart(s); s.run = true; save(); res.json(view(s, req.user)); } }));
app.get('/api/streams/:id/log', auth, need('stream:view'), (req, res) => res.json(logs[req.params.id] || []));

// ---------- users API (admin) ----------
app.get('/api/users', auth, need('user:manage'), (req, res) => res.json(db.users.map(pub)));
app.post('/api/users', auth, need('user:manage'), unseal, wrap((req, res) => {
  const { username, password, role } = req.body;
  if (!username?.trim() || !password || password.length < 6) throw new Error('Username and a password of 6+ characters are required');
  if (!PERMS[role]) throw new Error('Unknown role');
  if (db.users.some(u => u.username === username.trim())) throw new Error('Username already exists');
  const u = { id: uid(), username: username.trim(), hash: bcrypt.hashSync(password, 10), role }; db.users.push(u); save(); res.json(pub(u));
}));
app.put('/api/users/:id', auth, need('user:manage'), unseal, wrap((req, res) => {
  const u = db.users.find(x => x.id === req.params.id); if (!u) throw new Error('Not found');
  const { password, role } = req.body;
  if (role) {
    if (!PERMS[role]) throw new Error('Unknown role');
    if (u.role === 'admin' && role !== 'admin' && db.users.filter(x => x.role === 'admin').length < 2) throw new Error('Keep at least one admin');
    u.role = role;
  }
  if (password) { if (password.length < 6) throw new Error('Password needs 6+ characters'); u.hash = bcrypt.hashSync(password, 10); }
  save(); res.json(pub(u));
}));
app.delete('/api/users/:id', auth, need('user:manage'), wrap((req, res) => {
  const u = db.users.find(x => x.id === req.params.id);
  if (!u) throw new Error('Not found');
  if (u.id === req.user.id) throw new Error('You cannot delete your own account');
  db.users = db.users.filter(x => x.id !== u.id); save(); res.json({ ok: 1 });
}));

// ---------- system monitoring API ----------
app.get('/api/monitor', auth, need('system:view'), (req, res) => { const v = monitor.snapshot(); if (!PERMS[req.user.role].includes('system:config')) delete v.info.dataDir; res.json(v); });   // the settings path is for admins only
app.get('/api/monitor/status', auth, need('system:view'), (req, res) => res.json(monitor.status()));
app.get('/api/monitor/history', auth, need('system:view'), (req, res) => res.json(monitor.history(String(req.query.range || '5m'))));
app.put('/api/monitor/thresholds', auth, need('system:config'), (req, res) => { try { res.json(monitor.setThresholds(req.body)); } catch (e) { res.status(400).json({ error: e.message }); } });
app.post('/api/monitor/events/clear', auth, need('system:config'), (req, res) => { monitor.clearEvents(); res.json({ ok: 1 }); });

// ---------- static ----------
const PUB = path.join(__dirname, 'public'), NEED_FILES = ['index.html', 'login.html', 'seal.js', 'logo.svg'];
const missingFiles = () => NEED_FILES.filter(f => !fs.existsSync(path.join(PUB, f)));
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const brokenPage = m => `<!doctype html><meta charset="utf-8"><title>Natkom Streamer</title><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="font:16px/1.5 Segoe UI,system-ui,sans-serif;max-width:640px;margin:12vh auto;padding:0 20px;color:#0f2542">
<h1 style="color:#0d3f8f">Natkom Streamer is running, but its web files are missing</h1>
<p>Missing: <b>${esc(m.join(', '))}</b><br>Folder checked: <code>${esc(PUB)}</code></p>
<p><b>Your streams and settings are safe</b>: they are stored separately and are not affected. Your running streams keep running.</p>
<p>To fix it, install again from a complete copy of the program: <b>Windows</b> run <code>service\\install.cmd</code>, <b>Linux</b> run <code>sudo bash service/install-linux.sh</code>. This page then disappears by itself.</p></body>`;
let warnedAt = 0;
app.use((req, res, next) => {   // never show a bare "Cannot GET": say what is wrong instead
  if (req.method === 'GET' && (req.path === '/' || req.path.endsWith('.html'))) {
    const m = missingFiles();
    if (m.length) { if (Date.now() - warnedAt > 60000) { warnedAt = Date.now(); console.error(`[ERROR] web files missing in ${PUB}: ${m.join(', ')}. Reinstall from a complete copy.`); } return res.status(503).type('html').send(brokenPage(m)); }
  }
  next();
});
app.use('/hls', (req, res, next) => { res.set('Access-Control-Allow-Origin', '*'); next(); }, express.static(HLS, { setHeaders: r => r.set('Cache-Control', 'no-cache') }));
app.get('/', (req, res) => {
  try { jwt.verify(req.cookies.token, db.secret); } catch { return res.redirect('/login.html'); }
  res.sendFile(path.join(PUB, 'index.html'), e => { if (e && !res.headersSent) res.status(503).type('html').send(brokenPage(['index.html'])); });
});
app.use(express.static(PUB, { index: false }));
app.use((req, res) => {   // unknown address: browsers are sent to the dashboard / login page, API callers get JSON
  if (req.method === 'GET' && (req.headers.accept || '').includes('text/html')) return res.redirect('/');
  res.status(404).json({ error: 'Not found' });
});
app.use((err, req, res, next) => {
  console.error('[request error]', req.method, req.url, err && err.message);
  if (res.headersSent) return next(err);
  res.status(err && err.status || 500).json({ error: 'Server error' });
});
process.on('unhandledRejection', e => console.error('[unhandled rejection]', e && e.stack || e));

// ---------- 24/7 operation: shutdown, resume after reboot, daily maintenance ----------
const MAINT_HOUR = (process.env.MAINT_HOUR ?? '') === '' ? 4 : +process.env.MAINT_HOUR;   // local hour 0-23 for the daily cleanup, -1 = off
const MAINT_RESTART = process.env.MAINT_RESTART === '1', SUPERVISED = process.env.NATKOM_SUPERVISED === '1' || process.env.STREAMHUB_SUPERVISED === '1', MEM_LIMIT_MB = +process.env.MEM_LIMIT_MB || 1024;
const mb = n => Math.round(n / 1048576);
async function shutdown(code) { Object.values(hlsSrv).forEach(x => x.close()); await Promise.all(Object.keys(sess).map(stop)); process.exit(code); }
function restartServer(why) {   // only when a supervisor is there to bring us back; exit code 75 = "restart me"
  if (!SUPERVISED) return console.log(`[maintenance] restart wanted (${why}) but no supervisor is running: skipped`);
  console.log(`[maintenance] restarting server: ${why}`); shutdown(75);
}
// Streams that were running when the server stopped (reboot, crash, update) are started again. After a boot the network card
// may not have its IP yet, so a failed start is retried every 10 s for up to 10 minutes.
async function resumeStreams() {
  const want = db.streams.filter(x => x.run);
  if (want.length) console.log(`Resuming ${want.length} stream(s) that were running before the restart`);
  const one = async (x, n = 0) => {
    if (!x.run || sess[x.id] || !db.streams.includes(x)) return;
    try { await start(x); log(x.id, 'Resumed automatically after server restart'); }
    catch (e) { if (n < 60) setTimeout(() => one(x, n + 1), 10000); }
  };
  for (const x of want) { one(x); await sleep(1500); }
}
// Daily cleanup: never touches a running stream. Trims logs, removes leftover HLS files, forces a garbage collection.
function maintenance(reason = 'daily') {
  const before = process.memoryUsage(), ids = new Set(db.streams.map(x => x.id)); let trimmed = 0, removed = 0;
  for (const id of Object.keys(logs)) { if (!ids.has(id)) { delete logs[id]; continue; } if (logs[id].length > 300) { logs[id] = logs[id].slice(-300); trimmed++; } }
  for (const id of Object.keys(ended)) if (!ids.has(id)) delete ended[id];
  try {
    for (const d of fs.readdirSync(HLS)) {
      const dir = path.join(HLS, d);
      if (!ids.has(d) || !sess[d]) { if (safeRmHls(dir)) removed++; continue; }   // stopped / deleted stream: its segments are not needed
      try { for (const o of fs.readdirSync(dir)) for (const f of fs.readdirSync(path.join(dir, o)))            // running: ffmpeg rotates segments itself, drop only leftovers > 1 h old
        { const fp = path.join(dir, o, f); if (f.endsWith('.ts') && Date.now() - fs.statSync(fp).mtimeMs > 3600e3) { fs.rmSync(fp, { force: true }); removed++; } } } catch {}
    }
  } catch {}
  try { snapshot(true); } catch {}
  if (global.gc) { global.gc(); global.gc(); }
  const after = process.memoryUsage();
  console.log(`[maintenance ${reason}] log lines trimmed on ${trimmed} stream(s), ${removed} HLS item(s) removed, heap ${mb(before.heapUsed)}->${mb(after.heapUsed)} MB, rss ${mb(before.rss)}->${mb(after.rss)} MB${global.gc ? '' : ' (gc not enabled)'}`);
  return { trimmed, removed, before, after };
}
function scheduleMaintenance() {
  if (MAINT_HOUR >= 0 && MAINT_HOUR <= 23) {
    const now = new Date(), next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), MAINT_HOUR, 0, 0); if (next <= now) next.setDate(next.getDate() + 1);
    console.log(`Daily maintenance scheduled for ${next.toLocaleString()}${MAINT_RESTART ? ' (with server restart)' : ''}`);
    setTimeout(() => { maintenance('daily'); if (MAINT_RESTART) restartServer('daily restart'); scheduleMaintenance(); }, next - now).unref();
  }
  setInterval(() => {   // safety net: if memory ever grows past the limit, clean, and if that is not enough restart (streams resume by themselves)
    if (mb(process.memoryUsage().rss) <= MEM_LIMIT_MB) return;
    maintenance('memory guard'); const r = mb(process.memoryUsage().rss); if (r > MEM_LIMIT_MB) restartServer(`memory ${r} MB is over the ${MEM_LIMIT_MB} MB limit`);
  }, 3600e3).unref();
}

// ---------- HTTPS (keeps the password and the login cookie private on the network) ----------
// Uses TLS_CERT / TLS_KEY (PEM files, e.g. from your own CA or Let's Encrypt) if given. Otherwise a self-signed certificate
// is created once in <data>/tls/ and reused. Browsers show a one-time "not trusted" warning for a self-signed certificate;
// the traffic is still encrypted. Install that cert.pem as trusted on your PC to remove the warning.
// The automatic certificate is renewed by itself when it is about to expire or when this machine got a new IP address
// (common on a DHCP server), so the address in the browser keeps matching the certificate.
const ownIps = () => Object.values(os.networkInterfaces()).flat().filter(a => a && (a.family === 'IPv4' || a.family === 4) && !a.internal).map(a => a.address);
function certProblem(pem) {   // returns why the saved certificate should be replaced, or '' if it is fine
  try {
    const x = new crypto.X509Certificate(pem);
    if (new Date(x.validTo).getTime() - Date.now() < 30 * 864e5) return 'it expires within 30 days';
    const miss = ownIps().filter(ip => !x.checkIP(ip));
    if (miss.length) return `it does not cover this machine's address ${miss.join(', ')}`;
    return '';
  } catch (e) { return `it cannot be read (${e.message})`; }
}
async function makeCert(dir, cf, kf) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const ips = ['127.0.0.1', ...ownIps()];
  let pems = null;
  try {   // 1st choice: the "selfsigned" library (pure JavaScript, same on Windows and Linux)
    const g = await Promise.resolve(require('selfsigned').generate([{ name: 'commonName', value: os.hostname() }], {
      days: 3650, keySize: 2048, algorithm: 'sha256',
      extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 2, value: os.hostname() }, ...ips.map(ip => ({ type: 7, ip }))] }],
    }));
    pems = { cert: g.cert, key: g.private };
  } catch (e1) {   // 2nd choice: the openssl program, if it is installed (Ubuntu / Debian have it)
    try {
      const san = ['DNS:localhost', `DNS:${os.hostname()}`, ...ips.map(i => 'IP:' + i)].join(',');
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650', '-sha256', '-subj', '/CN=' + os.hostname(), '-addext', 'subjectAltName=' + san, '-keyout', kf, '-out', cf], { stdio: 'ignore' });
      pems = { cert: fs.readFileSync(cf), key: fs.readFileSync(kf) };
    } catch { throw new Error(`cannot create a certificate (${e1.message}). Run "npm install", or install openssl, or set TLS_CERT and TLS_KEY.`); }
  }
  fs.writeFileSync(cf, pems.cert); fs.writeFileSync(kf, pems.key, { mode: 0o600 });
  return pems;
}
function lockTlsFiles(dir, cf, kf) {   // the private key must be readable by the service account only (Linux / macOS; harmless on Windows)
  try { fs.chmodSync(dir, 0o700); fs.chmodSync(kf, 0o600); fs.chmodSync(cf, 0o644); } catch {}
}
async function loadTls() {
  if (process.env.TLS_CERT && process.env.TLS_KEY) return { cert: fs.readFileSync(process.env.TLS_CERT), key: fs.readFileSync(process.env.TLS_KEY) };
  const dir = path.join(DATA, 'tls'), cf = path.join(dir, 'cert.pem'), kf = path.join(dir, 'key.pem');
  let pems = null;
  if (fs.existsSync(cf) && fs.existsSync(kf)) {
    const cert = fs.readFileSync(cf), why = certProblem(cert);
    if (!why) pems = { cert, key: fs.readFileSync(kf) };
    else { console.log(`[https] making a new self-signed certificate because ${why}`); try { fs.copyFileSync(cf, cf + '.old'); } catch {} }
  }
  if (!pems) { pems = await makeCert(dir, cf, kf); console.log(`[https] created a self-signed certificate: ${cf}`); }
  lockTlsFiles(dir, cf, kf);
  try { const x = new crypto.X509Certificate(pems.cert); console.log(`[https] certificate valid until ${new Date(x.validTo).toISOString().slice(0, 10)}, SHA-256 fingerprint ${x.fingerprint256}`); } catch {}
  return pems;
}

if (require.main === module) {
  (async () => {
  const tls = USE_HTTPS ? await loadTls().catch(e => { console.error(`[ERROR] HTTPS: ${e.message}`); process.exit(1); }) : null;
  const srv = (tls ? require('https').createServer(tls, app) : http.createServer(app)).listen(PORT, HOST, () => {
    console.log(`Natkom Streamer on http${tls ? 's' : ''}://${HOST === '0.0.0.0' ? '<server-ip>' : HOST}:${PORT}` + (HOST === '127.0.0.1' ? '' : tls ? '  (reachable from the network, encrypted: use a firewall, change the admin password)' : '  (reachable from the network WITHOUT encryption: set HTTPS=1, use a firewall, change the admin password)'));
    console.log(`Settings folder: ${DATA}  (${db.users.length} user(s), ${db.streams.length} stream(s) loaded)`);
    const m = missingFiles(); if (m.length) console.error(`[ERROR] web files missing in ${PUB}: ${m.join(', ')}. Reinstall from a complete copy.`);
    resumeStreams(); scheduleMaintenance(); monitor.start();
  });
  srv.on('error', e => { console.error(`[ERROR] cannot listen on ${HOST}:${PORT}: ${e.message}`); process.exit(1); });
  process.on('SIGINT', () => shutdown(0)); process.on('SIGTERM', () => shutdown(0));
  })();
}

module.exports = { monitor, safeRmHls, save, loadDb, missingFiles, resumeStreams, maintenance, db, ended, ingestArgs, outArgs, mkUrl, start, stop, restart, view, sess, logs, HLS, preflight, FFMPEG, hlsSrv };
