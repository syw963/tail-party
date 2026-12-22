// TAIL PARTY(꼬리 뺏기) 규칙 · 움직임 · 봇. 서버(server.js)와 시험 도구(tools/botsim.js)가 같이 써요.
// 여기에는 통신이 없고 계산만 있어요. 판(world) 하나에 여우(fox)들이 있고, step()을 부르면 1/60초씩 흘러가요.
// 좌표: x는 큰 화면 오른쪽, z는 큰 화면 아래쪽(카메라 쪽). 여우가 보는 방향 = (sin yaw, cos yaw). 거리는 m, 시간은 초.
'use strict';

// ---------- 숫자 (해 보면서 여기만 고치면 돼요) ----------
const P = {
  H: 1 / 60,        // 계산 간격
  W: 44, D: 26,     // 경기장 가로 · 세로 (7~8명 기준)
  R: 0.8,           // 여우 몸 반지름
  V: 9,             // 뛰는 속도
  ACC: 34,          // 빨라지고 느려지는 빠르기
  TURN: 10,         // 몸을 돌리는 빠르기 (rad/s)
  DEAD: 0.15,       // 스틱을 이만큼은 밀어야 먹힘
  AIM_V: 0.35,      // 노리는 동안 속도 (배)
  AIM_T: 0.8,       // 이만큼 꾹 누르면 가장 멀리
  D_MIN: 3, D_MAX: 7, // 덮치는 거리: 톡 · 꾹
  FLY_V: 18,        // 덮치며 날아가는 속도
  SNAP: 0.6,        // 떼는 순간 스틱 쪽으로 이만큼(rad)까지 바로 맞춰 줌
  ASSIST: 0.2,      // 사람만: 이 각도(rad) 안에 잡을 수 있는 꼬리가 있으면 그쪽으로 살짝 맞춰 줌 (0이면 끔)
  GRAB: 0.95,       // 날아가는 여우 가운데에서 이 거리 안에 꼬리가 닿으면 잡음
  FRONT: 0.2,       // 상대가 나를 이만큼 마주 보고 있으면(cos) 앞모습 → 튕겨 나감
  DOWN: 1.0,        // 빗나가거나 튕겼을 때 넘어져 있는 시간
  CD: 1.0,          // 다시 노릴 수 있을 때까지
  RESPAWN: 2.5,     // 뺏긴 뒤 살아나기까지
  SAFE: 1.5,        // 살아난 뒤 무적
  CAP: 10,          // 달고 다닐 수 있는 꼬리 (내 꼬리 빼고)
  OWN: 0.6, GAP: 0.7, // 꼬리 한 마디 길이: 내 꼬리(두 마디) · 뺏은 꼬리(하나에 한 마디)
  NEST_R: 2.6,      // 둥지 크기
  HANG: 1.0,        // 둥지에 이만큼 머물면 걸림
  LAST: 30, LAST_K: 2, // 마지막 30초는 두 배
  COUNT: 3,         // 출발 전 카운트다운
  HIDE: 0.85,       // 부시 반지름의 이 비율 안에 있으면 숨음
  SEE: 3.2,         // 숨어 있어도 이 거리 안에서는 봇이 알아챔
};
// 인원에 따라 경기장 크기 (배)
const sizeOf = (n) => (n >= 7 ? 1 : n >= 5 ? 0.9 : n >= 3 ? 0.78 : 0.65);
// 한 번에 n개를 걸면: 1 · 3 · 6 · 10 · 15 … (많이 모아 걸수록 크게 뜀)
const pay = (n) => { const k = Math.min(P.CAP, n); return k * (k + 1) / 2; };

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => { a %= TAU; return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a; };

