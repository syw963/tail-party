// TAIL PARTY(꼬리 뺏기) 공통 규칙: 숫자 · 맵 · 부딪힘 · 꼬리 줄. 서버(sim.js)와 폰(play.html) · 큰 화면(host.html)이 똑같이 써요.
// 좌표: x · z는 땅, y는 위. 보는 방향 = (sin yaw, cos yaw), 오른쪽 = (-cos yaw, sin yaw). 거리는 m, 시간은 초.
'use strict';
(function () {
// ---------- 숫자 (해 보면서 여기만 고치면 돼요) ----------
const P = {
  HX: 23, HZ: 19,   // 맵 절반 크기 (7~8명 기준)
  R: 0.42,          // 몸 반지름
  EYE: 1.5,         // 눈높이
  V: 7,             // 뛰는 속도
  BACK: 0.6, SIDE: 0.85, // 뒷걸음 · 옆걸음 속도 (배). 뒷걸음이 느려야 마주 보며 버티기만 할 수 없음
  ACC: 45,          // 빨라지고 느려지는 빠르기
  TURN: 9,          // 봇이 몸을 돌리는 빠르기 (rad/s)
  DASH: 6,          // 덮치는 거리 (누르면 바로 이만큼 날아감)
  FLY_V: 20,        // 덮치며 날아가는 속도
  GRAB: 0.95,       // 날아가는 사람에게서 이 거리 안에 꼬리가 닿으면 잡음
  BODY: 1.0,        // 몸에 닿는 거리 (등 · 옆이면 뺏고, 앞모습이면 튕김)
  FRONT: 0.4,       // 상대가 나를 이만큼 마주 보고 있으면(cos) 막힘. 0.4 = 앞쪽 좌우 66도씩
  ASSIST: 0.17,     // 이 각도(rad) 안에 잡을 수 있는 꼬리가 있으면 그쪽으로 살짝 맞춰 줌 (0이면 끔)
  DOWN: 0.9, DOWN_BLOCK: 1.4, // 넘어져 있는 시간: 빗나감 · 막힘
  CD: 0.8,          // 다시 노릴 수 있을 때까지
  SPIN: 0.16, SPIN_CD: 2, // 뒤돌기: 도는 시간 · 다시 쓸 수 있을 때까지
  RESPAWN: 2.5,     // 뺏긴 뒤 살아나기까지
  SAFE: 1.5,        // 살아난 뒤 무적 (먼저 덮치면 풀림)
  CAP: 10, CAP_HUNT: 5, // 달고 다닐 수 있는 꼬리 (내 꼬리 빼고): 둥지전 · 꼬리 사냥
  HIP: 0.3, OWN: 0.45, GAP: 0.55, // 꼬리가 시작하는 자리(등 뒤), 내 꼬리 두 마디 · 뺏은 꼬리 한 마디 길이
  SHOW: 3,          // 뺏은 꼬리가 이만큼이면 벽 너머로도 모두에게 보임
  NEST_R: 2.6,      // 둥지 크기 (둥지전)
  HANG: 1.0,        // 둥지에 이만큼 머물면 걸림 (둥지전)
  LAST: 30, LAST_K: 2, // 마지막 30초는 두 배
  COUNT: 3,         // 출발 전 카운트다운
};
// 인원에 따라 맵 크기 (배)
const sizeOf = (n) => (n >= 7 ? 1 : n >= 5 ? 0.9 : n >= 3 ? 0.78 : 0.68);
// 모드: hunt(꼬리 사냥) = 뺏은 꼬리 하나에 1점, 뺏는 순간 바로 점수. nest(둥지전) = 뺏은 꼬리를 가운데 둥지에 걸어야 점수
const KINDS = ['hunt', 'nest'];
// 둥지전에서 한 번에 n개를 걸면: 1 · 3 · 6 · 10 · 15 … (많이 모아 걸수록 크게 뜀)
const pay = (n) => { const k = Math.min(P.CAP, n); return k * (k + 1) / 2; };
const NODES = P.CAP + 3;                 // 허리 + 내 꼬리 두 마디 + 뺏은 꼬리
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const TAU = Math.PI * 2;
const wrap = (a) => { a %= TAU; return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a; };
// 이름 옆에 띄우는 점수. 꼬리 사냥: 그 사람을 잡으면 받는 점수(자기 꼬리 1개 + 달고 있는 n개). 둥지전: 지금 걸면 받을 점수
const worth = (kind, n) => (kind === 'nest' ? (n ? pay(n) : 0) : n + 1);

// ---------- 맵: 정원. 가운데 둥지, 네 귀퉁이가 같은 모양이라 어디서 태어나도 조건이 같음 ----------
// boxes: 울타리(hedge, 높아서 안 보임) · 낮은 담(low, 넘겨다보이고 덮치기로 뛰어넘음) · rounds: 바위 · 나무 (못 지나감) · bushes: 들어가 숨는 덤불
// area: 네 귀퉁이마다 나무 색이 달라서 어디쯤인지 알 수 있음 (0 분홍 · 1 노랑 · 2 하늘 · 3 주황)
function makeMap(s) {
  const boxes = [], rounds = [], bushes = [];
  const len = (v) => (v > 1.5 ? v * s : v);
  const box = (k, x, z, sx, sz, h) => boxes.push({ k, x: x * s, z: z * s, sx: len(sx), sz: len(sz), h });
  [[1, 1], [-1, 1], [1, -1], [-1, -1]].forEach(([a, b], area) => {
    box('hedge', a * 8.5, b * 6.6, 6, 1, 2.3); box('hedge', a * 11, b * 9.6, 1, 5, 2.3); // 둥지를 둘러싼 ㄱ자 울타리
    box('low', a * 16.5, b * 5, 0.8, 5, 0.95);
    box('hedge', a * 17.5, b * 13.2, 5, 1, 2.3);
    rounds.push({ k: 'tree', x: a * 5.8 * s, z: b * 14.6 * s, r: 0.45, area }, { k: 'tree', x: a * 20.4 * s, z: b * 9.2 * s, r: 0.45, area });
    bushes.push({ x: a * 7.6 * s, z: b * 9.6 * s, r: 1.7, area }, { x: a * 14.6 * s, z: b * 16.4 * s, r: 1.9, area });
  });
  for (const a of [1, -1]) {
    box('hedge', 0, a * 12.4, 7, 1, 2.3); box('low', 0, a * 6.9, 4.4, 0.8, 0.95);
    rounds.push({ k: 'rock', x: a * 13 * s, z: 0, r: 1.25 }); bushes.push({ x: a * 19.6 * s, z: 0, r: 2, area: -1 });
  }
  return { s, hx: P.HX * s, hz: P.HZ * s, boxes, rounds, bushes, nest: { x: 0, z: 0, r: P.NEST_R } };
}
// 벽 · 바위 · 나무에서 밀어냄. out = [x, z, 부딪혔는지]. air: 덮치는 중이면 낮은 담은 넘어감
function solid(m, x, z, r, air, out) {
  let hit = 0; const ex = m.hx - r, ez = m.hz - r;
  if (x > ex) { x = ex; hit = 1; } else if (x < -ex) { x = -ex; hit = 1; }
  if (z > ez) { z = ez; hit = 1; } else if (z < -ez) { z = -ez; hit = 1; }
  for (let k = 0; k < 2; k++) {
    for (const b of m.boxes) {
      if (air && b.k === 'low') continue;
      const hx = b.sx / 2, hz = b.sz / 2, dx = x - b.x, dz = z - b.z;
      if (Math.abs(dx) >= hx + r || Math.abs(dz) >= hz + r) continue;
      const cx = clamp(dx, -hx, hx), cz = clamp(dz, -hz, hz), nx = dx - cx, nz = dz - cz, d = Math.hypot(nx, nz);
      if (d >= r) continue;
      if (d > 1e-6) { x = b.x + cx + nx / d * r; z = b.z + cz + nz / d * r; }
      else if (hx - Math.abs(dx) < hz - Math.abs(dz)) x = b.x + (dx < 0 ? -1 : 1) * (hx + r); else z = b.z + (dz < 0 ? -1 : 1) * (hz + r);
      hit = 1;
    }
    for (const q of m.rounds) { const dx = x - q.x, dz = z - q.z, d = Math.hypot(dx, dz) || 1e-6, L = q.r + r; if (d < L) { x = q.x + dx / d * L; z = q.z + dz / d * L; hit = 1; } }
  }
  out[0] = x; out[1] = z; out[2] = hit; return out;
}
// 두 자리 사이가 트여 있는지. sight: 눈으로 보는 길(낮은 담 · 나무는 안 가림), pad: 지나갈 몸 두께
function clear(m, x0, z0, x1, z1, pad, sight) {
  const dx = x1 - x0, dz = z1 - z0;
  for (const b of m.boxes) {
    if (sight && b.k === 'low') continue;
    const hx = b.sx / 2 + pad, hz = b.sz / 2 + pad; let t0 = 0, t1 = 1, ok = true;
    for (const [o, d, c, h] of [[x0, dx, b.x, hx], [z0, dz, b.z, hz]]) {
      if (Math.abs(d) < 1e-9) { if (Math.abs(o - c) > h) { ok = false; break; } continue; }
      let a = (c - h - o) / d, e = (c + h - o) / d; if (a > e) { const q = a; a = e; e = q; }
      t0 = Math.max(t0, a); t1 = Math.min(t1, e); if (t0 > t1) { ok = false; break; }
    }
    if (ok) return false;
  }
  const L2 = dx * dx + dz * dz || 1e-9;
  for (const q of m.rounds) { if (sight && q.k === 'tree') continue; const t = clamp(((q.x - x0) * dx + (q.z - z0) * dz) / L2, 0, 1); if (Math.hypot(x0 + dx * t - q.x, z0 + dz * t - q.z) < q.r + pad) return false; }
  return true;
}
const inBush = (m, x, z, k) => m.bushes.some((b) => Math.hypot(b.x - x, b.z - z) < b.r * (k || 0.8));

// ---------- 꼬리: 줄에 매단 구슬처럼 앞 마디에 끌려옴. tx · tz는 길이 NODES, n = 3 + 뺏은 꼬리 수 ----------
function drag(tx, tz, n, x, z, yaw) {
  const bx = -Math.sin(yaw), bz = -Math.cos(yaw);
  tx[0] = x + bx * P.HIP; tz[0] = z + bz * P.HIP;
  for (let j = 1; j < NODES; j++) {
    if (j >= n) { tx[j] = tx[j - 1]; tz[j] = tz[j - 1]; continue; }
    let dx = tx[j] - tx[j - 1], dz = tz[j] - tz[j - 1], d = Math.hypot(dx, dz); if (d < 1e-4) { dx = bx; dz = bz; d = 1; }
    if (j === 1) { const f = (dx * bx + dz * bz) / d; if (f < 0.35) { dx = dx / d + bx * (0.6 - f); dz = dz / d + bz * (0.6 - f); d = Math.hypot(dx, dz) || 1; } } // 첫 마디는 몸을 뚫지 않고 등 뒤에
    const g = j < 3 ? P.OWN : P.GAP; tx[j] = tx[j - 1] + dx / d * g; tz[j] = tz[j - 1] + dz / d * g;
  }
}
function straight(tx, tz, x, z, yaw) { for (let j = 0; j < NODES; j++) { const q = P.HIP + (j < 3 ? j * P.OWN : 2 * P.OWN + (j - 2) * P.GAP); tx[j] = x - Math.sin(yaw) * q; tz[j] = z - Math.cos(yaw) * q; } }

// ---------- 움직임 잇기: 자리는 띄엄띄엄(초당 20~30번) 오고 가끔 빠지므로, 새것이 늦으면 마지막 속도로 이어 감. 폰이 남을 그릴 때와, 서버가 '그 폰에 보이던 자리'를 되짚을 때 같은 셈을 씀 ----------
const COAST = 120, COAST_END = 300, COAST_M = 1.6; // 0.12초까지는 그대로, 그 뒤 서서히 멈춰 0.3초에 정지. 아무리 빨라도 이 거리(m)까지 (덮치는 사람은 곧 떨어지니까)
// 마지막 자리 (x, z)에서 ms 뒤. dx · dz · gap: 그 앞 자리에서 여기까지 옮긴 거리와 걸린 시간(ms), fly: 덮치는 중(낮은 담을 넘음). 벽은 안 뚫음. out = [x, z, 마지막 걸음의 몇 배를 더 갔는지]
function ahead(m, x, z, dx, dz, gap, ms, fly, out) {
  const d = Math.hypot(dx, dz), t = clamp(ms, 0, COAST_END), s = Math.max(0, t - COAST); let k = gap > 4 && gap < 260 && d / gap < 0.025 ? (t - s * s / (2 * (COAST_END - COAST))) / gap : 0; // (너무 띄엄띄엄이거나 너무 멀리 옮긴 것은 안 이음)
  if (d * k > COAST_M) k = COAST_M / d;
  const n = Math.ceil(d * k / 0.4); out[0] = x; out[1] = z; for (let i = 0; i < n; i++) solid(m, out[0] + dx * k / n, out[1] + dz * k / n, P.R, fly, out); // (조금씩 나아감: 한 번에 가면 울타리 건너편으로 밀려날 수 있음)
  out[2] = k; return out;
}

const API = { P, NODES, KINDS, sizeOf, pay, worth, clamp, wrap, makeMap, solid, clear, inBush, drag, straight, ahead };
if (typeof module === 'object' && module.exports) module.exports = API; else globalThis.Rules = API;
})();
