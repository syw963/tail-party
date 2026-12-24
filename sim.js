// TAIL PARTY 판 진행 · 판정 · 봇. 서버(server.js)와 시험 도구(tools/botsim.js)가 같이 써요. 숫자 · 맵은 public/rules.js.
// 여기에는 통신이 없고 계산만 있어요. step()을 부르면 1/60초씩 흘러가요.
// 사람의 움직임은 저마다 자기 폰이 계산해서 자리를 알려 줌(move) → 조작이 늦게 느껴지지 않음. 꼬리를 잡았는지는 전부 여기서 정함.
'use strict';
const R = require('./public/rules.js');
const { P, NODES, pay, clamp, wrap, makeMap, solid, clear, inBush, drag, straight, sizeOf, ahead } = R;
const H = 1 / 60, HIST = 45, BACK_MS = 700; // 계산 간격 · 되감기용 기록 (0.75초) · 판정할 때 되감는 한계
const TAU = Math.PI * 2, tmp = [0, 0, 0];

function createWorld() {
  return {
    mode: 'lobby',   // lobby(대기실, 자유롭게 연습) → count(카운트다운) → play → over(결과)
    now: 0,          // 서버 시계 (ms, 계속 흐름)
    t: 0,            // 경기 시계 (count 동안은 -3 → 0)
    dur: 180,        // 한 판 시간
    map: makeMap(0.78),
    list: [],        // 뛰는 사람 · 봇
    kind: 'hunt',    // 모드: hunt(꼬리 사냥, 뺏으면 바로 점수) · nest(둥지전)
    x2: true,        // 마지막 30초 두 배
    leader: null,    // 지금 혼자 1등인 id
    rows: null,      // 끝났을 때 순위
    ev: [],          // 이번에 일어난 일 (서버가 읽고 비움)
  };
}
function add(w, id, opt) {
  const f = {
    id, bot: opt && opt.bot ? newBot(opt.bot) : null, dummy: (opt && opt.dummy) || null, // dummy: 대기실 연습 인형 { x, z, tail }
    x: 0, z: 0, yaw: 0, v: 0, kx: 0, kz: 0, // v: 앞으로 가는 속도(봇), kx · kz: 튕겨서 밀리는 속도(봇)
    seq: 0,          // 태어난 횟수. 폰이 보낸 자리가 태어나기 전 것이면 버림
    ix: 0, iz: 0,    // 봇의 스틱
    st: 'run',       // run · fly(덮치는 중) · down(넘어짐) · out(뺏겨서 사라짐)
    dist: 0, tm: 0, cd: 0, safe: 0, hang: 0, hid: false, flyAt: 0,
    tail: [],        // 뺏은 꼬리: 원래 주인 id 목록 (앞이 먼저 뺏은 것)
    tx: new Array(NODES).fill(0), tz: new Array(NODES).fill(0), hist: [],
    at: 0,           // 지금 자리(x · z · yaw)를 잰 시각 (서버 시계). 봇은 늘 지금, 사람은 그 폰이 잰 때
    leap: 0, fl: null, still: false, // (사람) 마지막 덮치기가 시작된 시각 = 덮치기 번호 · 날아가며 어디까지 훑었는지 { n 번호, x, z, t } · 소식이 끊겨 멈춰 있는지
    score: 0, steals: 0, lost: 0, best: 0, blocks: 0, by: null,
  };
  w.list.push(f); spawn(w, f);
  return f;
}
function remove(w, id) { const i = w.list.findIndex((f) => f.id === id); if (i >= 0) w.list.splice(i, 1); }
const get = (w, id) => w.list.find((f) => f.id === id) || null;
const nodeCount = (f) => 3 + f.tail.length;        // 허리(0) 포함
const lastK = (w) => (w.x2 && w.mode === 'play' && w.dur - w.t <= P.LAST ? P.LAST_K : 1);
const cap = (w) => (w.kind === 'nest' ? P.CAP : P.CAP_HUNT);