// ---------- 맵 (가운데 둥지, 좌우 · 위아래가 똑같음) ----------
function makeMap(s) {
  const four = (x, z, r) => [[x, z], [-x, z], [x, -z], [-x, -z]].map(([a, b]) => ({ x: a * s, z: b * s, r }));
  return {
    s, hx: P.W / 2 * s, hz: P.D / 2 * s,
    rocks: [...four(9, 5.5, 1.4), { x: -15.5 * s, z: 0, r: 1.6 }, { x: 15.5 * s, z: 0, r: 1.6 }],
    bushes: [...four(15.5, 8.4, 2.7), { x: 0, z: 9.4 * s, r: 2.7 }, { x: 0, z: -9.4 * s, r: 2.7 }],
    nest: { x: 0, z: 0, r: P.NEST_R },
  };
}

// ---------- 판 ----------
function createWorld() {
  return {
    mode: 'lobby',   // lobby(대기실, 자유롭게 뛰기) → count(카운트다운) → play → over(결과)
    t: 0,            // 경기 시계 (count 동안은 -3 → 0)
    dur: 180,        // 한 판 시간
    map: makeMap(0.9),
    foxes: [],
    leader: null,    // 지금 혼자 1등인 여우 id
    rows: null,      // 끝났을 때 순위 [{ id, score, steals, rank }]
    ev: [],          // 이번에 일어난 일 (서버가 읽고 비움)
  };
}
const NODES = P.CAP + 3; // 엉덩이 + 내 꼬리 두 마디 + 뺏은 꼬리
function addFox(w, id, opt) {
  const f = {
    id, bot: opt && opt.bot ? newBot(opt.bot) : null,
    x: 0, z: 0, yaw: 0, v: 0, kx: 0, kz: 0, // kx, kz: 튕겨서 밀리는 속도
    ix: 0, iz: 0, held: false,              // 입력: 스틱(-1~1), 버튼을 누르고 있는지
    st: 'run',       // run · aim(노리는 중) · fly(덮치는 중) · down(넘어짐) · out(뺏겨서 사라짐)
    ch: 0, dist: 0, tm: 0, cd: 0, safe: 0, hang: 0, hid: false,
    tail: [],        // 뺏은 꼬리: 원래 주인 id 목록 (앞이 먼저 뺏은 것)
    tx: new Array(NODES).fill(0), tz: new Array(NODES).fill(0),
    score: 0, steals: 0, lost: 0, best: 0, by: null, born: 0,
  };
  w.foxes.push(f); spawn(w, f);
  return f;
}
function removeFox(w, id) { const i = w.foxes.findIndex((f) => f.id === id); if (i >= 0) w.foxes.splice(i, 1); }
const getFox = (w, id) => w.foxes.find((f) => f.id === id) || null;
const nodeCount = (f) => 3 + f.tail.length;        // 엉덩이(0) 포함
const lastK = (w) => (w.mode === 'play' && w.dur - w.t <= P.LAST ? P.LAST_K : 1);
const worth = (w, f) => pay(f.tail.length) * lastK(w); // 지금 걸면 받을 점수

