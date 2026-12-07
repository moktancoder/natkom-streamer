// Natkom Streamer self-test: verifies every protocol / push / pull combination on THIS machine with YOUR ffmpeg.
//   npm run selftest        (own data folder, ports 41000+; writes selftest-report.txt - send that file if anything fails)
const os = require('os'), path = require('path'), fs = require('fs'), net = require('net'), http = require('http');
process.env.NATKOM_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'natkom-streamer-test-'));
const S = require('./server.js'), { spawn, execSync } = require('child_process');
const sleep = ms => new Promise(r => setTimeout(r, ms)), L = '127.0.0.1', B = 41000, REPORT = [];
const say = s => { console.log(s); REPORT.push(s); };
const ep = (protocol, mode, o = {}) => ({ protocol, mode, host: '', iface: '', port: 0, path: '', url: '', params: '', ...o });
const out = (id, e, rendition = 'source') => ({ id, rendition, ...e });
const udp = (id, port) => out(id, ep('udp', 'connect', { host: L, port }));
const st = (id, input, outputs) => ({ id, name: id, autoRestart: true, input, outputs });
const sh = c => { try { return execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
const strays = () => process.platform === 'win32' ? sh('tasklist /FI "IMAGENAME eq ffmpeg.exe" /FO CSV /NH').split('\n').filter(l => /ffmpeg/i.test(l)).length : sh('pgrep -c -x ffmpeg') * 1 || 0;

// success = at least 3 decoded video frames arrive on the URL
const probe = url => new Promise(res => { const p = spawn(S.FFMPEG, ['-hide_banner', '-v', 'error', '-i', url, '-map', '0:v:0', '-frames:v', '3', '-f', 'null', '-']); let e = '';
  p.stderr.on('data', d => e += d); p.on('error', x => res('FAIL ' + x.message)); const k = setTimeout(() => p.kill(), 15000);
  p.on('exit', c => { clearTimeout(k); res(c === 0 ? 'OK' : 'FAIL ' + (e.trim().split('\n').slice(-1)[0] || 'no video received')); }); });
const tap = port => () => probe(`udp://${L}:${port}?timeout=6000000`);
async function until(fn, ms = 45000) { const end = Date.now() + ms; let r; do { r = await fn(); if (r === 'OK' || r === true) return 'OK'; await sleep(1500); } while (Date.now() < end); return r; }
const sender = () => { const p = spawn(S.FFMPEG, ['-hide_banner', '-v', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-keyint_min', '50', '-c:a', 'aac', '-t', '150', '-f', 'mpegts', `udp://${L}:${B}`]);
  p.on('error', e => { say('Cannot run ffmpeg: ' + e.message); process.exit(1); }); return p; };
const results = [];
const report = (name, r, extra = '') => { const ok = r === true || r === 'OK'; results.push(ok); say(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '\n      -> ' + r + extra}`); return ok; };
const diag = ss => ss.map(s => { const v = S.view(s); return `\n      [${s.id}] state=${v.state} out=${JSON.stringify(v.outState)} ${v.inErr ? 'inErr=' + v.inErr : ''} ${v.endMsg || ''}\n` + (S.logs[s.id] || []).slice(-5).map(l => '        ' + l.slice(0, 200)).join('\n'); }).join('');
const dumpLogs = ss => ss.forEach(s => { REPORT.push(`\n--- full log: ${s.id} ---`); REPORT.push(...(S.logs[s.id] || [])); });

async function group(title, hubOuts, others, checks) {
  say(`\n== ${title}`);
  const hub = st('hub', ep('udp', 'listen', { host: L, port: B }), hubOuts), all = [...others, hub];
  try { for (const s of others) { await S.start(s); await sleep(200); } await S.start(hub); }
  catch (e) { report(title + ': start', 'FAIL ' + e.message); return; }
  const snd = sender();
  for (let i = 0; i < 40 && !all.every(s => S.view(s).state === 'live'); i++) await sleep(1000);
  let bad = false;
  for (const [name, fn] of checks) { const r = await until(fn); if (!report(name, r, r === 'OK' ? '' : diag(all))) bad = true; }
  if (bad) dumpLogs(all);
  snd.kill(); await Promise.all(all.map(s => S.stop(s.id))); await sleep(400);
}

(async () => {
  say(`Natkom Streamer self-test  ${new Date().toISOString()}\nOS: ${os.type()} ${os.release()} ${os.arch()}  CPUs: ${os.cpus().length}  Node: ${process.version}`);
  say('ffmpeg: ' + (sh(`"${S.FFMPEG}" -version`).split('\n')[0] || 'NOT FOUND - install ffmpeg or set FFMPEG_PATH'));
  const pre = strays(); if (pre) say(`WARNING: ${pre} ffmpeg process(es) already running. Leftovers can hold test ports or steal packets (Windows lets UDP listeners share a port).\n         Close them first:  ${process.platform === 'win32' ? 'taskkill /IM ffmpeg.exe /F' : 'pkill ffmpeg'}`);

  await group('UDP', [udp('u', B + 10)], [], [['UDP in -> UDP out', tap(B + 10)]]);
  await group('SRT', [out('l', ep('srt', 'listen', { host: L, port: B + 1 }), '360p'), out('p', ep('srt', 'connect', { host: L, port: B + 5 }))],
    [st('pullSrt', ep('srt', 'connect', { host: L, port: B + 1 }), [udp('a', B + 20)]), st('lstSrt', ep('srt', 'listen', { host: L, port: B + 5 }), [udp('a', B + 24)])],
    [['SRT listen out (360p transcode) <- SRT pull in', tap(B + 20)], ['SRT PUSH out -> SRT listen in', tap(B + 24)]]);
  await group('RTMP', [out('l', ep('rtmp', 'listen', { host: L, port: B + 2, path: 'live/s' })), out('p', ep('rtmp', 'connect', { host: L, port: B + 6, path: 'live/x' }))],
    [st('pullRtmp', ep('rtmp', 'connect', { host: L, port: B + 2, path: 'live/s' }), [udp('a', B + 21)]), st('lstRtmp', ep('rtmp', 'listen', { host: L, port: B + 6, path: 'live/x' }), [udp('a', B + 25)])],
    [['RTMP listen out <- RTMP pull in', tap(B + 21)], ['RTMP PUSH out -> RTMP listen in', tap(B + 25)]]);
  await group('MPEG-TS (TCP)', [out('l', ep('mpegts', 'listen', { host: L, port: B + 3 })), out('p', ep('mpegts', 'connect', { host: L, port: B + 7 }))],
    [st('pullTcp', ep('mpegts', 'connect', { host: L, port: B + 3 }), [udp('a', B + 22)]), st('lstTcp', ep('mpegts', 'listen', { host: L, port: B + 7 }), [udp('a', B + 26)])],
    [['TCP listen out <- TCP pull in', tap(B + 22)], ['TCP PUSH out -> TCP listen in', tap(B + 26)]]);
  const got = []; const sink = http.createServer((q, r) => { let n = 0; q.on('data', d => n += d.length); q.on('end', () => { got.push(`${q.method} ${q.url} ${n}`); r.end('ok'); }); }).listen(B + 8, L);
  await group('HLS', [out('l', ep('hls', 'listen', { host: L, port: B + 4 })), out('p', ep('hls', 'connect', { url: `http://${L}:${B + 8}/live/index.m3u8` }))],
    [st('pullHls', ep('hls', 'connect', { url: `http://${L}:${B + 4}/hub/l/index.m3u8` }), [udp('a', B + 23)])],
    [['HLS out (served on its own port) <- HLS pull in', tap(B + 23)], ['HLS PUSH (HTTP PUT of playlist + segments)', async () => got.some(x => /PUT \/live\/index\.m3u8/.test(x)) && got.some(x => /\.ts /.test(x)) ? 'OK' : 'FAIL received: ' + got.slice(0, 3).join(', ')]]);
  sink.close();

  say('\n== Control');
  const a = st('a', ep('srt', 'listen', { host: L, port: B + 5 }), [udp('x', B + 30)]), b = st('b', ep('srt', 'listen', { host: L, port: B + 5 }), [udp('x', B + 31)]);
  await S.start(a); let e1 = ''; try { await S.start(b); } catch (e) { e1 = e.message; }
  report('Starting a 2nd stream on a busy port is refused with a clear message', /already used by the running stream/.test(e1) || 'got: ' + e1);
  const blocker = net.createServer().listen(B + 40, L); await sleep(200); let e2 = '';
  try { await S.start(st('blk', ep('rtmp', 'listen', { host: L, port: B + 40, path: 'live/y' }), [udp('x', B + 32)])); } catch (e) { e2 = e.message; } blocker.close();
  report('A port held by another program is detected before starting', /already in use by another program/.test(e2) || 'got: ' + e2);
  const c = st('c', ep('srt', 'connect', { host: L, port: B + 50 }), [udp('x', B + 33)]);
  await S.start(c); await S.stop('c'); report('Stop', S.view(c).state === 'stopped' || S.view(c).state);
  await S.start(c); await S.stop('c'); await S.start(c); report('Start immediately after Stop', S.view(c).running || 'not running');
  await S.restart(c); report('Restart', S.view(c).running || 'not running');
  await Promise.all(['a', 'b', 'c'].map(S.stop)); await sleep(500);
  const freed = await Promise.all([B + 1, B + 5, B + 10].map(p => S.preflight(st('f', ep('srt', 'listen', { host: L, port: p }), []))));
  report('Ports are released after Stop', freed.every(x => x === null) || freed.filter(Boolean).join(' / '));

  say('\n== System monitoring');
  const mon = S.monitor; mon.sample(); await sleep(1200); mon.sample(); await sleep(800);
  if (process.platform === 'win32') for (let i = 0; i < 6; i++) { await sleep(1000); mon.sample(); }   // Windows network rates need two readings about 4 s apart
  else { mon.sample(); await sleep(800); mon.sample(); }
  const m = mon.snapshot(), pct = v => typeof v === 'number' && v >= 0 && v <= 100;
  report('System monitoring: CPU usage is read', (m.ready && pct(m.cpu.total) && m.cpu.cores.length > 0) || 'no CPU data');
  report('System monitoring: memory usage is read', (pct(m.mem.pct) && m.mem.total > 0) || 'no memory data');
  report('System monitoring: disk space is read', (m.disks.length > 0 && pct(m.disks[0].pct)) || 'no disk volumes found (disk monitoring needs Node.js 18.15 or newer)');
  report('System monitoring: network traffic is read', m.net.rxBps != null || !['linux', 'win32'].includes(process.platform) || (m.net.note || 'no network counters found'));
  const left = strays(); say(`\nffmpeg processes still running after the test: ${left}${left ? '   <- leftovers! run: ' + (process.platform === 'win32' ? 'tasklist | findstr ffmpeg' : 'pgrep -a ffmpeg') : ''}`);
  const n = results.filter(Boolean).length; say(`\n${n}/${results.length} checks passed.`);
  try { fs.writeFileSync(path.join(__dirname, 'selftest-report.txt'), REPORT.join('\n')); say('Full report written to selftest-report.txt'); } catch {}
  process.exit(n === results.length ? 0 : 1);
})();
