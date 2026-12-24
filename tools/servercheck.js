// 서버 시험: 가짜 폰으로 접속해서 덮치기 판정 · 점수 · 막기 · 둥지전 · 연습 인형 · 끼어들기 · 다시 접속 · 결과 · 한 판 더 · 내보내기를 확인해요 (약 1분).
// 그 전에 통신 없이 sim.js만으로, 자리가 빠지거나 덮치기 · 착지와 순서가 뒤바뀌어도 판정이 같은지 봐요.
//   node tools/servercheck.js
const { spawn } = require('child_process'); const WebSocket = require('ws'), path = require('path');
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: '3117', MATCH_SEC: '34', NO_OPEN: '1' } }); srv.stderr.on('data', (d) => console.log('ERR', '' + d));
const S = require('../sim.js'), http = require('http');
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), tx = (w, m) => w.send(JSON.stringify(m)); let bad = 0; const ok = (n, v, x) => { if (!v) bad++; console.log(v ? 'ok  ' : 'FAIL', n, x === undefined ? '' : JSON.stringify(x)); };
const open = (first) => new Promise((r) => { const w = new WebSocket('ws://localhost:3117/ws'); w.log = []; w.ev = []; w.n = 0; w.bytes = 0; w.on('message', (raw) => { w.n++; w.bytes += raw.length; const m = JSON.parse(raw); if (m.t === 'f') { w.f = m; w.clk = Math.max(w.clk === undefined ? -1e15 : w.clk, m.T - performance.now()); if (w.id) w.me = m.f.find((a) => a[0] === w.id); } else if (m.t === 'state') w.s = m; else if (m.t === 'ev') w.ev.push(...m.e); else if (m.t === 'spawn') w.sp = m; else w.log.push(m); if (m.t === 'you') w.id = m.id; }); w.on('open', () => { if (first) tx(w, first); r(w); }); });
const at = (w) => Math.round(performance.now() + w.clk), see = (w) => w.f.f.flatMap((a) => (a[0] === w.id ? [] : [a[0], 60])); // 그 폰이 맞춘 서버 시각 · 상대를 얼마나 과거로 그리는지
const pos = (w, x, z, y, more) => tx(w, { t: 'p', a: [w.sp.s, x, z, y, at(w)], ...more });
async function walk(w, x, z, y) { let a = w.me ? w.me[1] : w.sp.x, b = w.me ? w.me[2] : w.sp.z; for (let i = 0; i < 40; i++) { const d = Math.hypot(x - a, z - b), k = Math.min(1, 2 / (d || 1)); a += (x - a) * k; b += (z - b) * k; pos(w, a, b, y); await wait(20); if (d < 0.01) break; } for (let i = 0; i < 5; i++) { pos(w, x, z, y); await wait(50); } } // (진짜 폰처럼 서 있는 동안에도 자리를 보냄)
async function leap(w, x0, z0, y, len, lose) { // lose: 날아가는 중의 자리가 하나도 안 닿음 (덮치기와 착지만)
  const v = see(w), d = [at(w), x0, z0, y]; tx(w, { t: 'dash', s: w.sp.s, d, v }); let q = 0; while (q + 0.33 < len) { await wait(16); q += 0.33; if (!lose) pos(w, x0 + Math.sin(y) * q, z0 + Math.cos(y) * q, y, { d, v }); }
  await wait(16); tx(w, { t: 'land', s: w.sp.s, k: 'miss', n: d[0], a: [x0 + Math.sin(y) * len, z0 + Math.cos(y) * len, y, at(w)], v }); await wait(120);
}
const get = (path, h) => new Promise((r) => http.get({ port: 3117, path, headers: h || {} }, (q) => { let n = 0; q.on('data', (b) => { n += b.length; }); q.on('end', () => r({ code: q.statusCode, h: q.headers, n })); }));
// 덮치기 하나를 여러 가지로 전해 봄. how(k, n): 날아가는 중의 k번째 자리를 어떻게 할지 → 'x' 사라짐 · 0 제때 · -1 'dash'보다 먼저 · 1 'land'보다 나중
function duel(c, how) {
  const w = S.createWorld(), a = S.add(w, 1), b = S.add(w, 2), out = []; w.map = { ...w.map, boxes: [], rounds: [], bushes: [] }; for (let i = 0; i < 6; i++) S.step(w);
  const t0 = w.now, B = (t) => { const s = (t - t0) / 1000; return [c.x + Math.sin(c.go) * c.v * s, c.z + Math.cos(c.go) * c.v * s, c.go]; }, A = (q) => [Math.sin(c.aim) * q, Math.cos(c.aim) * q, c.aim];
  Object.assign(a, { x: 0, z: 0, yaw: c.aim }); Object.assign(b, { x: c.x, z: c.z, yaw: c.go }); S.R.straight(b.tx, b.tz, c.x, c.z, c.go); a.at = b.at = t0; a.hist.length = b.hist.length = 0; S.step(w);
  const L = [], put = (t, f) => L.push([t, f]), leapAt = t0 + 400, see = [2, c.lag], d = [leapAt, 0, 0, c.aim], n = 18, end = leapAt + 300;
  for (let t = t0 + 50; t < end + 200; t += 50) put(t + 20, (now) => S.move(w, b, b.seq, ...B(t), t, null, [], now)); // 달아나는 쪽: 초당 20번
  for (let t = t0 + 50; t < leapAt; t += 50) put(t + 15, (now) => S.move(w, a, a.seq, 0, 0, c.aim, t, null, [], now));
  put(leapAt + 30, (now) => S.dash(w, a, a.seq, d, see, now)); put(end + 30, (now) => S.land(w, a, a.seq, 'miss', d[0], [...A(6), end], see, now));
  for (let k = 1; k <= n; k++) { const h = how(k, n), t = leapAt + 300 * k / n; if (h !== 'x') put(t + (h < 0 ? Math.max(1, 29 - 300 * k / n) : h > 0 ? 45 + 300 * (n - k) / n : 30), (now) => S.move(w, a, a.seq, ...A(6 * k / n), t, d, see, now)); }
  L.sort((p, q) => p[0] - q[0]); const seq = a.seq; let k = 0; for (let i = 0; i < 70; i++) { S.step(w); while (k < L.length && L[k][0] <= w.now) L[k++][1](w.now); for (const e of w.ev) if (e.k !== 'pounce') out.push(e.k); w.ev.length = 0; }
  return (a.seq === seq ? '' : '제자리로 ') + (out.find((q) => q !== 'spawn') || '없음');
}
function duels() {
  const N = 400, R = Math.random, how = { '반이 사라짐': () => (R() < 0.5 ? 'x' : 0), '모두 사라짐 (덮치기 · 착지만)': () => 'x', '자리가 덮치기보다 먼저 옴': (k) => (k < 3 ? -1 : 0), '끝자리들이 착지보다 나중에 옴': (k, n) => (k > n - 5 ? 1 : 0) }, same = {}, kinds = {}; for (const k in how) same[k] = 0;
  for (let i = 0; i < N; i++) { const q = 1.5 + R() * 5, g = R() * 7, c = { aim: 0, x: (R() - 0.5) * 4, z: q, go: g, v: R() < 0.2 ? 0 : 7, lag: 40 + R() * 80 }; c.x -= Math.sin(g) * c.v * 0.45; c.z -= Math.cos(g) * c.v * 0.45; const r = duel(c, () => 0); kinds[r] = (kinds[r] || 0) + 1; for (const k in how) if (duel(c, how[k]) === r) same[k]++; }
  ok('판정이 고루 나옴', kinds.steal > N * 0.1 && kinds.block > N * 0.05 && kinds.miss > N * 0.1 && Object.keys(kinds).length === 3, kinds); for (const k in how) ok(k + ': 판정 그대로', same[k] >= N * 0.97, same[k] + '/' + N);
}
(async () => {
  duels(); await wait(600); const h = await open({ t: 'host' }); while (!h.s) await wait(30); ok('연습 인형 셋', h.s.dummies.length === 3 && h.s.players.length === 0); const j = async (k, n) => { const w = await open(); tx(w, { t: 'join', key: k.padEnd(12, 'x'), name: n }); for (let i = 0; i < 100 && !(w.id && w.sp && w.me); i++) await wait(30); await wait(80); return w; };
  const a = await j('aaaa', '가'), b = await j('bbbb', '나'); ok('두 명 대기실', h.s.players.length === 2 && a.sp && b.sp);
  await walk(b, 0, 8, 0); await walk(a, 0, 2, 0); ok('알려 준 자리로', Math.hypot(b.me[1], b.me[2] - 8) < 0.05 && Math.abs(a.me[2] - 2) < 0.05, [a.me.slice(1, 3), b.me.slice(1, 3)]);
  await wait(1200); await leap(a, 0, 2, 0, 5); const st = a.ev.find((e) => e.k === 'steal'); ok('뒤에서 덮치면 뺏음', st && st.by === a.id && st.id === b.id && a.me[8].length === 1 && a.me[7] === 1 && st.pts === 1, a.me);
  ok('뺏긴 사람은 터짐', b.me[4] === 4); const s0 = b.sp.s; await wait(2700); ok('2.5초 뒤 새 자리로 다시', b.sp.s > s0 && b.me[4] === 0 && (b.me[5] & 2) === 2, b.sp);
  a.ev.length = 0; await walk(a, 0, 1, 0); await wait(1300); ok('꼬리 사냥에서는 둥지가 없음', !a.ev.some((e) => e.k === 'hang') && a.me[8].length === 1); tx(h, { t: 'kind', v: 'nest' }); await wait(1300); ok('둥지전으로 바꾸면 1초에 걸림', a.ev.some((e) => e.k === 'hang' && e.pts === 1) && a.me[8].length === 0, a.me);
  tx(h, { t: 'kind', v: 'hunt' }); { const q = a.f.f.find((f) => f[0] === -3); await walk(a, q[1], q[2] - 4.5, 0); a.ev.length = 0; const s1 = a.me[7]; let e = null; for (let i = 0; i < 4 && !e; i++) { await wait(1500); const y = 0; await leap(a, q[1], q[2] - 4.5, y, 5); e = a.ev.find((v) => v.k === 'steal' && v.id === -3); if (!e) await walk(a, q[1], q[2] - 4.5, 0); } ok('꼬리 둘 더 단 인형은 3점', e && e.n === 3 && a.me[7] - s1 === 3 && !b.ev.some((v) => v.k === 'spawn' && v.id < 0), e); await wait(1400); ok('인형은 바로 돌아옴', a.f.f.find((f) => f[0] === -3)[4] === 0); }
  await walk(b, 0, 7, 0); await walk(a, 0, 12.5, Math.PI); await wait(1500); a.ev.length = 0; await leap(a, 0, 12.5, Math.PI, 5.6); ok('앞에서 덮치면 막힘', a.ev.some((e) => e.k === 'block' && e.id === a.id && e.by === b.id) && a.me[4] === 3 && b.me[4] !== 4, a.ev.map((e) => e.k));
  await wait(1500); await walk(b, 0, 8, 0); await walk(a, 0, 2, 0); a.ev.length = 0; await leap(a, 0, 2, 0, 5, true); ok('날아가는 중의 자리가 다 사라져도 뺏음', a.ev.some((e) => e.k === 'steal' && e.by === a.id && e.id === b.id), a.ev.map((e) => e.k)); await wait(2700);
  await walk(a, 0, 0, 0); { const s = a.sp.s; tx(a, { t: 'p', a: [s, 3, 3, 0, at(a) - 400] }); await wait(80); ok('늦게 온 옛 자리는 버림', Math.hypot(a.me[1], a.me[2]) < 0.05, a.me.slice(1, 3)); await wait(700); pos(a, 0, -9, 0); await wait(100); ok('소식이 끊긴 사이 멀리 뛴 것은 인정', a.sp.s === s && Math.abs(a.me[2] + 9) < 0.05, a.me.slice(1, 3)); pos(a, 0, 0, 0); await wait(100); ok('순간 이동은 제자리로', a.sp.s > s && Math.abs(a.me[2] + 9) < 0.05 && a.me[10] === a.sp.s, a.me.slice(1, 3)); }
  { const p0 = at(a); pos(a, 0, -8.5, 0); await wait(100); ok('자리에 잰 시각이 붙음', Math.abs(a.f.T - a.me[9] - p0) <= 3, a.f.T - a.me[9] - p0); const bot = a.f.f.find((f) => f[0] === -1); ok('인형 · 봇의 자리는 늘 새것', bot[9] >= 0 && bot[9] <= 17, bot[9]); }
  { const j = await get('/vendor/three.module.min.js', { 'accept-encoding': 'gzip' }), k = await get('/vendor/three.module.min.js', { 'accept-encoding': 'gzip', 'if-none-match': j.h.etag }), l = await get('/'); ok('파일은 줄여서 보내고, 그대로면 다시 안 보냄', j.code === 200 && j.h['content-encoding'] === 'gzip' && j.n < 200e3 && k.code === 304 && k.n === 0 && l.code === 200 && !l.h['content-encoding'], [j.n, k.code]); }
  tx(h, { t: 'bots', n: 7 }); await wait(150); ok('봇을 채워도 8명', h.s.players.length === 8); tx(h, { t: 'start' }); await wait(3400); ok('경기 시작: 인형은 빠짐', h.f.m === 'play' && h.f.f.every((f) => f[0] > 0) && h.f.sl.length === 8 && !a.f.sl, h.f.m);
  const c = await j('cccc', '다'); ok('경기 중 끼어들기: 8명 그대로', h.f.f.length === 8 && h.s.players.filter((p) => p.bot).length === 5 && c.me); ok('색이 겹치지 않음', new Set(h.s.players.map((p) => p.color)).size === 8);
  c.terminate(); await wait(150); ok('끊기면 목록에 끊김', h.s.players.find((p) => p.name === '다').up === false); const c2 = await open({ t: 'hello', key: 'cccc'.padEnd(12, 'x') }); await wait(150); ok('다시 접속하면 이어짐', c2.id && c2.sp && c2.s.map);
  for (const m of [{ t: 'p', a: [1, 'x', null, 0, 0] }, { t: 'p' }, { t: 'dash', s: a.sp.s, y: 'q' }, { t: 'land' }, { t: 'aim' }, { t: 'p', a: [a.sp.s, 1e9, -1e9, 1e9, -5] }, { t: 'p', a: [a.sp.s, 1e9, -1e9, 1e9, 1e12], d: [1, 2], v: 'x' }, { t: 'dash', s: a.sp.s, d: [1e12, 1e9, 1e9, 0], v: [1] }, { t: 'land', s: a.sp.s, n: 1e12, a: [0, 0, 0, 1e12], v: [null] }, { t: 'link', v: 1 }, { t: 'rtc', sdp: 1 }]) tx(a, m); a.send('{{'); a.send('\u00021,0|{"t":"p"}'); await wait(80); ok('이상한 입력에도 살아 있음', srv.exitCode === null && h.f.f.every((f) => f.slice(1, 4).every(Number.isFinite)));
  const n0 = a.n, b0 = a.bytes; await wait(3000); console.log('폰 3대일 때 폰 하나가 받는 양: 초당', Math.round((a.n - n0) / 3) + '번', Math.round((a.bytes - b0) / 3 / 102.4) / 10 + 'KB');
  const t0 = Date.now(); while (h.f.m !== 'over' && Date.now() - t0 < 40000) await wait(200); await wait(100); ok('시간이 끝나면 결과', h.f.m === 'over' && h.s.last.rows.length === 8 && h.s.last.rows.every((r) => Number.isInteger(r.blocks)), h.s.last && h.s.last.rows[0]);
  tx(h, { t: 'time', v: 61 }); tx(h, { t: 'time', v: 240 }); tx(h, { t: 'x2', v: 0 }); await wait(80); ok('설정', h.s.time === 240 && h.s.x2 === false);
  tx(h, { t: 'start' }); await wait(200); ok('한 판 더: 0점부터', h.f.m === 'count' && h.f.f.every((f) => f[7] === 0)); for (const w of [a, b, c2]) tx(w, { t: 'leave' }); await wait(200); ok('사람이 다 나가면 대기실로', h.s.mode === 'lobby'); const nb = h.s.players.length; tx(h, { t: 'kick', id: h.s.players[0].id }); await wait(120); ok('봇 내보내기', h.s.players.length === nb - 1 && h.s.bots === nb - 1);
  const d = await j('dddd', '라'); tx(h, { t: 'kick', id: d.id }); await wait(120); ok('사람 내보내기', !h.s.players.some((p) => p.name === '라'));
  console.log(bad ? bad + '개 실패' : '모두 통과'); srv.kill(); process.exit(bad ? 1 : 0);
})();