// 다른 여우에게서 가장 먼 자리에 태어남 (바위 · 둥지는 피함)
function spawn(w, f) {
  const m = w.map; let best = null, bd = -1;
  for (let k = 0; k < 14; k++) {
    const x = (Math.random() * 2 - 1) * (m.hx - 2), z = (Math.random() * 2 - 1) * (m.hz - 2);
    if (m.rocks.some((r) => Math.hypot(r.x - x, r.z - z) < r.r + 1.4) || Math.hypot(x, z) < P.NEST_R + 2) continue;
    let d = 99; for (const o of w.foxes) if (o !== f && o.st !== 'out') d = Math.min(d, Math.hypot(o.x - x, o.z - z));
    if (d > bd) { bd = d; best = [x, z]; }
  }
  if (!best) best = [m.hx - 3, m.hz - 3];
  put(f, best[0], best[1], Math.atan2(-best[0], -best[1]));
}
function put(f, x, z, yaw) {
  f.x = x; f.z = z; f.yaw = yaw; f.v = f.kx = f.kz = 0;
  f.st = 'run'; f.ch = f.dist = f.tm = f.cd = f.hang = 0; f.tail = []; f.hid = false;
  for (let i = 0; i < NODES; i++) { f.tx[i] = x - Math.sin(yaw) * (P.R + 0.6 * i); f.tz[i] = z - Math.cos(yaw) * (P.R + 0.6 * i); }
}
function toLobby(w) {
  w.mode = 'lobby'; w.t = 0; w.rows = null; w.leader = null; w.map = makeMap(0.9);
  for (const f of w.foxes) { f.score = f.steals = f.lost = f.best = 0; f.safe = 0; spawn(w, f); }
}
function startMatch(w, dur) {
  const n = w.foxes.length; if (n < 2) return false;
  w.mode = 'count'; w.t = -P.COUNT; w.dur = dur || w.dur; w.map = makeMap(sizeOf(n)); w.rows = null; w.leader = null;
  const order = w.foxes.slice().sort(() => Math.random() - 0.5), a0 = Math.random() * TAU; // 자리는 매 판 섞음
  order.forEach((f, k) => { // 둥지를 둘러싸고 가운데를 보며 섬
    const a = a0 + (k / n) * TAU; let x = Math.sin(a) * w.map.hx * 0.6, z = Math.cos(a) * w.map.hz * 0.62;
    for (const r of w.map.rocks) { const d = Math.hypot(x - r.x, z - r.z) || 1e-6, q = r.r + 1.2; if (d < q) { x = r.x + (x - r.x) / d * q; z = r.z + (z - r.z) / d * q; } }
    put(f, x, z, Math.atan2(-x, -z));
    f.score = f.steals = f.lost = f.best = 0; f.safe = 0; f.held = false; f.by = null; f.born = 0;
    if (f.bot) f.bot.t = 0.2 + Math.random() * 0.4;
  });
  w.ev.push({ k: 'count' });
  return true;
}

// ---------- 버튼 ----------
function press(w, f) { f.held = true; tryAim(w, f); }
function tryAim(w, f) {
  if (w.mode === 'count' || w.mode === 'over' || f.st !== 'run' || f.cd > 0) return;
  f.st = 'aim'; f.ch = 0; w.ev.push({ k: 'aim', id: f.id });
}
function release(w, f) { f.held = false; if (f.st === 'aim') launch(w, f); }
const reach = (f) => P.D_MIN + (P.D_MAX - P.D_MIN) * clamp(f.ch / P.AIM_T, 0, 1); // 지금 떼면 날아갈 거리
function launch(w, f) {
  if (Math.hypot(f.ix, f.iz) > P.DEAD) f.yaw = wrap(f.yaw + clamp(wrap(Math.atan2(f.ix, f.iz) - f.yaw), -P.SNAP, P.SNAP));
  f.dist = reach(f);
  if (!f.bot && P.ASSIST > 0) { // 살짝 맞춰 주기: 닿을 수 있는 꼬리 가운데 방향이 가장 가까운 것
    let best = P.ASSIST, turn = 0;
    for (const o of w.foxes) {
      if (o === f || o.st === 'out' || o.safe > 0 || o.hid) continue;
      for (let j = 1; j < nodeCount(o); j++) {
        const dx = o.tx[j] - f.x, dz = o.tz[j] - f.z, d = Math.hypot(dx, dz);
        if (d > f.dist + P.GRAB) continue;
        const a = wrap(Math.atan2(dx, dz) - f.yaw); if (Math.abs(a) < best) { best = Math.abs(a); turn = a; }
      }
    }
    f.yaw = wrap(f.yaw + turn);
  }
  f.st = 'fly'; f.safe = 0;
  w.ev.push({ k: 'pounce', id: f.id, d: Math.round(f.dist * 10) / 10 });
}