// 다른 사람에게서 가장 먼 자리에 태어남
function spawn(w, f) {
  if (f.dummy) { put(w, f, f.dummy.x, f.dummy.z, Math.random() * TAU); f.tail = f.dummy.tail.slice(); straight(f.tx, f.tz, f.x, f.z, f.yaw); return; }
  const m = w.map; let best = null, bd = -1;
  for (let k = 0; k < 24; k++) {
    const x = (Math.random() * 2 - 1) * (m.hx - 1.5), z = (Math.random() * 2 - 1) * (m.hz - 1.5);
    if (Math.hypot(x, z) < P.NEST_R + 3 || solid(m, x, z, P.R + 0.5, false, tmp)[2]) continue;
    let d = 99; for (const o of w.list) if (o !== f && o.st !== 'out') d = Math.min(d, Math.hypot(o.x - x, o.z - z) + (clear(m, o.x, o.z, x, z, 0, true) ? 0 : 6));
    if (d > bd) { bd = d; best = [x, z]; }
  }
  if (!best) best = [m.hx - 1.5, m.hz - 1.5];
  put(w, f, best[0], best[1], openYaw(m, best[0], best[1]));
}
// 태어나서 처음 보는 방향: 둥지 쪽이면서 앞이 트인 쪽 (울타리에 코를 박고 태어나지 않게)
function openYaw(m, x, z) {
  const home = Math.atan2(-x, -z); let best = home, bs = -1;
  for (let k = 0; k < 16; k++) { const a = home + k * TAU / 16; let d = 1; while (d < 13 && clear(m, x, z, x + Math.sin(a) * d, z + Math.cos(a) * d, 0.3, false) && Math.abs(x + Math.sin(a) * d) < m.hx && Math.abs(z + Math.cos(a) * d) < m.hz) d++; const v = d + 4 * Math.cos(a - home); if (v > bs) { bs = v; best = a; } }
  return wrap(best);
}
function put(w, f, x, z, yaw) {
  f.x = x; f.z = z; f.yaw = yaw; f.v = f.kx = f.kz = 0; f.seq++;
  f.st = 'run'; f.dist = f.tm = f.cd = f.hang = 0; f.tail = []; f.hid = false; f.hist.length = 0;
  straight(f.tx, f.tz, x, z, yaw); f.at = w.now;
  if (!f.bot && !f.dummy) { f.leap = 0; f.fl = null; mark(f, w.now); w.ev.push({ k: 'spawn', id: f.id, s: f.seq, x, z, yaw }); }
}
function toLobby(w) {
  w.mode = 'lobby'; w.t = 0; w.rows = null; w.leader = null; w.map = makeMap(0.78);
  for (const f of w.list) { f.score = f.steals = f.lost = f.best = f.blocks = 0; f.safe = 0; spawn(w, f); }
}
// 대기실 연습 인형: 제자리에서 천천히 돌아서 앞 · 뒤를 익힐 수 있음. 경기에는 안 나옴
function addDummies(w, list) { for (const d of list) add(w, d.id, { dummy: d }); }
function startMatch(w, dur) {
  w.list = w.list.filter((f) => !f.dummy);
  const n = w.list.length; if (n < 2) return false;
  w.mode = 'count'; w.t = -P.COUNT; w.dur = dur || w.dur; w.map = makeMap(sizeOf(n)); w.rows = null; w.leader = null;
  const m = w.map, order = w.list.slice().sort(() => Math.random() - 0.5), a0 = Math.random() * TAU; // 자리는 매 판 섞음
  order.forEach((f, k) => { // 맵 가장자리에 빙 둘러서 가운데를 보고 섬
    const a = a0 + (k / n) * TAU; let x = Math.sin(a) * (m.hx - 1.6), z = Math.cos(a) * (m.hz - 1.6);
    for (let i = 0; i < 4; i++) { solid(m, x, z, P.R + 0.4, false, tmp); x = tmp[0]; z = tmp[1]; }
    put(w, f, x, z, openYaw(m, x, z));
    f.score = f.steals = f.lost = f.best = f.blocks = 0; f.safe = 0; f.by = null;
    if (f.bot) { f.bot.t = 0.2 + Math.random() * 0.4; f.bot.path = null; }
  });
  w.ev.push({ k: 'count' });
  return true;
}
const frozen = (w) => w.mode === 'count' || w.mode === 'over';

