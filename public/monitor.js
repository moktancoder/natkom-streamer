// System Monitoring tab. Loaded by index.html after the main script (uses its $, esc, api, can, tab, toast helpers).
// Polls /api/monitor every 2 s while the tab is open, and /api/monitor/status every 10 s for the header badge on every tab.
const mon = (() => {
  const RANGES = [['5m', '5 min'], ['1h', '1 hour'], ['24h', '24 hours']], LV = { ok: 'OK', warning: 'Warning', alarm: 'Alarm' };
  const C = { blue: '#1557c0', cyan: '#12a4c9', orange: '#e8791d', green: '#1b9e5a', purple: '#7a4fc9', grey: '#7d8ea8', navy: '#0d3f8f' };
  let range = '5m', snap = null, hist = null, histAt = 0, timer = null, badgeTimer = null, built = false, lastLevel = 'ok', busy = false, actx = null;
  let sound = false; try { sound = localStorage.getItem('natkom.sound') === '1'; } catch {}

  // ---------- formatting ----------
  const num = (n, d = 1) => (Math.round(n * 10 ** d) / 10 ** d).toLocaleString(undefined, { maximumFractionDigits: d });
  const fB = n => { if (n == null) return '-'; const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; } return `${num(n, n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`; };
  const fR = b => { if (b == null) return '-'; const u = ['bps', 'kbps', 'Mbps', 'Gbps']; let i = 0; while (b >= 1000 && i < u.length - 1) { b /= 1000; i++; } return `${num(b, b >= 100 || i === 0 ? 0 : 1)} ${u[i]}`; };
  const fBs = b => b == null ? '-' : `${fB(b)}/s`;
  const fDur = s => { s = Math.max(0, Math.round(s)); const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : m ? `${m} min ${s % 60} s` : `${s} s`; };
  const fClock = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const fDate = ms => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const lvl = (v, w, c) => v == null ? 'ok' : c > 0 && v >= c ? 'alarm' : w > 0 && v >= w ? 'warning' : 'ok';
  const worse = (a, b) => ['ok', 'warning', 'alarm'].indexOf(a) >= ['ok', 'warning', 'alarm'].indexOf(b) ? a : b;
  const ICON = { ok: '&#10003;', warning: '!', alarm: '&#10005;' };

  // ---------- layout (built once, then updated in place so nothing flickers) ----------
  const gauge = (id, title) => `<div class="mon-card gauge" id="${id}"><div class="gt">${title}</div><div class="gw"><svg viewBox="0 0 100 100" role="img" aria-label="${title}"><circle class="trk" cx="50" cy="50" r="40"/><circle class="val" cx="50" cy="50" r="40" transform="rotate(-90 50 50)"/><text class="gn" x="50" y="50" text-anchor="middle" dominant-baseline="central">-</text></svg></div><div class="gs"></div><div class="glab"></div></div>`;
  const chartCard = (id, title, extra = '') => `<div class="mon-card"><h3>${title}</h3><div class="chart" id="${id}"></div><div class="legend" id="${id}L"></div>${extra}</div>`;
  function build() {
    $('#vM').innerHTML = `<div class="bar"><h2>System Monitoring</h2><div class="mon-tools">
      <span class="mon-seg" id="mRange" role="group" aria-label="Time range">${RANGES.map(([k, t]) => `<button type="button" data-r="${k}" class="${k === range ? 'on' : ''}">${t}</button>`).join('')}</span>
      <label class="ck"><input type="checkbox" id="mSound"${sound ? ' checked' : ''}> Sound alert</label><span class="hint" id="mAt"></span></div></div>
      <div id="mBanner" class="mon-banner ok" role="status" aria-live="polite">Collecting data...</div>
      <div class="mon-grid g4">${gauge('gCpu', 'CPU')}${gauge('gMem', 'Memory')}${gauge('gDisk', 'Disk')}${gauge('gNet', 'Network')}</div>
      <div class="mon-grid g2">${chartCard('cCpu', 'CPU usage', '<div class="cores" id="cores"></div>')}${chartCard('cMem', 'Memory usage')}${chartCard('cNet', 'Network traffic')}${chartCard('cIo', 'Disk throughput')}</div>
      <div class="mon-grid g3"><div class="mon-card"><h3>Disk volumes</h3><div id="tDisks"></div></div><div class="mon-card"><h3>Network interfaces</h3><div id="tNet"></div></div><div class="mon-card"><h3>System and application</h3><div id="tInfo"></div></div></div>
      <div class="mon-card" style="margin-bottom:16px"><h3>Alarm thresholds</h3><div id="tTh"></div></div>
      <div class="mon-card"><div class="mon-h"><h3>Alarm history</h3><button type="button" class="b" id="evClear" hidden>Clear history</button></div><div id="tEv"></div></div>`;
    $('#mRange').onclick = e => { const b = e.target.closest('button[data-r]'); if (!b) return; range = b.dataset.r; hist = null; histAt = 0; [...$('#mRange').children].forEach(x => x.classList.toggle('on', x === b)); poll(); };
    $('#mSound').onchange = e => { sound = e.target.checked; try { localStorage.setItem('natkom.sound', sound ? '1' : '0'); } catch {} if (sound) beep('warning'); };
    $('#evClear').onclick = async () => { if (confirm('Clear the closed entries of the alarm history?')) { try { await api('/api/monitor/events/clear', 'POST'); poll(); } catch {} } };
    for (const id of ['cCpu', 'cMem', 'cNet', 'cIo']) hover($('#' + id));
    built = true;
  }

  // ---------- charts (plain SVG) ----------
  const niceMax = v => { const p = 10 ** Math.floor(Math.log10(Math.max(v, 1e-9))), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
  function drawChart(host, o) {
    if (host.matches(':hover')) return;   // freeze while the pointer is on the chart so the tooltip can be read
    const n = o.t.length;
    if (n < 2) { host.innerHTML = `<div class="nodata">${esc(o.empty || 'Collecting data...')}</div>`; host._o = null; return; }
    const W = Math.max(300, host.clientWidth || 640), H = 190, R = 10, T = 10, B = 24, ph = H - T - B;
    const vals = o.series.flatMap(s => s.data.filter(v => v != null)).concat((o.lines || []).map(l => l.y));
    const top = Math.max(1, ...vals) * 1.1, max = o.max === 'auto' ? (o.bin ? niceMax(top / 1024 ** Math.floor(Math.log(top) / Math.log(1024))) * 1024 ** Math.floor(Math.log(top) / Math.log(1024)) : niceMax(top)) : o.max;   // bytes use 1024-based round numbers
    const labels = [0, 1, 2, 3, 4].map(i => o.axis(max * (1 - i / 4))), L = Math.max(44, 14 + 6.3 * Math.max(...labels.map(l => l.length))), pw = W - L - R;   // left margin fits the longest label
    const t0 = o.t[0], span = Math.max(1, o.t[n - 1] - t0), X = t => L + pw * (t - t0) / span, Y = v => T + ph * (1 - Math.min(Math.max(v, 0), max) / max);
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria || o.title || '')}" preserveAspectRatio="none">`;
    for (let i = 0; i <= 4; i++) { const y = T + ph * i / 4; s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/><text class="ax" x="${L - 6}" y="${y + 4}" text-anchor="end">${esc(labels[i])}</text>`; }
    for (let i = 0; i <= 4; i++) { const t = t0 + span * i / 4; s += `<text class="ax" x="${L + pw * i / 4}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}">${esc(span > 3 * 3600e3 ? fDate(t).replace(/:\d\d$/, '') : fClock(t))}</text>`; }
    for (const ln of o.lines || []) s += `<line class="th ${ln.cls}" x1="${L}" x2="${W - R}" y1="${Y(ln.y)}" y2="${Y(ln.y)}"/><text class="thl ${ln.cls}" x="${W - R - 2}" y="${Y(ln.y) - 3}" text-anchor="end">${esc(ln.label)}</text>`;
    o.series.forEach((sr, si) => {
      let d = '', seg = [];
      const flush = () => { if (seg.length) { d += 'M' + seg.map(p => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L'); if (sr.fill && seg.length > 1) s += `<path d="M${seg[0][0].toFixed(1)} ${T + ph}L${seg.map(p => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L')}L${seg[seg.length - 1][0].toFixed(1)} ${T + ph}Z" fill="${sr.color}" opacity=".12"/>`; seg = []; } };
      sr.data.forEach((v, i) => { if (v == null) flush(); else seg.push([X(o.t[i]), Y(v)]); }); flush();
      s += `<path d="${d}" fill="none" stroke="${sr.color}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"${sr.dash ? ' stroke-dasharray="5 4"' : ''}/>`;
    });
    s += `<line class="guide" x1="0" x2="0" y1="${T}" y2="${T + ph}" hidden/></svg><div class="tip" hidden></div>`;
    host.innerHTML = s; host._o = { ...o, W, L, pw, T, ph, t0, span, max };
  }
  function hover(host) {
    host.addEventListener('mousemove', e => {
      const o = host._o; if (!o) return; const svg = host.querySelector('svg'), r = svg.getBoundingClientRect(); if (!r.width) return;
      const x = (e.clientX - r.left) / r.width * o.W, t = o.t0 + o.span * (x - o.L) / o.pw; if (x < o.L || x > o.W) return hideTip(host);
      let k = 0, best = 1e18; o.t.forEach((v, i) => { const d = Math.abs(v - t); if (d < best) { best = d; k = i; } });
      const gx = o.L + o.pw * (o.t[k] - o.t0) / o.span, g = svg.querySelector('.guide'), tip = host.querySelector('.tip');
      g.setAttribute('x1', gx); g.setAttribute('x2', gx); g.removeAttribute('hidden');
      tip.innerHTML = `<b>${esc(fDate(o.t[k]))}</b>` + o.series.map(s => `<div><i style="background:${s.color}"></i>${esc(s.name)}: <b>${esc(s.data[k] == null ? '-' : o.fmt(s.data[k]))}</b></div>`).join('');
      tip.removeAttribute('hidden'); const left = gx / o.W * r.width; tip.style.left = (left > r.width * 0.62 ? left - tip.offsetWidth - 12 : left + 12) + 'px'; tip.style.top = '8px';
    });
    host.addEventListener('mouseleave', () => hideTip(host));
  }
  const hideTip = h => { const g = h.querySelector('.guide'), t = h.querySelector('.tip'); if (g) g.setAttribute('hidden', ''); if (t) t.setAttribute('hidden', ''); };
  const legend = (id, items) => { $('#' + id + 'L').innerHTML = items.map(i => `<span><i style="background:${i.color}"></i>${esc(i.name)} <b>${esc(i.val)}</b></span>`).join(''); };

  // ---------- rendering ----------
  function setGauge(id, o) {
    const el = $('#' + id); if (!el) return; el.className = `mon-card gauge lv-${o.level}`;
    const v = el.querySelector('.val'); v.setAttribute('stroke-dasharray', `${(o.pct == null ? 0 : Math.min(100, Math.max(0, o.pct))) * 2.5133} 251.33`);
    el.querySelector('.gn').textContent = o.center; el.querySelector('.gn').setAttribute('font-size', o.center.length <= 4 ? 24 : o.center.length <= 6 ? 18 : 14); el.querySelector('.gs').textContent = o.sub; el.querySelector('.glab').innerHTML = o.label == null ? '' : `<span class="pill ${o.level}"><span aria-hidden="true">${ICON[o.level]}</span> ${LV[o.level]}</span>`;
    el.querySelector('svg').setAttribute('aria-label', `${el.querySelector('.gt').textContent}: ${o.center}, ${LV[o.level]}`);
  }
  function render() {
    const s = snap, th = s.thresholds, st = s.status, ready = s.ready !== false;
    $('#mAt').textContent = ready ? `Updated ${fClock(s.ts)} - every ${num(s.intervalMs / 1000, 0)} s` : '';
    const b = $('#mBanner'); b.className = `mon-banner ${st.level}`;
    if (!ready) b.innerHTML = 'Collecting data... (the first values appear in a few seconds)';
    else if (st.level === 'ok') b.innerHTML = `<span class="bi" aria-hidden="true">${ICON.ok}</span><div>All systems normal. CPU ${num(s.cpu.total, 0)}%, memory ${num(s.mem.pct, 0)}%${s.disks.length ? `, fullest disk ${num(Math.max(...s.disks.map(d => d.pct)), 0)}%` : ''}.</div>`;
    else b.innerHTML = `<span class="bi" aria-hidden="true">${ICON[st.level]}</span><div><b>${st.level === 'alarm' ? 'ALARM' : 'Warning'}: ${st.active.length} item${st.active.length > 1 ? 's' : ''} over the limit.</b><ul>${st.active.map(a => `<li>${a.level === 'alarm' ? '<b>ALARM</b>' : 'Warning'}: ${esc(a.label)} is ${esc(num(a.value))}${esc(a.unit === '%' ? '%' : ' ' + a.unit)} (limit ${esc(num(a.threshold))}${esc(a.unit === '%' ? '%' : ' ' + a.unit)})${a.since ? ` since ${esc(fClock(a.since))}` : ''}</li>`).join('')}</ul></div>`;
    badge(st.level);
    if (!ready) return;
    const cpuL = lvl(s.cpu.total, th.cpu.warn, th.cpu.crit), memL = lvl(s.mem.pct, th.mem.warn, th.mem.crit);
    const wd = s.disks.slice().sort((a, c) => c.pct - a.pct)[0], diskL = wd ? lvl(wd.pct, th.disk.warn, th.disk.crit) : 'ok';
    const rx = s.net.rxBps, tx = s.net.txBps, tot = rx == null ? null : (rx + tx) / 1e6, netL = lvl(tot, th.net.warn, th.net.crit), link = s.net.linkMbps;
    setGauge('gCpu', { pct: s.cpu.total, level: cpuL, center: `${num(s.cpu.total, 0)}%`, sub: `${s.cpu.cores.length} core${s.cpu.cores.length > 1 ? 's' : ''}${s.load ? ` - load ${s.load.map(x => num(x, 2)).join(' / ')}` : ''}`, label: 1 });
    setGauge('gMem', { pct: s.mem.pct, level: memL, center: `${num(s.mem.pct, 0)}%`, sub: `${fB(s.mem.used)} of ${fB(s.mem.total)}${s.mem.swapTotal ? ` - swap ${num(s.mem.swapPct, 0)}%` : ''}`, label: 1 });
    setGauge('gDisk', { pct: wd ? wd.pct : null, level: diskL, center: wd ? `${num(wd.pct, 0)}%` : 'n/a', sub: wd ? `${wd.mount}: ${fB(wd.used)} of ${fB(wd.total)}` : 'no disk information', label: wd ? 1 : null });
    setGauge('gNet', { pct: rx == null || !link ? null : Math.max(rx, tx) / (link * 1e6) * 100, level: netL, center: rx == null ? 'n/a' : fR(Math.max(rx, tx)), sub: rx == null ? (s.net.note || 'not available') : `in ${fR(rx)} - out ${fR(tx)}${link ? ` - link ${fR(link * 1e6)}` : ''}`, label: rx == null ? null : 1 });

    // tables
    $('#tDisks').innerHTML = s.disks.length ? `<table class="mt"><thead><tr><th>Volume</th><th>Usage</th><th>Used / total</th></tr></thead><tbody>${s.disks.map(d => { const l = lvl(d.pct, th.disk.warn, th.disk.crit); return `<tr><td>${esc(d.mount)}${d.isData ? ' <span class="tag">data folder</span>' : ''}<div class="hint">${esc(d.fs || '')}</div></td><td><div class="bar2"><div class="fill ${l}" style="width:${Math.min(100, d.pct)}%"></div></div><span class="pv ${l}">${num(d.pct)}%</span></td><td>${fB(d.used)} / ${fB(d.total)}<div class="hint">${fB(d.free)} free</div></td></tr>`; }).join('')}</tbody></table>` : '<p class="hint">No disk information available yet.</p>';
    $('#tNet').innerHTML = `<table class="mt"><thead><tr><th>Interface</th><th>In</th><th>Out</th></tr></thead><tbody>${s.net.ifaces.map(i => `<tr><td>${esc(i.name)}${i.counted ? '' : ' <span class="tag">not counted</span>'}<div class="hint">${esc([i.address || 'no IPv4 address', i.speedMbps ? fR(i.speedMbps * 1e6) : ''].filter(Boolean).join(' - '))}</div></td><td>${i.rxBps == null ? '-' : fR(i.rxBps)}${i.rxErr || i.rxDrop ? `<div class="hint warn">${i.rxErr} err / ${i.rxDrop} drop</div>` : ''}</td><td>${i.txBps == null ? '-' : fR(i.txBps)}${i.txErr || i.txDrop ? `<div class="hint warn">${i.txErr} err / ${i.txDrop} drop</div>` : ''}</td></tr>`).join('') || '<tr><td colspan="3" class="hint">No interfaces found.</td></tr>'}</tbody></table>${s.net.note ? `<p class="hint">${esc(s.net.note)}</p>` : ''}`;
    const i = s.info, a = s.app, kv = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`;
    $('#tInfo').innerHTML = `<dl class="kv">${kv('Host', esc(i.hostname))}${kv('Operating system', esc(i.os))}${kv('CPU', `${esc(i.cpuModel || 'n/a')} (${i.cores} cores)`)}${kv('Memory', fB(i.memTotal))}${kv('Machine uptime', fDur(s.uptimeSec))}${s.load ? kv('Load average', s.load.map(x => num(x, 2)).join(' / ')) : ''}</dl><div class="sep"></div><dl class="kv">${kv('Streams', `${a.streams} running, ${a.live} live`)}${kv('ffmpeg processes', `${a.ffmpeg.count}${a.ffmpeg.cpu != null ? ` - CPU ${num(a.ffmpeg.cpu, 0)}% of one core, RAM ${fB(a.ffmpeg.rss)}` : ''}`)}${kv('Natkom Streamer', `RAM ${fB(a.rss)}, up ${fDur(a.uptimeSec)}`)}${i.dataDir ? kv('Settings folder', `<code>${esc(i.dataDir)}</code>`) : ''}${kv('Node.js', esc(i.node))}</dl>`;
    thresholds(s); events(s);
  }

  let thDirty = false;
  function thresholds(s) {
    const th = s.thresholds, host = $('#tTh'), edit = can('system:config');
    if (!host.firstChild) {
      const row = (k, name, unit, hint) => `<tr><td>${name}${hint ? `<div class="hint">${hint}</div>` : ''}</td><td><input type="number" min="0" max="${k === 'net' ? 1000000 : 100}" step="any" data-k="${k}" data-f="warn"> ${unit}</td><td><input type="number" min="0" max="${k === 'net' ? 1000000 : 100}" step="any" data-k="${k}" data-f="crit"> ${unit}</td></tr>`;
      host.innerHTML = `<table class="mt th"><thead><tr><th></th><th><span class="pill warning">Warning at</span></th><th><span class="pill alarm">Alarm at</span></th></tr></thead><tbody>${row('cpu', 'CPU usage', '%')}${row('mem', 'Memory usage', '%')}${row('disk', 'Disk usage', '%', 'applies to every volume')}${row('net', 'Network traffic', 'Mbps', 'in + out together; 0 = off')}</tbody></table>
        <div class="g" style="margin-top:12px"><label>A value must stay over its limit for <span class="hint">seconds before it is reported (ignores short spikes)</span><input type="number" min="0" max="3600" data-f="sustainSec"></label><label>... and stay clearly below it for <span class="hint">seconds before the alarm is cleared</span><input type="number" min="0" max="3600" data-f="clearSec"></label></div>
        <div class="row" style="margin-top:12px"><span class="hint" id="thMsg"></span><button type="button" class="b p" id="thSave">Save thresholds</button></div>`;
      host.oninput = () => { thDirty = true; };
      $('#thSave').onclick = async () => {
        const g = (k, f) => host.querySelector(`[data-k="${k}"][data-f="${f}"]`).value, body = { sustainSec: host.querySelector('[data-f="sustainSec"]').value, clearSec: host.querySelector('[data-f="clearSec"]').value };
        for (const k of ['cpu', 'mem', 'disk', 'net']) body[k] = { warn: g(k, 'warn'), crit: g(k, 'crit') };
        try { await api('/api/monitor/thresholds', 'PUT', body); thDirty = false; toast('Thresholds saved'); poll(); } catch {}
      };
    }
    if (!thDirty) { host.querySelectorAll('input').forEach(inp => { const v = inp.dataset.k ? th[inp.dataset.k][inp.dataset.f] : th[inp.dataset.f]; if (document.activeElement !== inp) inp.value = v; }); }
    host.querySelectorAll('input').forEach(i => { i.disabled = !edit; }); $('#thSave').hidden = !edit;
    $('#thMsg').textContent = edit ? 'Set a limit to 0 to switch that check off.' : 'Only an administrator can change the thresholds.';
  }
  function events(s) {
    const ev = s.events || [], now = s.ts;
    $('#evClear').hidden = !can('system:config') || !ev.some(e => e.end != null);
    $('#tEv').innerHTML = ev.length ? `<div class="scroll"><table class="mt"><thead><tr><th>Started</th><th>Level</th><th>Item</th><th>Detail</th><th>Status</th></tr></thead><tbody>${ev.slice(0, 60).map(e => { const u = e.unit === '%' ? '%' : ' ' + e.unit; return `<tr><td>${esc(fDate(e.start))}</td><td><span class="pill ${e.level}"><span aria-hidden="true">${ICON[e.level]}</span> ${LV[e.level]}</span></td><td>${esc(e.label)}</td><td>${esc(num(e.value))}${esc(u)} at start, peak ${esc(num(e.peak))}${esc(u)} (limit ${esc(num(e.threshold))}${esc(u)})</td><td>${e.end == null ? `<b>Active</b> for ${fDur((now - e.start) / 1000)}` : `Cleared after ${fDur((e.end - e.start) / 1000)}${e.note ? ' (' + esc(e.note) + ')' : ''}`}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="hint">No warnings or alarms have been recorded. When a value stays over a threshold, it appears here.</p>';
  }
  function charts() {
    if (!hist || !snap) return; const th = snap.thresholds, h = hist, last = a => { for (let i = a.length - 1; i >= 0; i--) if (a[i] != null) return a[i]; return null; };
    const pct = v => `${num(v)}%`, ln = (t, k, name) => t[k] > 0 ? [{ y: t[k], cls: k === 'crit' ? 'crit' : 'warn', label: `${name} ${t[k]}%` }] : [];
    drawChart($('#cCpu'), { t: h.t, series: [{ name: 'CPU', color: C.blue, data: h.cpu, fill: 1 }], max: 100, axis: v => `${num(v, 0)}%`, fmt: pct, aria: 'CPU usage over time', lines: [...ln(th.cpu, 'warn', 'warning'), ...ln(th.cpu, 'crit', 'alarm')] });
    legend('cCpu', [{ name: 'CPU now', color: C.blue, val: pct(last(h.cpu) ?? 0) }]);
    const hasSwap = snap.mem.swapTotal > 0, ms = [{ name: 'Memory', color: C.purple, data: h.mem, fill: 1 }]; if (hasSwap) ms.push({ name: 'Swap', color: C.grey, data: h.swap, dash: 1 });
    drawChart($('#cMem'), { t: h.t, series: ms, max: 100, axis: v => `${num(v, 0)}%`, fmt: pct, aria: 'Memory usage over time', lines: [...ln(th.mem, 'warn', 'warning'), ...ln(th.mem, 'crit', 'alarm')] });
    legend('cMem', [{ name: 'Memory now', color: C.purple, val: pct(last(h.mem) ?? 0) }, ...(hasSwap ? [{ name: 'Swap', color: C.grey, val: pct(last(h.swap) ?? 0) }] : [])]);
    const net = snap.net, haveNet = h.rx.some(v => v != null);
    if (!haveNet) { $('#cNet').innerHTML = `<div class="nodata">${esc(net.note || 'Network traffic is not available on this system.')}</div>`; $('#cNetL').innerHTML = ''; $('#cNet')._o = null; }
    else {
      const tot = h.rx.map((v, i) => v == null || h.tx[i] == null ? null : v + h.tx[i]), ns = [{ name: 'In', color: C.blue, data: h.rx, fill: 1 }, { name: 'Out', color: C.orange, data: h.tx }], lines = [];
      if (th.net.warn > 0 || th.net.crit > 0) ns.push({ name: 'In + out', color: C.grey, data: tot, dash: 1 });
      if (th.net.warn > 0) lines.push({ y: th.net.warn * 1e6, cls: 'warn', label: `warning ${th.net.warn} Mbps` }); if (th.net.crit > 0) lines.push({ y: th.net.crit * 1e6, cls: 'crit', label: `alarm ${th.net.crit} Mbps` });
      drawChart($('#cNet'), { t: h.t, series: ns, max: 'auto', axis: v => fR(v), fmt: fR, aria: 'Network traffic over time', lines });
      legend('cNet', [{ name: 'In', color: C.blue, val: fR(last(h.rx)) }, { name: 'Out', color: C.orange, val: fR(last(h.tx)) }]);
    }
    if (!h.dr.some(v => v != null)) { $('#cIo').innerHTML = '<div class="nodata">Disk throughput is available on Linux only.</div>'; $('#cIoL').innerHTML = ''; $('#cIo')._o = null; }
    else { drawChart($('#cIo'), { t: h.t, series: [{ name: 'Read', color: C.green, data: h.dr, fill: 1 }, { name: 'Write', color: C.orange, data: h.dw }], max: 'auto', bin: 1, axis: v => fBs(v), fmt: fBs, aria: 'Disk throughput over time' }); legend('cIo', [{ name: 'Read', color: C.green, val: fBs(last(h.dr)) }, { name: 'Write', color: C.orange, val: fBs(last(h.dw)) }]); }
    const cores = snap.cpu && snap.cpu.cores || []; $('#cores').innerHTML = cores.length > 1 ? cores.map((v, i) => `<div class="core" title="Core ${i}: ${num(v, 0)}%"><div class="cb"><div class="${lvl(v, th.cpu.warn, th.cpu.crit)}" style="height:${Math.max(2, v)}%"></div></div><span>${i}</span></div>`).join('') : '';
  }

  // ---------- header badge, sound, title ----------
  function badge(level) {
    const b = $('#sysBadge'); if (!b) return; b.hidden = false; b.className = `sysbadge ${level}`; b.innerHTML = `<span aria-hidden="true">${ICON[level]}</span> System ${LV[level]}`; b.title = 'Open System Monitoring';
    document.title = (level === 'ok' ? '' : `[${LV[level].toUpperCase()}] `) + 'Natkom Streamer';
    if (['ok', 'warning', 'alarm'].indexOf(level) > ['ok', 'warning', 'alarm'].indexOf(lastLevel) && sound) beep(level);
    lastLevel = level;
  }
  function beep(level) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)(); const n = level === 'alarm' ? 3 : 1;
      for (let i = 0; i < n; i++) { const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + i * 0.35; o.type = 'sine'; o.frequency.value = level === 'alarm' ? 988 : 660; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28); o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + 0.3); }
    } catch {}
  }

  // ---------- polling ----------
  async function poll() {
    if (busy || document.hidden) return; busy = true;
    try {
      if (!built) build();
      snap = await fetch('/api/monitor').then(r => { if (r.status === 401) { location = '/login.html'; throw 0; } if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
      const need = !hist || Date.now() - histAt > (range === '5m' ? 1800 : 20000);
      if (need) { hist = await fetch('/api/monitor/history?range=' + range).then(r => r.json()); histAt = Date.now(); }
      render(); charts();
    } catch (e) {
      if (e !== 0 && built) { const b = $('#mBanner'); b.className = 'mon-banner alarm'; b.innerHTML = '<span class="bi" aria-hidden="true">!</span><div>Cannot reach the server. Retrying...</div>'; }
    } finally { busy = false; }
  }
  async function badgeTick() {
    if (!$('#vM').hidden) return;   // the open tab already updates the badge
    try { const r = await fetch('/api/monitor/status'); if (r.ok) badge((await r.json()).level); } catch {}
  }
  return {
    init() { const b = $('#sysBadge'); if (b) b.onclick = () => tab('M'); badgeTick(); badgeTimer = setInterval(badgeTick, 10000); },
    show(on) { clearInterval(timer); timer = null; if (on) { poll(); timer = setInterval(poll, 2000); } },
  };
})();