// ---------- 한 칸 진행 ----------
function step(w) {
  const h = P.H, frozen = w.mode === 'count' || w.mode === 'over';
  if (w.mode !== 'over') {
    const before = w.t; w.t += h;
    if (w.mode === 'count' && w.t >= 0) { w.mode = 'play'; w.t = 0; w.ev.push({ k: 'go' }); }
    else if (w.mode === 'play') {
      if (w.dur - before > P.LAST && w.dur - w.t <= P.LAST) w.ev.push({ k: 'last' });
      if (w.t >= w.dur) return finish(w);
    }
  }
  const L = (w.flip = !w.flip) ? w.foxes.slice().reverse() : w.foxes.slice(); // (계산 순서 때문에 한쪽이 유리하지 않게 번갈아)
  for (const f of L) {
    if (f.st === 'out') { f.tm -= h; if (f.tm <= 0) { spawn(w, f); f.safe = P.SAFE; f.born = w.t; w.ev.push({ k: 'back', id: f.id }); } continue; }
    if (f.safe > 0) f.safe -= h;
    if (f.cd > 0) f.cd -= h;
    if (f.held && f.st === 'run' && f.cd <= 0) tryAim(w, f); // 누른 채 기다렸으면 되는 순간 바로 노리기 시작
    if (f.bot && !frozen) botThink(w, f, h);
    if (f.st === 'down') { f.tm -= h; if (f.tm <= 0) { f.st = 'run'; f.cd = P.CD; } }
    else if (f.st === 'fly') { fly(w, f, h, L); }
    else walk(f, h, frozen);
    f.x += f.kx * h; f.z += f.kz * h; const k = Math.exp(-6 * h); f.kx *= k; f.kz *= k;
    solid(w, f); drag(f); nest(w, f, h, frozen);
    f.hid = (f.st === 'run' || f.st === 'aim') && w.map.bushes.some((b) => Math.hypot(b.x - f.x, b.z - f.z) < b.r * P.HIDE);
  }
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) apart(L[i], L[j]);
  if (w.mode === 'play') lead(w);
}
function walk(f, h, frozen) {
  let x = frozen ? 0 : f.ix, z = frozen ? 0 : f.iz, m = Math.hypot(x, z), v = 0;
  if (m > 1) { x /= m; z /= m; m = 1; }
  if (m > P.DEAD) {
    const d = wrap(Math.atan2(x, z) - f.yaw), r = P.TURN * h;
    f.yaw = wrap(f.yaw + clamp(d, -r, r));
    v = P.V * m * (0.3 + 0.7 * Math.max(0, Math.cos(d))); // 급하게 꺾는 동안은 조금 느려짐
  }
  if (f.st === 'aim') { v *= P.AIM_V; f.ch = Math.min(P.AIM_T, f.ch + h); }
  f.v += clamp(v - f.v, -P.ACC * h, P.ACC * h);
  f.x += Math.sin(f.yaw) * f.v * h; f.z += Math.cos(f.yaw) * f.v * h;
}
function fall(w, f, why) { f.st = 'down'; f.tm = P.DOWN; f.v = 0; w.ev.push({ k: why, id: f.id, x: f.x, z: f.z }); }
function fly(w, f, h, L) {
  const m = Math.min(P.FLY_V * h, f.dist), sy = Math.sin(f.yaw), cy = Math.cos(f.yaw);
  f.x += sy * m; f.z += cy * m; f.dist -= m;
  for (const o of L) {
    if (o === f || o.st === 'out' || o.safe > 0) continue;
    const dx = f.x - o.x, dz = f.z - o.z, d = Math.hypot(dx, dz) || 1e-6, front = (dx * Math.sin(o.yaw) + dz * Math.cos(o.yaw)) / d;
    if (d < 2 * P.R && front > P.FRONT) { // 앞모습에 부딪힘: 내가 튕겨서 넘어짐 (서로 덮치다 부딪히면 둘 다)
      f.kx = dx / d * 7; f.kz = dz / d * 7; o.kx -= dx / d * 3; o.kz -= dz / d * 3;
      if (o.st === 'fly') { o.kx = -dx / d * 7; o.kz = -dz / d * 7; fall(w, o, 'clash'); }
      return fall(w, f, 'block');
    }
    let hit = d < 2 * P.R - 0.1; // 엉덩이 · 옆구리도 꼬리로 침
    for (let j = 1; !hit && j < nodeCount(o); j++) hit = Math.hypot(o.tx[j] - f.x, o.tz[j] - f.z) < P.GRAB;
    if (hit) return steal(w, f, o);
  }
  if (w.map.rocks.some((r) => Math.hypot(f.x - r.x, f.z - r.z) < r.r + P.R - 0.1)) return fall(w, f, 'block');
  if (f.dist <= 1e-6) fall(w, f, 'miss');
}
// 뺏기: 상대 꼬리가 통째로 내 꼬리 끝에 붙음
function steal(w, f, o) {
  const got = [o.id, ...o.tail], n = got.length;
  f.tail = f.tail.concat(got).slice(0, P.CAP); f.steals += n; f.best = Math.max(f.best, f.tail.length);
  f.st = 'run'; f.cd = P.CD; f.v = 4; f.hang = 0;
  o.st = 'out'; o.tm = P.RESPAWN; o.tail = []; o.hang = 0; o.lost++; o.by = f.id; o.hid = false; o.kx = o.kz = 0;
  w.ev.push({ k: 'steal', id: o.id, by: f.id, n, x: o.x, z: o.z });
}
function nest(w, f, h, frozen) {
  const nr = w.map.nest, inN = Math.hypot(f.x - nr.x, f.z - nr.z) < nr.r;
  if (!inN || !f.tail.length || frozen || (f.st !== 'run' && f.st !== 'aim')) { f.hang = 0; return; }
  f.hang += h; if (f.hang < P.HANG) return;
  const n = f.tail.length, k = lastK(w), pts = pay(n) * k;
  w.ev.push({ k: 'hang', id: f.id, n, pts, x2: k > 1, tail: f.tail.slice() });
  f.score += pts; f.tail = []; f.hang = 0;
}
// 벽 · 바위
function solid(w, f) {
  const m = w.map; f.x = clamp(f.x, -m.hx + P.R, m.hx - P.R); f.z = clamp(f.z, -m.hz + P.R, m.hz - P.R);
  for (const r of m.rocks) { const dx = f.x - r.x, dz = f.z - r.z, d = Math.hypot(dx, dz) || 1e-6, q = r.r + P.R; if (d < q) { f.x = r.x + dx / d * q; f.z = r.z + dz / d * q; } }
}
// 여우끼리는 서로 조금씩 밀려남 (덮치는 중 · 사라진 여우 빼고)
function apart(a, b) {
  if (a.st === 'out' || b.st === 'out' || a.st === 'fly' || b.st === 'fly') return;
  const dx = a.x - b.x, dz = a.z - b.z, d = Math.hypot(dx, dz) || 1e-6; if (d >= 2 * P.R) return;
  const k = (2 * P.R - d) / 2 / d; a.x += dx * k; a.z += dz * k; b.x -= dx * k; b.z -= dz * k;
}
// 꼬리는 줄에 매단 구슬처럼 앞 마디에 끌려옴
function drag(f) {
  f.tx[0] = f.x - Math.sin(f.yaw) * P.R; f.tz[0] = f.z - Math.cos(f.yaw) * P.R;
  const n = nodeCount(f);
  for (let j = 1; j < NODES; j++) {
    if (j >= n) { f.tx[j] = f.tx[j - 1]; f.tz[j] = f.tz[j - 1]; continue; }
    let dx = f.tx[j] - f.tx[j - 1], dz = f.tz[j] - f.tz[j - 1], d = Math.hypot(dx, dz);
    if (d < 1e-4) { dx = -Math.sin(f.yaw); dz = -Math.cos(f.yaw); d = 1; }
    const g = j < 3 ? P.OWN : P.GAP; f.tx[j] = f.tx[j - 1] + dx / d * g; f.tz[j] = f.tz[j - 1] + dz / d * g;
  }
}
// ---------- 순위 ----------
// 점수 → 뺏은 꼬리 수. 둘 다 같으면 같은 등수
function table(w) {
  const rows = w.foxes.map((f) => ({ id: f.id, score: f.score, steals: f.steals, best: f.best, lost: f.lost })).sort((a, b) => b.score - a.score || b.steals - a.steals);
  rows.forEach((r, i) => { const q = rows[i - 1]; r.rank = q && q.score === r.score && q.steals === r.steals ? q.rank : i + 1; });
  return rows;
}
function lead(w) { // 1등이 바뀌면 알림
  let b = null, tie = false; for (const f of w.foxes) { if (!f.score) continue; if (!b || f.score > b.score) { b = f; tie = false; } else if (f.score === b.score) tie = true; }
  if (b && !tie && b.id !== w.leader) { if (w.leader !== null) w.ev.push({ k: 'lead', id: b.id }); w.leader = b.id; }
}
function finish(w) {
  w.t = w.dur; w.mode = 'over'; w.rows = table(w);
  for (const f of w.foxes) { f.held = false; if (f.st === 'aim' || f.st === 'fly') f.st = 'run'; }
  w.ev.push({ k: 'over', win: w.rows.filter((r) => r.rank === 1).map((r) => r.id) });
}