// ---------- 사람: 폰이 알려 준 것 ----------
// 자리는 빠른 길로 와서 가끔 빠지고, 덮치기 · 착지(확실한 길)와 순서가 뒤바뀔 수 있음. 그래서 무엇이 빠지거나 먼저 와도 판정이 같도록
//  - 자리마다 폰이 잰 시각(서버 시계에 맞춘 것)이 있음 → 옛 자리는 버리고, 띄엄띄엄 와도 그 사이를 시각대로 이음
//  - 날아가는 중의 자리에는 덮치기가 언제 어디서 시작됐는지가 같이 있음 → 'dash'보다 먼저 와도 거기서부터 훑음. 'land'에는 마지막 자리가 있음
//  - see = 그 폰이 상대마다 얼마나(ms) 늦춰서 그리고 있었는지 [id, ms, id, ms …] → 그때 그 화면에 보이던 자리로 되감아 판정
// now = 이 소식이 온 서버 시각
function move(w, f, s, x, z, yaw, t, d, see, now) {
  if (s !== f.seq || f.st === 'out' || w.mode === 'over') return;
  if (d) dash(w, f, s, d, see, now);
  if (!take(w, f, x, z, yaw, Math.min(t, now)) || !d || f.st !== 'fly' || f.fl.n !== d[0]) return; // (이미 떨어진 뒤의 자리는 안 훑음: 착지 소식이 아직 안 온 것)
  sweep(w, f, f.x, f.z, f.at, see, now);
}
// 덮치기 시작. d = [시작한 시각, x, z, 방향]
function dash(w, f, s, d, see, now) {
  if (s !== f.seq || !(d[0] > f.leap)) return; f.leap = d[0]; // (같은 덮치기를 두 번 듣지 않음)
  if (frozen(w) || f.st !== 'run') return;
  const t = Math.min(d[0], now); take(w, f, d[1], d[2], d[3], t); if (s !== f.seq) return;
  const ok = near(f, d[1], d[2], t);
  f.st = 'fly'; f.flyAt = w.now; f.safe = 0; f.fl = { n: d[0], x: ok ? d[1] : f.x, z: ok ? d[2] : f.z, t }; w.ev.push({ k: 'pounce', id: f.id });
  sweep(w, f, f.fl.x, f.fl.z, t, see, now);
}
// 착지. n = 덮치기 번호(시작한 시각), a = 마지막 자리 [x, z, 방향, 시각]
function land(w, f, s, why, n, a, see, now) {
  if (s !== f.seq || f.st !== 'fly' || n !== f.fl.n) return;
  const t = Math.min(a[3], now); take(w, f, a[0], a[1], a[2], t); if (s !== f.seq) return;
  if (near(f, a[0], a[1], t)) sweep(w, f, a[0], a[1], t, see, now);
  if (f.st === 'fly') fall(w, f, why === 'wall' ? 'wall' : 'miss');
}
// 그 시각에 거기 있을 수 있는지: 뛰고 덮치면 초속 11m까지 감 + 넉넉히 6m. (자리가 빠지면 한 번에 멀리 옮겨 온 것처럼 보이므로 지난 시간만큼 봐 줌)
const near = (f, x, z, t) => Math.hypot(x - f.x, z - f.z) <= 6 + 0.011 * Math.abs(t - f.at);
// 새 자리 하나를 받음 (늦게 온 옛 자리면 false). 지난 자리와의 사이도 시각대로 이어서 기록해 둠 = 다른 폰들이 그리는 모습
function take(w, f, x, z, yaw, t) {
  if (!(t > f.at)) return false;
  const m = w.map, t0 = f.at, x0 = f.x, z0 = f.z, y0 = f.yaw; x = clamp(x, -m.hx, m.hx); z = clamp(z, -m.hz, m.hz);
  if (w.mode === 'count') { x = x0; z = z0; } else if (!near(f, x, z, t)) { x = x0; z = z0; if (f.st === 'fly') f.st = 'run'; w.ev.push({ k: 'spawn', id: f.id, s: ++f.seq, x, z, yaw }); } // (너무 멀리 뛰었으면 제자리로)
  const n = clamp(Math.ceil((t - t0) / (H * 1000)), 1, HIST), dy = wrap(yaw - y0);
  for (let i = 1; i <= n; i++) { const k = i / n; f.x = x0 + (x - x0) * k; f.z = z0 + (z - z0) * k; f.yaw = wrap(y0 + dy * k); drag(f.tx, f.tz, nodeCount(f), f.x, f.z, f.yaw); mark(f, t0 + (t - t0) * k); }
  f.at = t; return true;
}
function mark(f, t) { f.hist.push({ t, x: f.x, z: f.z, yaw: f.yaw, n: nodeCount(f), tx: f.tx.slice(), tz: f.tz.slice() }); if (f.hist.length > HIST) f.hist.shift(); }

