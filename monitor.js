'use strict';
// System monitoring for Natkom Streamer: samples CPU, memory, disk and network of THIS machine every couple of seconds,
// keeps history (5 minutes in detail, 24 hours per minute) and raises warnings / alarms when a threshold is exceeded.
// No dependencies. Linux reads /proc (accurate, cheap); Windows uses Node's os module, fs.statfs and `netstat -e`.
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const IS_WIN = process.platform === 'win32', IS_LIN = process.platform === 'linux';

const DEFAULTS = () => ({ cpu: { warn: 80, crit: 95 }, mem: { warn: 80, crit: 90 }, disk: { warn: 80, crit: 90 }, net: { warn: 0, crit: 0 }, sustainSec: 30, clearSec: 15 });
const LEVELS = ['ok', 'warning', 'alarm'];
const r1 = n => Math.round(n * 10) / 10;
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

// ---------- parsers (exported so they can be tested) ----------
function parseMeminfo(t) {
  const g = k => { const m = t.match(new RegExp('^' + k + ':\\s+(\\d+) kB', 'm')); return m ? +m[1] * 1024 : null; };
  const total = g('MemTotal'); if (!total) return null;
  let available = g('MemAvailable'); if (available == null) available = (g('MemFree') || 0) + (g('Buffers') || 0) + (g('Cached') || 0);
  return { total, available, swapTotal: g('SwapTotal') || 0, swapFree: g('SwapFree') || 0 };
}
function parseNetDev(t) {
  const out = {};
  for (const l of t.split('\n').slice(2)) {
    const m = l.match(/^\s*([^:\s]+):\s*(.*)$/); if (!m) continue;
    const f = m[2].trim().split(/\s+/).map(Number); if (f.length < 12 || f.some(Number.isNaN)) continue;
    out[m[1]] = { rx: f[0], rxErr: f[2], rxDrop: f[3], tx: f[8], txErr: f[10], txDrop: f[11] };
  }
  return out;
}
const WHOLE_DISK = /^(sd[a-z]+|vd[a-z]+|xvd[a-z]+|hd[a-z]+|nvme\d+n\d+|mmcblk\d+)$/;   // physical disks only (no partitions, no LVM: avoids counting twice)
function parseDiskstats(t) {
  const out = {};
  for (const l of t.split('\n')) { const f = l.trim().split(/\s+/); if (f.length < 10 || !WHOLE_DISK.test(f[2])) continue; out[f[2]] = { rd: +f[5] * 512, wr: +f[9] * 512 }; }
  return out;
}
const REAL_FS = new Set(['ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'zfs', 'f2fs', 'jfs', 'reiserfs', 'vfat', 'exfat', 'ntfs', 'ntfs3', 'fuseblk', 'ufs', 'hfsplus', 'apfs']);   // no network or virtual file systems (a dead NFS mount could hang)
function parseMounts(t) {
  const seen = new Map();
  for (const l of t.split('\n')) {
    const p = l.split(' '); if (p.length < 3 || !REAL_FS.has(p[2])) continue;
    const mount = p[1].replace(/\\040/g, ' ').replace(/\\011/g, '\t').replace(/\\134/g, '\\');
    const prev = seen.get(p[0]); if (!prev || mount.length < prev.mount.length) seen.set(p[0], { dev: p[0], mount, fs: p[2] });   // bind mounts / subvolumes: keep the shortest path
  }
  return [...seen.values()];
}
function parseNetstatE(t) { for (const l of t.split(/\r?\n/)) { const m = l.match(/(\d{3,})\s+(\d{3,})\s*$/); if (m) return { rx: +m[1], tx: +m[2] }; } return null; }
function parseProcStat(t) {
  const i = t.lastIndexOf(')'); if (i < 0) return null;
  const r = t.slice(i + 2).split(' '), v = +r[11] + +r[12];   // utime + stime (clock ticks)
  return Number.isFinite(v) ? v : null;
}

// ---------- alarm engine ----------
// A value must stay at or above a limit for `sustain` seconds before a warning/alarm is raised (short spikes are ignored) and
// stay clearly below it (hysteresis) for `clear` seconds before it is cleared (no flapping). One "event" covers one episode.
class Alarms {
  constructor(onChange) { this.m = {}; this.events = []; this.onChange = onChange || (() => {}); this.seq = 0; }
  track(key, label, value, warn, crit, unit, sustainMs, clearMs, now) {
    const m = this.m[key] || (this.m[key] = { level: 0, cand: 0, candSince: now, event: null });
    Object.assign(m, { label, value, unit, warn, crit, seen: now });
    const hy = x => unit === '%' ? 2 : Math.max(1, x * 0.05);
    const W = warn > 0 ? (m.level >= 1 ? warn - hy(warn) : warn) : Infinity, C = crit > 0 ? (m.level >= 2 ? crit - hy(crit) : crit) : Infinity;
    const target = value >= C ? 2 : value >= W ? 1 : 0;
    if (target !== m.cand) { m.cand = target; m.candSince = now; }
    const held = now - m.candSince;
    if (target > m.level && held >= sustainMs) { m.level = target; this._raise(key, m, now); }
    else if (target < m.level && held >= clearMs) { m.level = target; target === 0 ? this._close(m, now) : this._raise(key, m, now); }
    else if (m.event && m.level > 0) m.event.peak = Math.max(m.event.peak, value);
  }
  _raise(key, m, now) {
    const thr = m.level === 2 ? m.crit : m.warn;
    if (!m.event) { m.event = { id: `${now.toString(36)}${(this.seq++).toString(36)}`, key, label: m.label, unit: m.unit, level: LEVELS[m.level], value: r1(m.value), peak: r1(m.value), threshold: thr, start: now, end: null }; this.events.unshift(m.event); if (this.events.length > 200) this.events.length = 200; }
    else Object.assign(m.event, { level: LEVELS[m.level], threshold: thr, peak: Math.max(m.event.peak, r1(m.value)) });
    this.onChange();
  }
  _close(m, now) { if (m.event) { m.event.end = now; m.event = null; this.onChange(); } }
  forget(key, now) { const m = this.m[key]; if (m) { this._close(m, now); delete this.m[key]; } }
  prune(prefix, keep, now) { for (const k of Object.keys(this.m)) if (k.startsWith(prefix) && !keep.has(k)) this.forget(k, now); }
  active() { return Object.entries(this.m).filter(([, m]) => m.level > 0).map(([key, m]) => ({ key, level: LEVELS[m.level], label: m.label, value: r1(m.value), unit: m.unit, threshold: m.level === 2 ? m.crit : m.warn, since: m.event ? m.event.start : null })).sort((a, b) => (b.level === 'alarm') - (a.level === 'alarm')); }
  level() { let l = 0; for (const m of Object.values(this.m)) l = Math.max(l, m.level); return LEVELS[l]; }
}

function validThresholds(b, cur) {
  const out = JSON.parse(JSON.stringify(cur)), num = (v, lo, hi, name) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${name} must be a number from ${lo} to ${hi}`); return n; };
  for (const [k, name, hi] of [['cpu', 'CPU', 100], ['mem', 'Memory', 100], ['disk', 'Disk', 100], ['net', 'Network (Mbps)', 1e6]]) {
    const s = b && b[k]; if (!s) continue;
    const w = num(s.warn, 0, hi, `${name} warning limit`), c = num(s.crit, 0, hi, `${name} alarm limit`);
    if (w > 0 && c > 0 && w >= c) throw new Error(`${name}: the warning limit must be lower than the alarm limit`);
    out[k] = { warn: w, crit: c };
  }
  if (b && b.sustainSec !== undefined) out.sustainSec = num(b.sustainSec, 0, 3600, 'Sustain time');
  if (b && b.clearSec !== undefined) out.clearSec = num(b.clearSec, 0, 3600, 'Clear time');
  return out;
}

function createMonitor(opts = {}) {
  const dataDir = opts.dataDir || '.', FILE = path.join(dataDir, 'monitor.json'), intervalMs = opts.intervalMs || 2000;
  const getApp = opts.getApp || (() => ({ streams: 0, live: 0, pids: [] }));
  let th = DEFAULTS();
  const alarms = new Alarms(() => persist());
  function persist() { try { const tmp = FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ thresholds: th, events: alarms.events }, null, 2)); fs.renameSync(tmp, FILE); } catch (e) { console.error('[monitor] cannot save settings:', e.message); } }
  try {   // load saved thresholds and alarm history
    const j = JSON.parse((read(FILE) || '{}').replace(/^\uFEFF/, ''));
    try { th = validThresholds(j.thresholds, th); } catch {}
    if (Array.isArray(j.events)) { alarms.events = j.events.slice(0, 200); for (const e of alarms.events) if (e.end == null) { e.end = Date.now(); e.note = 'server restarted'; } }
  } catch {}

  const info = () => {
    const c = os.cpus() || [], rel = (IS_LIN && (read('/etc/os-release') || '').match(/^PRETTY_NAME="?([^"\n]+)/m)) || null;
    return { hostname: os.hostname(), os: rel ? rel[1] : `${os.type()} ${os.release()}`, kernel: os.release(), arch: os.arch(), platform: process.platform, cpuModel: (c[0] && c[0].model || '').trim(), cores: c.length, memTotal: os.totalmem(), node: process.version, dataDir };
  };
  let prevCpu = null, prevNet = null, prevDio = null, prevWin = null, winNet = null, winAt = 0, disks = [], diskAt = 0, diskBusy = false, prevProc = new Map(), prevT = 0, speedAt = 0, speeds = {}, cur = null, timer = null;
  const raw = [], mins = []; let acc = null;

  // ----- CPU / memory -----
  function cpuSample() {
    const now = os.cpus().map(c => { const t = c.times; return { idle: t.idle, total: t.user + t.nice + t.sys + t.idle + t.irq }; }), p = prevCpu; prevCpu = now;
    if (!p || p.length !== now.length) return null;
    let dT = 0, dI = 0; const cores = now.map((c, i) => { const t = c.total - p[i].total, d = c.idle - p[i].idle; dT += t; dI += d; return t > 0 ? r1(Math.max(0, Math.min(100, 100 * (1 - d / t)))) : 0; });
    return { total: dT > 0 ? r1(Math.max(0, Math.min(100, 100 * (1 - dI / dT)))) : 0, cores };
  }
  function memSample() {
    const m = IS_LIN && parseMeminfo(read('/proc/meminfo') || '');
    const total = m ? m.total : os.totalmem(), available = m ? m.available : os.freemem(), used = Math.max(0, total - available);
    const swapTotal = m ? m.swapTotal : 0, swapUsed = m ? Math.max(0, m.swapTotal - m.swapFree) : 0;
    return { total, used, available, pct: total ? r1(100 * used / total) : 0, swapTotal, swapUsed, swapPct: swapTotal ? r1(100 * swapUsed / swapTotal) : 0 };
  }

  // ----- network -----
  const VIRTUAL = /^(lo|veth|docker|br-|virbr|vnet|tap|flannel|cni|cali|kube)/;
  function ifaceAddrs() { const o = {}; for (const [n, a] of Object.entries(os.networkInterfaces())) { const v4 = (a || []).find(x => x.family === 'IPv4' || x.family === 4); o[n] = v4 ? v4.address : ((a || [])[0] || {}).address || ''; } return o; }
  function netSample(now, dt) {
    const addrs = ifaceAddrs();
    if (IS_LIN) {
      const cnt = parseNetDev(read('/proc/net/dev') || ''), names = Object.keys(cnt).filter(n => n !== 'lo');
      if (now - speedAt > 60000) { speedAt = now; for (const n of names) { const s = parseInt(read(`/sys/class/net/${n}/speed`) || '', 10); speeds[n] = s > 0 ? s : null; } }
      const phys = names.filter(n => fs.existsSync(`/sys/class/net/${n}/device`)), counted = new Set(phys.length ? phys : names.filter(n => !VIRTUAL.test(n)).length ? names.filter(n => !VIRTUAL.test(n)) : names);
      const p = prevNet; prevNet = { t: now, cnt };
      const ifaces = names.map(n => {
        const c = cnt[n], q = p && p.cnt[n], d = p ? (now - p.t) / 1000 : 0;
        const rate = (a, b) => q && d > 0 && a >= b ? Math.round((a - b) * 8 / d) : null;
        return { name: n, address: addrs[n] || '', speedMbps: speeds[n] || null, rxBps: q ? rate(c.rx, q.rx) : null, txBps: q ? rate(c.tx, q.tx) : null, rxErr: c.rxErr, txErr: c.txErr, rxDrop: c.rxDrop, txDrop: c.txDrop, counted: counted.has(n) };
      });
      const sum = k => ifaces.filter(i => i.counted && i[k] != null).reduce((a, i) => a + i[k], 0), have = ifaces.some(i => i.counted && i.rxBps != null);
      return { supported: true, rxBps: have ? sum('rxBps') : null, txBps: have ? sum('txBps') : null, linkMbps: ifaces.filter(i => i.counted && i.speedMbps).reduce((a, i) => a + i.speedMbps, 0) || null, ifaces, note: null };
    }
    // Windows (and others): combined traffic from `netstat -e`, refreshed in the background
    if (IS_WIN && now - winAt > 4000) {
      winAt = now;
      try {
        const c = spawn('netstat.exe', ['-e'], { windowsHide: true }); let out = ''; c.stdout.on('data', d => out += d); c.on('error', () => {});
        c.on('close', () => { const v = parseNetstatE(out); if (v) { const t = Date.now(); if (prevWin && t > prevWin.t && v.rx >= prevWin.rx) winNet = { rxBps: Math.round((v.rx - prevWin.rx) * 8 / ((t - prevWin.t) / 1000)), txBps: Math.round((v.tx - prevWin.tx) * 8 / ((t - prevWin.t) / 1000)) }; prevWin = { t, ...v }; } });
      } catch {}
    }
    const ifaces = Object.keys(addrs).filter(n => !/loopback|pseudo/i.test(n)).map(n => ({ name: n, address: addrs[n], speedMbps: null, rxBps: null, txBps: null, rxErr: 0, txErr: 0, rxDrop: 0, txDrop: 0, counted: true }));
    return { supported: !!winNet, rxBps: winNet ? winNet.rxBps : null, txBps: winNet ? winNet.txBps : null, linkMbps: null, ifaces, note: winNet ? 'Combined traffic of all adapters (per-adapter rates are not available on this system).' : 'Network traffic rates are not available on this system.' };
  }

  // ----- disk I/O (Linux) -----
  function dioSample(now) {
    if (!IS_LIN) return null;
    const cnt = parseDiskstats(read('/proc/diskstats') || ''), p = prevDio; prevDio = { t: now, cnt };
    if (!p) return null;
    const d = (now - p.t) / 1000; if (d <= 0) return null;
    let rd = 0, wr = 0; for (const [k, v] of Object.entries(cnt)) if (p.cnt[k]) { rd += Math.max(0, v.rd - p.cnt[k].rd); wr += Math.max(0, v.wr - p.cnt[k].wr); }
    return { readBps: Math.round(rd / d), writeBps: Math.round(wr / d) };
  }

  // ----- disk space (async, every 15 s: a hung mount must never block the server) -----
  const statfs = p => Promise.race([fs.promises.statfs(p), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))]);
  async function refreshDisks() {
    if (diskBusy || typeof fs.promises.statfs !== 'function') return; diskBusy = true;
    try {
      let list = [];
      if (IS_WIN) for (const L of 'CDEFGHIJKLMNOPQRSTUVWXYZ') list.push({ mount: `${L}:\\`, fs: '' });
      else if (IS_LIN) list = parseMounts(read('/proc/mounts') || '');
      else list = [{ mount: '/', fs: '' }];
      const dataMount = [...list].filter(v => path.resolve(dataDir).toLowerCase().startsWith(v.mount.toLowerCase())).sort((a, b) => b.mount.length - a.mount.length)[0];
      if (!dataMount) list.push({ mount: path.resolve(dataDir), fs: '', dataOnly: true });   // the data folder's volume is always shown (e.g. inside containers)
      const out = [];
      for (const v of list) {
        try {
          const s = await statfs(v.mount), total = s.blocks * s.bsize, free = s.bavail * s.bsize, used = (s.blocks - s.bfree) * s.bsize;
          if (!total) continue;
          out.push({ mount: v.dataOnly ? `${v.mount} (data folder)` : v.mount, fs: v.fs, total, used, free, pct: r1(100 * used / (used + free || 1)), isData: v === dataMount || !!v.dataOnly });
        } catch {}
      }
      disks = out; diskAt = Date.now();
    } finally { diskBusy = false; }
  }

  // ----- Natkom Streamer's own processes -----
  function appSample(dt) {
    const a = getApp(), res = { uptimeSec: Math.round(process.uptime()), rss: process.memoryUsage().rss, streams: a.streams || 0, live: a.live || 0, ffmpeg: { count: (a.pids || []).length } };
    if (IS_LIN && a.pids && a.pids.length) {
      let cpu = 0, rss = 0; const next = new Map();
      for (const pid of a.pids) {
        const t = parseProcStat(read(`/proc/${pid}/stat`) || ''); if (t == null) continue;
        next.set(pid, t); const before = prevProc.get(pid); if (before != null && dt > 0 && t >= before) cpu += (t - before) / 100 / dt * 100;   // % of ONE core (100 clock ticks per second)
        const m = (read(`/proc/${pid}/status`) || '').match(/VmRSS:\s+(\d+) kB/); if (m) rss += +m[1] * 1024;
      }
      prevProc = next; res.ffmpeg = { count: a.pids.length, cpu: r1(cpu), rss };
    }
    return res;
  }

  // ----- the sampling tick -----
  function sample() {
    const now = Date.now(), dt = prevT ? (now - prevT) / 1000 : 0; prevT = now;
    const cpu = cpuSample(), mem = memSample(), net = netSample(now, dt), dio = dioSample(now), app = appSample(dt);
    if (!cpu) return;   // the first tick only primes the counters
    if (now - diskAt > 15000 && !diskBusy) refreshDisks().catch(() => {});
    const load = IS_WIN ? null : os.loadavg().map(r1), worst = disks.reduce((m, d) => Math.max(m, d.pct), 0);
    cur = { ts: now, ready: true, cpu, mem, disks, diskIo: dio, net, load, uptimeSec: Math.round(os.uptime()), app };

    // alarms
    const sus = th.sustainSec * 1000, clr = th.clearSec * 1000;
    alarms.track('cpu', 'CPU usage', cpu.total, th.cpu.warn, th.cpu.crit, '%', sus, clr, now);
    alarms.track('mem', 'Memory usage', mem.pct, th.mem.warn, th.mem.crit, '%', sus, clr, now);
    const keys = new Set(); for (const d of disks) { const k = `disk:${d.mount}`; keys.add(k); alarms.track(k, `Disk ${d.mount}`, d.pct, th.disk.warn, th.disk.crit, '%', 0, clr, now); }
    if (diskAt) alarms.prune('disk:', keys, now);
    if (net.rxBps != null) alarms.track('net', 'Network traffic', r1((net.rxBps + net.txBps) / 1e6), th.net.warn, th.net.crit, 'Mbps', sus, clr, now);

    // history
    const pt = { t: now, cpu: cpu.total, mem: mem.pct, swap: mem.swapPct, rx: net.rxBps, tx: net.txBps, dr: dio ? dio.readBps : null, dw: dio ? dio.writeBps : null, disk: disks.length ? r1(worst) : null };
    raw.push(pt); if (raw.length > Math.ceil(300000 / intervalMs)) raw.shift();
    const minute = Math.floor(now / 60000);
    if (acc && acc.minute !== minute) { mins.push(avg(acc)); if (mins.length > 1440) mins.shift(); acc = null; }
    if (!acc) acc = { minute, n: {}, s: {} };
    for (const k of ['cpu', 'mem', 'swap', 'rx', 'tx', 'dr', 'dw', 'disk']) if (pt[k] != null) { acc.s[k] = (acc.s[k] || 0) + pt[k]; acc.n[k] = (acc.n[k] || 0) + 1; }
  }
  const avg = a => { const o = { t: a.minute * 60000 + 30000 }; for (const k of ['cpu', 'mem', 'swap', 'rx', 'tx', 'dr', 'dw', 'disk']) o[k] = a.n[k] ? r1(a.s[k] / a.n[k]) : null; return o; };

  const status = () => ({ level: alarms.level(), active: alarms.active(), ts: Date.now() });
  return {
    start() { if (timer) return; try { sample(); } catch {} refreshDisks().catch(() => {}); setTimeout(() => { try { sample(); } catch {} }, 1000).unref(); timer = setInterval(() => { try { sample(); } catch (e) { console.error('[monitor]', e.message); } }, intervalMs); timer.unref(); },
    stop() { clearInterval(timer); timer = null; },
    sample,
    status,
    snapshot() { return { ...(cur || { ready: false }), info: info(), thresholds: th, status: status(), events: alarms.events, intervalMs }; },
    history(range) {
      const pts = range === '24h' ? [...mins] : range === '1h' ? mins.slice(-60) : [...raw];
      if (range !== '5m' && acc && acc.minute === Math.floor(Date.now() / 60000)) pts.push(avg(acc));   // the minute in progress, so there is data at once
      const cap = range === '24h' ? 1440 : range === '1h' ? 60 : Infinity; if (pts.length > cap) pts.splice(0, pts.length - cap);   // never more than the window
      const o = { range: ['1h', '24h'].includes(range) ? range : '5m', stepSec: range === '5m' || !['1h', '24h'].includes(range) ? intervalMs / 1000 : 60, t: [] };
      for (const k of ['cpu', 'mem', 'swap', 'rx', 'tx', 'dr', 'dw', 'disk']) o[k] = [];
      for (const p of pts) { o.t.push(p.t); for (const k of ['cpu', 'mem', 'swap', 'rx', 'tx', 'dr', 'dw', 'disk']) o[k].push(p[k]); }
      return o;
    },
    thresholds: () => th,
    setThresholds(b) { th = validThresholds(b, th); persist(); return th; },
    clearEvents() { alarms.events = alarms.events.filter(e => e.end == null); persist(); },
    _alarms: alarms,
  };
}

module.exports = createMonitor;
Object.assign(module.exports, { parseMeminfo, parseNetDev, parseDiskstats, parseMounts, parseNetstatE, parseProcStat, Alarms, validThresholds, DEFAULTS });