// ---------- 봇 ----------
// 사람과 똑같은 여우를 똑같은 입력(스틱, 버튼)으로 움직여요. react초마다 한 번씩만 판단해서 사람처럼 늦게 반응해요.
// react: 판단 간격 · err: 조준 오차(rad) · lead: 움직이는 상대를 앞질러 겨누는 정도 · shoot: 기회가 왔을 때 한 번 판단에 노리기 시작할 확률
// greed: 꼬리를 이만큼(최소~최대) 모으면 둥지로 · watch: 뒤에서 노리는 상대를 알아채는 정도 · lurk: 부시에 숨어 기다리기로 마음먹는 확률
const BOT_LEVELS = {
  easy: { react: 0.45, err: 0.5, lead: 0.2, shoot: 0.13, greed: [1, 3], watch: 0.25, lurk: 0.03 },
  normal: { react: 0.3, err: 0.32, lead: 0.5, shoot: 0.2, greed: [2, 4], watch: 0.55, lurk: 0.06 },
  hard: { react: 0.18, err: 0.14, lead: 0.85, shoot: 0.38, greed: [2, 5], watch: 0.85, lurk: 0.05 },
};
function newBot(level) {
  const L = BOT_LEVELS[level] || BOT_LEVELS.normal;
  return { L, level: BOT_LEVELS[level] ? level : 'normal', t: Math.random() * 0.3, tgt: null, want: 0, greed: L.greed[0] + Math.floor(Math.random() * (L.greed[1] - L.greed[0] + 1)), lurk: null, lurkT: 0, wx: 0, wz: 0, wt: 0, idle: 0 };
}
function setBotLevel(f, level) { if (f && f.bot) f.bot = newBot(level); }
function botThink(w, f, h) {
  const b = f.bot, L = b.L; b.t -= h;
  if (f.st === 'aim' && f.ch >= b.want && b.t < L.react * 0.5) { release(w, f); return; } // 노릴 만큼 노렸으면 뗌
  if (b.t > 0 || f.st === 'fly' || f.st === 'down') return;
  b.t = L.react * (0.8 + Math.random() * 0.4);
  const m = w.map, left = w.mode === 'play' ? w.dur - w.t : 999;
  const seen = (o) => !o.hid || Math.hypot(o.x - f.x, o.z - f.z) < P.SEE;
  if (f.st === 'aim') { // 노리는 중: 목표 쪽으로 방향만 맞춤
    const o = getFox(w, b.tgt); if (!o || o.st === 'out' || o.safe > 0) { b.want = 0; return; }
    const a = botAim(f, o, L); steer(m, f, a.x, a.z, 1, true);
    return;
  }
  // 뒤 · 옆에서 나를 보고 다가오는 상대
  let thr = null, td = 6.5;
  for (const o of w.foxes) {
    if (o === f || o.st === 'out' || o.st === 'down' || !seen(o)) continue;
    const dx = f.x - o.x, dz = f.z - o.z, d = Math.hypot(dx, dz) || 1e-6, see = (dx * Math.sin(o.yaw) + dz * Math.cos(o.yaw)) / d;
    const back = -(dx * Math.sin(f.yaw) + dz * Math.cos(f.yaw)) / d; // 1이면 내 앞, -1이면 내 뒤
    if (see > 0.6 && back < 0.5 && d < (o.st === 'aim' ? td : td * 0.65)) { td = d; thr = o; }
  }
  // 노릴 상대: 가깝고, 꼬리가 길고, 넘어져 있을수록 좋음
  let best = null, bs = 0, ba = null;
  for (const o of w.foxes) {
    if (o === f || o.st === 'out' || o.safe > 0.4) continue;
    const a = botAim(f, o, L), end = nodeCount(o) - 1, out = !m.bushes.some((q) => Math.hypot(q.x - o.tx[end], q.z - o.tz[end]) < q.r);
    if (!seen(o) && !out) continue; // (숨어 있어도 꼬리가 삐져나와 있으면 들킴)
    const s = (1 + o.tail.length * 0.35) * (o.st === 'down' ? 1.6 : 1) * (a.clear ? 1 : 0.55) * (o.id === b.tgt ? 1.25 : 1) * (0.85 + Math.random() * 0.3) / (a.d + 3);
    if (s > bs) { bs = s; best = o; ba = a; }
  }
  // ① 기회: 닿는 거리에 꼬리가 있고 몸에 가로막히지 않으면 노리기
  if (best && ba.clear && ba.d < P.D_MAX - 0.5 && f.cd <= 0) {
    const off = Math.abs(wrap(Math.atan2(ba.x - f.x, ba.z - f.z) - f.yaw));
    if (off < 0.6 && Math.random() < (best.st === 'down' ? 0.9 : ba.d < 4.5 ? L.shoot * 1.6 : L.shoot)) {
      b.tgt = best.id; b.lurk = null; b.want = clamp((ba.d + 0.5 - P.D_MIN) / (P.D_MAX - P.D_MIN), 0.05, 1) * P.AIM_T;
      steer(m, f, ba.x, ba.z, 1, true); press(w, f); b.t = Math.min(b.t, 0.15); return;
    }
  }
  // ② 둥지: 충분히 모았거나 시간이 얼마 안 남았으면
  const home = Math.hypot(f.x, f.z);
  if (f.tail.length && (f.tail.length >= b.greed || left < 5 + home / P.V + 6 || (home < 6 && f.tail.length > 1))) {
    b.lurk = null;
    if (home > 1.4) return steer(m, f, 0, 0, 1);
    if (thr) return steer(m, f, thr.x, thr.z, 0.25, true); // 거는 동안 노리는 상대를 마주 봄
    f.ix = f.iz = 0; return;
  }
  // ③ 피하기: 가까우면 돌아서서 앞모습을 보이고, 멀면 달아남
  if (thr && Math.random() < L.watch) {
    b.lurk = null;
    if (td < 4 || Math.random() < 0.4) return steer(m, f, thr.x, thr.z, 0.8, true);
    let x = 2 * f.x - thr.x, z = 2 * f.z - thr.z;
    if (Math.abs(x) > m.hx - 2 || Math.abs(z) > m.hz - 2) { x = -f.x * 0.3 + (f.z - thr.z); z = -f.z * 0.3 - (f.x - thr.x); } // 벽에 몰리면 옆으로
    return steer(m, f, x, z, 1);
  }
  // ④ 매복: 가끔 가까운 부시에 들어가 잠깐 기다림
  if (b.lurk) { b.lurkT -= L.react; if (b.lurkT <= 0 || (best && ba.d > 14)) b.lurk = null; else if (Math.hypot(b.lurk.x - f.x, b.lurk.z - f.z) > 0.9) return steer(m, f, b.lurk.x, b.lurk.z, 1); else { if (best) return steer(m, f, best.x, best.z, 0.16, true); f.ix = f.iz = 0; return; } }
  else if (f.tail.length < 2 && Math.random() < L.lurk) { let q = null, qd = 9; for (const u of m.bushes) { const d = Math.hypot(u.x - f.x, u.z - f.z); if (d < qd) { qd = d; q = u; } } if (q) { b.lurk = q; b.lurkT = 3 + Math.random() * 4; } }
  // ⑤ 쫓기 · 돌아다니기
  if (best) { b.tgt = best.id; return steer(m, f, ba.gx, ba.gz, 1); }
  b.wt -= L.react; if (b.wt <= 0 || Math.hypot(b.wx - f.x, b.wz - f.z) < 2) { b.wt = 3; b.wx = (Math.random() * 2 - 1) * m.hx * 0.7; b.wz = (Math.random() * 2 - 1) * m.hz * 0.7; }
  steer(m, f, b.wx, b.wz, 1);
}
// 그쪽으로 스틱을 밂. 앞에 바위가 있으면 옆으로 비켜 감 (exact면 비키지 않고 그 방향만)
function steer(m, f, x, z, k, exact) {
  let dx = x - f.x, dz = z - f.z; const d = Math.hypot(dx, dz) || 1e-6; dx /= d; dz /= d;
  if (!exact) for (const r of m.rocks) {
    const rx = r.x - f.x, rz = r.z - f.z, ahead = rx * dx + rz * dz, side = rx * dz - rz * dx;
    if (ahead <= 0 || ahead > 4.5 || ahead > d + r.r || Math.abs(side) > r.r + 1) continue;
    const s = side > 0 ? -1 : 1, ox = dx; dx += dz * s * 1.1; dz -= ox * s * 1.1; const q = Math.hypot(dx, dz); dx /= q; dz /= q; break;
  }
  f.ix = dx * k; f.iz = dz * k;
}
// 상대 꼬리에서 가장 가까운 마디를 앞질러 겨눔. clear: 상대 몸에 가로막히지 않는지, gx · gz: 뒤로 돌아 들어갈 자리
function botAim(f, o, L) {
  let bj = 1, bd = 1e9; const n = nodeCount(o);
  for (let j = 1; j < n; j++) { const d = Math.hypot(o.tx[j] - f.x, o.tz[j] - f.z); if (d < bd) { bd = d; bj = j; } }
  const wait = f.st === 'aim' ? Math.max(0, f.bot.want - f.ch) : clamp((bd - P.D_MIN) / (P.D_MAX - P.D_MIN), 0, 1) * P.AIM_T;
  const T = (wait + bd / P.FLY_V) * L.lead, vx = Math.sin(o.yaw) * o.v, vz = Math.cos(o.yaw) * o.v;
  const x = o.tx[bj] + vx * T, z = o.tz[bj] + vz * T, dx = x - f.x, dz = z - f.z, d = Math.hypot(dx, dz) || 1e-6;
  const e = (Math.random() + Math.random() - 1) * L.err; // 조준이 조금씩 빗나감
  const ox = o.x + vx * T - f.x, oz = o.z + vz * T - f.z, ahead = (ox * dx + oz * dz) / d, side = Math.abs(ox * dz - oz * dx) / d;
  const front = (f.x - o.x) * Math.sin(o.yaw) + (f.z - o.z) * Math.cos(o.yaw);
  let gx = x, gz = z;
  if (front > 0) { const s = (f.x - o.x) * Math.cos(o.yaw) - (f.z - o.z) * Math.sin(o.yaw) > 0 ? 1 : -1; gx = o.x + Math.cos(o.yaw) * s * 3 - Math.sin(o.yaw); gz = o.z - Math.sin(o.yaw) * s * 3 - Math.cos(o.yaw); }
  return { x: f.x + dx + dz * e, z: f.z + dz - dx * e, d, clear: !(ahead > 0 && ahead < d && side < P.R * 1.7), gx, gz };
}

const API = { P, pay, sizeOf, createWorld, addFox, removeFox, getFox, startMatch, toLobby, press, release, reach, step, worth, lastK, nodeCount, table, BOT_LEVELS, setBotLevel };
if (typeof module === 'object' && module.exports) module.exports = API; // 서버 · 시험 도구 (Node)
else globalThis.TailSim = API;                                           // (나중에 혼자 연습 페이지에서)