// ---------- 한 칸 진행 ----------
function step(w) {
  const h = H; w.now += h * 1000;
  if (w.mode !== 'over') {
    const before = w.t; w.t += h;
    if (w.mode === 'count' && w.t >= 0) { w.mode = 'play'; w.t = 0; w.ev.push({ k: 'go' }); }
    else if (w.mode === 'play') {
      if (w.dur - before > P.LAST && w.dur - w.t <= P.LAST) w.ev.push({ k: 'last' });
      if (w.t >= w.dur) return finish(w);
    }
  }
  const fz = frozen(w), L = (w.flip = !w.flip) ? w.list.slice().reverse() : w.list.slice(); // (계산 순서 때문에 한쪽이 유리하지 않게 번갈아)
  for (const f of L) {
    if (f.st === 'out') { f.tm -= h; if (f.tm <= 0) { spawn(w, f); f.safe = P.SAFE; w.ev.push({ k: 'back', id: f.id }); } continue; }
    if (f.safe > 0) f.safe -= h;
    if (f.cd > 0) f.cd -= h;
    if (f.st === 'down') { f.tm -= h; if (f.tm <= 0) { f.st = 'run'; f.cd = P.CD; } }
    if (f.dummy) { f.yaw = wrap(f.yaw + 0.6 * h); f.safe = 0; } else if (f.bot) {
      if (!fz) botThink(w, f, h);
      if (f.st === 'fly') botFly(w, f, h);
      else if (f.st !== 'down') walk(f, h, fz);
      f.x += f.kx * h; f.z += f.kz * h; const k = Math.exp(-6 * h); f.kx *= k; f.kz *= k;
      solid(w.map, f.x, f.z, P.R, f.st === 'fly', tmp); f.x = tmp[0]; f.z = tmp[1];
    } else if (f.st === 'fly' && w.now - f.flyAt > 900) fall(w, f, 'miss'); // (폰이 끊겨서 떨어졌다는 말이 안 온 경우)
    if (f.bot || f.dummy) { drag(f.tx, f.tz, nodeCount(f), f.x, f.z, f.yaw); mark(f, w.now); f.at = w.now; } else f.still = w.now - f.at > 250; // (사람의 자리 · 꼬리는 소식이 올 때 take에서)
    nest(w, f, h, fz); f.hid = f.st === 'run' && inBush(w.map, f.x, f.z);
  }
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) if (L[i].bot && L[j].bot) apart(L[i], L[j]);
  if (w.mode === 'play') lead(w);
}
function walk(f, h, fz) {
  let x = fz ? 0 : f.ix, z = fz ? 0 : f.iz, m = Math.hypot(x, z), v = 0;
  if (m > 1) { x /= m; z /= m; m = 1; }
  if (m > 0.1) {
    const d = wrap(Math.atan2(x, z) - f.yaw), r = P.TURN * h;
    f.yaw = wrap(f.yaw + clamp(d, -r, r));
    v = P.V * f.bot.L.run * m * Math.max(0, Math.cos(d)); // 급하게 꺾는 동안은 느려짐
  }
  f.v += clamp(v - f.v, -P.ACC * h, P.ACC * h);
  f.x += Math.sin(f.yaw) * f.v * h; f.z += Math.cos(f.yaw) * f.v * h;
}
function fall(w, f, why) { f.st = 'down'; f.tm = why === 'block' || why === 'clash' ? P.DOWN_BLOCK : P.DOWN; f.v = 0; w.ev.push({ k: why, id: f.id, x: f.x, z: f.z }); }
function botFly(w, f, h) {
  const d = Math.min(P.FLY_V * h, f.dist), x0 = f.x, z0 = f.z;
  solid(w.map, f.x + Math.sin(f.yaw) * d, f.z + Math.cos(f.yaw) * d, P.R, true, tmp); f.x = tmp[0]; f.z = tmp[1]; f.dist -= d; const hit = tmp[2];
  f.fl = { n: 0, x: x0, z: z0, t: w.now }; if (sweep(w, f, f.x, f.z, w.now, null, w.now)) return;
  if (hit && Math.hypot(f.x - x0, f.z - z0) < d * 0.5) fall(w, f, 'wall'); else if (f.dist <= 1e-6) fall(w, f, 'miss');
}
// 그 시각(ms)에 있던 자리. 사람의 소식이 그 시각까지 안 왔으면 폰들이 그리는 것처럼 마지막 속도로 잠깐 더 나아간 자리
function at(w, f, t) {
  const L = f.hist, e = L[L.length - 1]; if (!e) return null;
  if (t < e.t) { let i = L.length - 1; while (i > 0 && L[i - 1].t + L[i].t > 2 * t) i--; return L[i]; } // (가장 가까운 기록)
  if (f.bot || f.dummy || f.st === 'down' || t <= e.t) return e;
  const b = L[Math.max(0, L.length - 4)]; ahead(w.map, e.x, e.z, e.x - b.x, e.z - b.z, e.t - b.t, t - e.t, f.st === 'fly', tmp); const X = tmp[0] - e.x, Z = tmp[1] - e.z;
  return { t, x: e.x + X, z: e.z + Z, yaw: e.yaw, n: e.n, tx: e.tx.map((v) => v + X), tz: e.tz.map((v) => v + Z) };
}
// 덮치는 사람이 지난번에 훑은 자리(f.fl)에서 (x1, z1)까지 지나가는 동안 처음 닿은 상대를 찾음. t1 = 여기에 온 시각
// 자리가 빠져서 한 번에 멀리 훑더라도, 지나간 곳마다 그때 그 폰 화면에 보이던 상대의 자리(see)와 견줌. 봇은 see 없이 마지막으로 알려진 자리와 견줌
function sweep(w, f, x1, z1, t1, see, now) {
  const { x: x0, z: z0, t: t0 } = f.fl, n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.2)), O = []; if (t1 < t0) return false; f.fl = { n: f.fl.n, x: x1, z: z1, t: t1 };
  const then = (o, t) => { if (!see) return o.hist[o.hist.length - 1]; let i = 0; while (i < see.length && see[i] !== o.id) i += 2; return at(w, o, clamp(t - (i < see.length ? see[i + 1] : 80), now - BACK_MS, now)); };
  for (const o of w.list) { if (o === f || o.st === 'out' || o.safe > 0) continue; const p = then(o, t1); if (p && Math.hypot(p.x - x1, p.z - z1) < 14) O.push(o); }
  for (let i = 0; i <= n; i++) {
    const x = x0 + (x1 - x0) * i / n, z = z0 + (z1 - z0) * i / n; let get1 = null, gd = 9;
    for (const o of O) {
      const p = then(o, t0 + (t1 - t0) * i / n);
      const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz) || 1e-6;
      if (d < P.BODY && clear(w.map, x, z, p.x, p.z, 0, true)) {
        if (o.st !== 'down' && (dx * Math.sin(p.yaw) + dz * Math.cos(p.yaw)) / d > P.FRONT) { bump(w, f, o, dx / d, dz / d); return true; } // 앞모습에 부딪힘 (넘어진 사람은 못 막음)
        if (d < gd) { gd = d; get1 = o; }
      }
      for (let j = 1; j < p.n; j++) { const q = Math.hypot(p.tx[j] - x, p.tz[j] - z); if (q < P.GRAB && q < gd && clear(w.map, x, z, p.tx[j], p.tz[j], 0, true)) { gd = q; get1 = o; } }
    }
    if (get1) { if (f.bot) { f.x = x; f.z = z; } steal(w, f, get1); return true; } // (사람의 자리는 폰이 알려 준 그대로: 뒤로 당기면 남들 화면에서 덜컥거림)
  }
  return false;
}
// 앞모습에 부딪힘: 덮친 쪽이 튕겨서 넘어짐. 서로 덮치다 부딪히면 둘 다
function bump(w, f, o, ux, uz) {
  const both = o.st === 'fly'; o.blocks++;
  if (f.bot) { f.kx = ux * 7; f.kz = uz * 7; }
  if (both) { if (o.bot) { o.kx = -ux * 7; o.kz = -uz * 7; } fall(w, o, 'clash'); fall(w, f, 'clash'); }
  else { fall(w, f, 'block'); w.ev[w.ev.length - 1].by = o.id; }
}
// 뺏기: 상대 꼬리가 통째로 내 꼬리 끝에 붙음
function steal(w, f, o) {
  const got = [o.id, ...o.tail], n = got.length;
  const k = lastK(w), pts = w.kind === 'nest' ? 0 : n * k; f.score += pts; // (꼬리 사냥: 뺏은 만큼 바로 점수)
  f.tail = f.tail.concat(got).slice(0, cap(w)); f.steals += n; f.best = Math.max(f.best, f.tail.length);
  f.st = 'run'; f.cd = P.CD; f.v = 4; f.hang = 0;
  o.st = 'out'; o.tm = o.dummy ? 1.2 : P.RESPAWN; o.tail = []; o.hang = 0; o.lost++; o.by = f.id; o.hid = false; o.kx = o.kz = 0;
  w.ev.push({ k: 'steal', id: o.id, by: f.id, n, pts, x2: k > 1, x: o.x, z: o.z });
}
function nest(w, f, h, fz) {
  if (w.kind !== 'nest') { f.hang = 0; return; }
  const q = w.map.nest, inN = Math.hypot(f.x - q.x, f.z - q.z) < q.r;
  if (!inN || !f.tail.length || fz || f.st !== 'run') { f.hang = 0; return; }
  f.hang += h; if (f.hang < P.HANG) return;
  const n = f.tail.length, k = lastK(w), pts = pay(n) * k;
  w.ev.push({ k: 'hang', id: f.id, n, pts, x2: k > 1, tail: f.tail.slice() });
  f.score += pts; f.tail = []; f.hang = 0;
}
function apart(a, b) { // 봇끼리는 겹치지 않게
  if (a.st === 'out' || b.st === 'out' || a.st === 'fly' || b.st === 'fly') return;
  const dx = a.x - b.x, dz = a.z - b.z, d = Math.hypot(dx, dz) || 1e-6; if (d >= 2 * P.R) return;
  const k = (2 * P.R - d) / 2 / d; a.x += dx * k; a.z += dz * k; b.x -= dx * k; b.z -= dz * k;
}
// ---------- 순위: 점수 → 덜 뺏긴 쪽. 둘 다 같으면 같은 등수 ----------
function table(w) {
  const rows = w.list.map((f) => ({ id: f.id, score: f.score, steals: f.steals, best: f.best, lost: f.lost, blocks: f.blocks })).sort((a, b) => b.score - a.score || a.lost - b.lost);
  rows.forEach((r, i) => { const q = rows[i - 1]; r.rank = q && q.score === r.score && q.lost === r.lost ? q.rank : i + 1; });
  return rows;
}
function lead(w) { // 1등이 바뀌면 알림
  let b = null, tie = false; for (const f of w.list) { if (!f.score) continue; if (!b || f.score > b.score) { b = f; tie = false; } else if (f.score === b.score) tie = true; }
  if (b && !tie && b.id !== w.leader) { if (w.leader !== null) w.ev.push({ k: 'lead', id: b.id }); w.leader = b.id; }
}
function finish(w) {
  w.t = w.dur; w.mode = 'over'; w.rows = table(w);
  for (const f of w.list) { f.ix = f.iz = 0; if (f.st === 'fly') f.st = 'run'; }
  w.ev.push({ k: 'over', win: w.rows.filter((r) => r.rank === 1).map((r) => r.id) });
}

// ---------- 봇 ----------
// react초마다 한 번씩만 판단해서 사람처럼 늦게 반응하고, 울타리 뒤 · 덤불 속은 못 봐요 (꼬리가 삐져나왔거나 많이 모은 사람은 보임).
// react: 판단 간격 · err: 조준 오차(rad) · lead: 움직이는 상대를 앞질러 겨누는 정도 · shoot: 기회가 왔을 때 한 번 판단에 덮치기로 마음먹을 확률 · run: 뛰는 속도(배)
// greed: (둥지전) 꼬리를 이만큼(최소~최대) 모으면 둥지로 · watch: 뒤에서 노리는 상대를 알아채는 정도 · lurk: 덤불에 숨어 기다리기로 마음먹는 확률
const BOT_LEVELS = {
  easy: { react: 0.55, err: 0.75, lead: 0.1, shoot: 0.42, greed: [1, 3], watch: 0.2, lurk: 0.03, run: 0.8 },
  normal: { react: 0.36, err: 0.5, lead: 0.35, shoot: 0.6, greed: [2, 4], watch: 0.55, lurk: 0.06, run: 0.9 },
  hard: { react: 0.22, err: 0.22, lead: 0.8, shoot: 0.85, greed: [2, 5], watch: 0.8, lurk: 0.05, run: 1 },
};
function newBot(level) {
  const L = BOT_LEVELS[level] || BOT_LEVELS.normal;
  return { L, level: BOT_LEVELS[level] ? level : 'normal', t: Math.random() * 0.3, tgt: null, ready: null, greed: L.greed[0] + Math.floor(Math.random() * (L.greed[1] - L.greed[0] + 1)), lurk: null, lurkT: 0, wx: 0, wz: 0, wt: 0, mem: null, path: null, pt: 0, gx: 0, gz: 0 };
}
function setBotLevel(f, level) { if (f && f.bot) f.bot = newBot(level); }
function sees(w, f, o) {
  const d = Math.hypot(o.x - f.x, o.z - f.z);
  if (o.tail.length >= P.SHOW || d < 2.6) return true;
  if (d > 24) return false;
  const m = w.map, e = nodeCount(o) - 1;
  if (!o.hid && clear(m, f.x, f.z, o.x, o.z, 0, true)) return true;
  return !inBush(m, o.tx[e], o.tz[e], 1) && clear(m, f.x, f.z, o.tx[e], o.tz[e], 0, true); // 꼬리 끝이 보임
}
function botThink(w, f, h) {
  const b = f.bot, L = b.L; b.t -= h; b.pt -= h;
  if (f.st === 'run' && b.path && !b.face) follow(w, f); // 모퉁이를 돌 때는 판단 사이에도 방향을 고침
  if (b.t > 0 || f.st === 'fly' || f.st === 'down') return;
  b.t = L.react * (0.8 + Math.random() * 0.4); b.face = false;
  const m = w.map, left = w.mode === 'play' ? w.dur - w.t : 999, seen = new Map();
  for (const o of w.list) if (o !== f && !o.dummy && o.st !== 'out') seen.set(o, sees(w, f, o));
  // 뒤 · 옆에서 나를 보고 다가오는 상대
  let thr = null, td = 7;
  for (const [o, s] of seen) {
    if (!s || o.st === 'down') continue;
    const dx = f.x - o.x, dz = f.z - o.z, d = Math.hypot(dx, dz) || 1e-6, see = (dx * Math.sin(o.yaw) + dz * Math.cos(o.yaw)) / d;
    const back = -(dx * Math.sin(f.yaw) + dz * Math.cos(f.yaw)) / d; // 1이면 내 앞, -1이면 내 뒤
    if (see > 0.6 && back < 0.5 && d < Math.min(td, 6.5)) { td = d; thr = o; }
  }
  // 노릴 상대: 가깝고, 꼬리가 길고, 넘어져 있을수록 좋음
  let best = null, bs = 0, ba = null;
  for (const [o, s] of seen) {
    if (!s || o.safe > 0.4) continue;
    const a = botAim(f, o, L), v = (1 + o.tail.length * (w.kind === 'nest' ? 0.35 : 0.6)) * (o.st === 'down' ? 1.6 : 1) * (a.clear ? 1 : 0.55) * (o.id === b.tgt ? 1.25 : 1) * (0.85 + Math.random() * 0.3) / (a.d + 3);
    if (v > bs) { bs = v; best = o; ba = a; }
  }
  // ① 기회: 닿는 거리에 꼬리가 있고 몸이나 벽에 가로막히지 않으면, 한 박자 뒤에 덮침 (대기실에서는 사람 연습을 방해하지 않게 안 덮침)
  const ready = b.ready; b.ready = null;
  if (best && w.mode === 'play' && ba.clear && ba.d < P.DASH - 0.2 && f.cd <= 0 && clear(m, f.x, f.z, ba.x, ba.z, 0.3, true)) {
    const a = Math.atan2(ba.x - f.x, ba.z - f.z), off = Math.abs(wrap(a - f.yaw));
    if (ready === best.id && off < 0.7) { f.yaw = a; f.dist = P.DASH; f.st = 'fly'; f.safe = 0; f.flyAt = w.now; w.ev.push({ k: 'pounce', id: f.id }); return; }
    if (off < 0.9 && Math.random() < (best.st === 'down' ? 0.9 : ba.d < 4 ? L.shoot * 1.6 : L.shoot)) { b.ready = b.tgt = best.id; b.lurk = null; face(f, ba.x, ba.z, 1); b.t = Math.min(b.t, L.react * 0.7); return; }
  }
  // ② 둥지: 충분히 모았거나 시간이 얼마 안 남았으면
  const home = Math.hypot(f.x, f.z);
  if (w.kind === 'nest' && f.tail.length && (f.tail.length >= b.greed || left < 8 + home / P.V * 1.4 || (home < 6 && f.tail.length > 1))) {
    b.lurk = null;
    if (home > 1.4) return go(w, f, 0, 0, 1);
    if (thr) return face(f, thr.x, thr.z, 0.2); // 거는 동안 노리는 상대를 마주 봄
    f.ix = f.iz = 0; b.path = null; return;
  }
  // ③ 피하기: 가까우면 돌아서서 앞모습으로 막고, 멀면 달아남
  if (thr && Math.random() < L.watch) {
    b.lurk = null;
    if (td < 4.5 || Math.random() < 0.4) return face(f, thr.x, thr.z, 0.5);
    let x = 2 * f.x - thr.x, z = 2 * f.z - thr.z;
    if (Math.abs(x) > m.hx - 2 || Math.abs(z) > m.hz - 2) { x = -f.x * 0.3 + (f.z - thr.z); z = -f.z * 0.3 - (f.x - thr.x); } // 벽에 몰리면 옆으로
    return go(w, f, x, z, 1);
  }
  // ④ 매복: 가끔 가까운 덤불에 들어가 잠깐 기다림
  if (b.lurk) {
    b.lurkT -= L.react;
    if (b.lurkT <= 0) b.lurk = null;
    else if (Math.hypot(b.lurk.x - f.x, b.lurk.z - f.z) > 0.7) return go(w, f, b.lurk.x, b.lurk.z, 1);
    else { if (best) return face(f, best.x, best.z, 0.12); f.ix = f.iz = 0; b.path = null; return; }
  } else if (f.tail.length < 2 && Math.random() < L.lurk) { let q = null, qd = 10; for (const u of m.bushes) { const d = Math.hypot(u.x - f.x, u.z - f.z); if (d < qd) { qd = d; q = u; } } if (q) { b.lurk = q; b.lurkT = 3 + Math.random() * 4; } }
  // ⑤ 쫓기 → 놓쳤으면 마지막으로 본 자리로 → 둥지 둘레를 돌아다님
  if (best) { b.tgt = best.id; b.mem = { x: best.x, z: best.z, t: 2.5 }; return go(w, f, ba.gx, ba.gz, 1); }
  if (b.mem) { b.mem.t -= L.react; if (b.mem.t <= 0 || Math.hypot(b.mem.x - f.x, b.mem.z - f.z) < 1.5) b.mem = null; else return go(w, f, b.mem.x, b.mem.z, 1); }
  b.wt -= L.react; if (b.wt <= 0 || Math.hypot(b.wx - f.x, b.wz - f.z) < 2) { b.wt = 6; const a = Math.random() * TAU, q = 0.25 + Math.random() * 0.6; b.wx = Math.sin(a) * m.hx * q; b.wz = Math.cos(a) * m.hz * q; }
  go(w, f, b.wx, b.wz, 1);
}
function face(f, x, z, k) { const dx = x - f.x, dz = z - f.z, d = Math.hypot(dx, dz) || 1e-6; f.ix = dx / d * k; f.iz = dz / d * k; f.bot.face = true; f.bot.path = null; }
// 그 자리로 감: 트여 있으면 곧장, 아니면 길을 찾아서
function go(w, f, x, z, k) {
  const m = w.map, b = f.bot; x = clamp(x, -m.hx + 1, m.hx - 1); z = clamp(z, -m.hz + 1, m.hz - 1); b.k = k;
  if (clear(m, f.x, f.z, x, z, P.R - 0.02, false)) b.path = [[x, z]];
  else if (!b.path || b.pt <= 0 || Math.hypot(b.gx - x, b.gz - z) > 2.5) { b.path = findPath(m, f.x, f.z, x, z); b.pt = 0.8; b.gx = x; b.gz = z; }
  follow(w, f);
}
function follow(w, f) {
  const b = f.bot, p = b.path, m = w.map; if (!p || !p.length) return;
  while (p.length > 1 && (Math.hypot(p[0][0] - f.x, p[0][1] - f.z) < 0.6 || clear(m, f.x, f.z, p[1][0], p[1][1], P.R - 0.02, false))) p.shift();
  const dx = p[0][0] - f.x, dz = p[0][1] - f.z, d = Math.hypot(dx, dz) || 1e-6; if (d < 0.15) { f.ix = f.iz = 0; return; }
  f.ix = dx / d * b.k; f.iz = dz / d * b.k;
}
// 길 찾기: 0.8m 칸 A*. 막힌 칸은 맵마다 한 번만 계산
const CELL = 0.8;
function grid(m) {
  if (m.nav) return m.nav;
  const nx = Math.ceil(m.hx * 2 / CELL), nz = Math.ceil(m.hz * 2 / CELL), bad = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) bad[j * nx + i] = solid(m, (i + 0.5) * CELL - m.hx, (j + 0.5) * CELL - m.hz, P.R + 0.05, false, tmp)[2];
  Object.defineProperty(m, 'nav', { value: { nx, nz, bad }, enumerable: false }); return m.nav; // (폰에 보내는 맵에는 안 들어감)
}
function findPath(m, x0, z0, x1, z1) {
  const { nx, nz, bad } = grid(m), cx = (x) => clamp(Math.floor((x + m.hx) / CELL), 0, nx - 1), cz = (z) => clamp(Math.floor((z + m.hz) / CELL), 0, nz - 1);
  const free = (i, j) => { for (let r = 0; r < 4; r++) for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const p = i + a, q = j + b; if (p >= 0 && q >= 0 && p < nx && q < nz && !bad[q * nx + p]) return q * nx + p; } return j * nx + i; };
  const S = free(cx(x0), cz(z0)), E = free(cx(x1), cz(z1)), ex = E % nx, ez = (E / nx) | 0;
  const g = new Float32Array(nx * nz).fill(1e9), from = new Int32Array(nx * nz).fill(-1), done = new Uint8Array(nx * nz), open = [S], fs = new Float32Array(nx * nz); g[S] = 0;
  while (open.length) {
    let bi = 0; for (let k = 1; k < open.length; k++) if (fs[open[k]] < fs[open[bi]]) bi = k;
    const c = open[bi]; open[bi] = open[open.length - 1]; open.pop(); if (c === E) break; if (done[c]) continue; done[c] = 1;
    const i = c % nx, j = (c / nx) | 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      if (!a && !b) continue; const p = i + a, q = j + b, n = q * nx + p; if (p < 0 || q < 0 || p >= nx || q >= nz || bad[n] || done[n]) continue;
      if (a && b && (bad[j * nx + p] || bad[q * nx + i])) continue; // 모서리를 비집고 지나가지 않음
      const v = g[c] + (a && b ? 1.414 : 1); if (v < g[n]) { g[n] = v; from[n] = c; fs[n] = v + Math.hypot(p - ex, q - ez); open.push(n); }
    }
  }
  if (from[E] < 0) return [[x1, z1]];
  const out = [[x1, z1]]; for (let c = E; c !== S && c >= 0; c = from[c]) out.push([(c % nx + 0.5) * CELL - m.hx, (((c / nx) | 0) + 0.5) * CELL - m.hz]);
  return out.reverse();
}
// 상대 꼬리에서 가장 가까운 마디를 앞질러 겨눔. clear: 상대 앞모습에 가로막히지 않는지, gx · gz: 뒤로 돌아 들어갈 자리
function botAim(f, o, L) {
  let bj = 1, bd = 1e9; const n = nodeCount(o);
  for (let j = 1; j < n; j++) { const d = Math.hypot(o.tx[j] - f.x, o.tz[j] - f.z); if (d < bd) { bd = d; bj = j; } }
  const H0 = o.hist[Math.max(0, o.hist.length - 10)], H1 = o.hist[o.hist.length - 1], q = H0 && H1 && H1.t > H0.t && !o.still ? 1000 / (H1.t - H0.t) : 0, vx = q ? (H1.x - H0.x) * q : 0, vz = q ? (H1.z - H0.z) * q : 0;
  const T = bd / P.FLY_V * L.lead;
  const x = o.tx[bj] + vx * T, z = o.tz[bj] + vz * T, dx = x - f.x, dz = z - f.z, d = Math.hypot(dx, dz) || 1e-6;
  const e = (Math.random() + Math.random() - 1) * L.err; // 조준이 조금씩 빗나감
  const ox = o.x + vx * T - f.x, oz = o.z + vz * T - f.z, ahead = (ox * dx + oz * dz) / d, side = Math.abs(ox * dz - oz * dx) / d;
  const front = ((f.x - o.x) * Math.sin(o.yaw) + (f.z - o.z) * Math.cos(o.yaw)) / (Math.hypot(f.x - o.x, f.z - o.z) || 1);
  let gx = x, gz = z;
  if (front > 0) { const s = (f.x - o.x) * Math.cos(o.yaw) - (f.z - o.z) * Math.sin(o.yaw) > 0 ? 1 : -1; gx = o.x + Math.cos(o.yaw) * s * 3 - Math.sin(o.yaw) * 1.5; gz = o.z - Math.sin(o.yaw) * s * 3 - Math.cos(o.yaw) * 1.5; }
  return { x: f.x + dx + dz * e, z: f.z + dz - dx * e, d, clear: front <= P.FRONT || !(ahead > 0 && ahead < d + 0.3 && side < P.BODY) || o.st === 'down', gx, gz };
}

module.exports = { R, P, H, pay, sizeOf, createWorld, add, remove, get, addDummies, startMatch, toLobby, move, dash, land, step, lastK, nodeCount, table, BOT_LEVELS, setBotLevel };
