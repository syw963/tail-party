// 캐릭터 모양 — 페인트볼 파티의 avatar.js를 가져와 총을 빼고 두 팔을 따로 움직이게 고친 것
//  makeCharacter(info, color, { lite }) → { group, mat, look, lite, animate(dt, moved, st, far) }
//   group : 발끝이 0인 캐릭터 전체 (앞 = -z, 오른쪽 = +x)
//   mat   : 번쩍이는 재질 (emissive). 캐릭터 한 명에 재질 하나
//   animate(dt, moved, st, far) : 매 프레임. moved = 이번 프레임에 움직인 거리(m), st = 0 뛰기 · 1 노리기 · 2 덮치기 · 3 넘어짐, far = 멀면 면을 줄여 그림
//  makeShadows(max) → 발밑 그림자 모두를 한 번에 그리는 판 { mesh, begin(), add(x, y, z), end() }
//  옷은 플레이어 색이고 머리 모양 · 머리색 · 피부색은 이름으로 정해짐 → 같은 이름이면 어느 게임에서 봐도 같은 모습.
//  그리기 부담: 캐릭터 한 명 = 그리기 한 번. 부품이 움직이는 것은 셰이더가 부품마다 자세 행렬(uPart)을 곱해서 그림.
import * as THREE from './vendor/three.module.min.js';

// ----- 고치기 쉬운 숫자 -----
export const STYLES = ['cap', 'beanie', 'spiky', 'helmet', 'cat', 'buns', 'bucket', 'pony'];
export const STYLE_LABEL = { cap: '야구모자', beanie: '방울 비니', spiky: '삐죽머리 + 고글', helmet: '페인트볼 헬멧', cat: '고양이 후드', buns: '양갈래 똥머리', bucket: '벙거지', pony: '포니테일' };
const HAIR = ['#2b2320', '#4a2f1e', '#7a4a26', '#e3b75c', '#c9673a', '#f29ab8', '#79a8f0', '#c9c7d6'];
const SKIN = ['#ffe3cc', '#f8d2b3', '#eebd98', '#d39a72', '#a8714f'];
const PANTS = '#3b4058', DARK = '#2a2c38', SHOE = '#f6f6f8';
const HEAD_Y = 1.47, HEAD_R = 0.27;   // 머리 가운데 높이·반지름 (머리 맞는 범위 1.2m 위)
const SHOULDER_Y = 1.1, SHOULDER_X = 0.245; // 팔이 기우는 축 높이 · 어깨 너비
const HIP_Y = 0.6, HIP_X = 0.11;      // 다리가 흔들리는 축
const STRIDE = 4.2;                   // 걸음: 1m 움직일 때 다리가 흔들리는 각도(라디안). 클수록 종종걸음
const SWING = 0.72;                   // 걸을 때 다리 최대 각도
const BOB = 0.025;                    // 걸을 때 몸이 튀는 높이(m)
const LEAN = 0.07;                    // 달릴 때 몸을 앞으로 숙이는 각도

// 이름 → 0 이상 정수 (어느 폰에서나 같은 값)
function hash(s) {
  let h = 2166136261;
  for (const ch of String(s || '')) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return h >>> 0;
}
export function lookOf(info) {
  const h = hash(info && info.name);
  return { style: STYLES[h % STYLES.length], hair: HAIR[(h >>> 4) % HAIR.length], skin: SKIN[(h >>> 9) % SKIN.length] };
}

// ----- 부품을 모아 한 덩어리로 -----
// 색 섞기 mix = [옷색, 머리색, 피부색] 비율. 바탕색(c)에 곱해짐 → 흰색 + 옷색 1 = 옷색, 회색 + 옷색 1 = 진한 옷색, 흰색 + 옷색 0.4 = 연한 옷색
const T = [1, 0, 0], HR = [0, 1, 0], SK = [0, 0, 1], NO = [0, 0, 0];
// 부품 번호: 꼭짓점마다 적어 두고, 셰이더가 번호에 맞는 자세 행렬을 곱함. 왼팔 · 오른팔은 따로 움직임
const P_BODY = 0, P_HEAD = 1, P_LEG_L = 2, P_LEG_R = 3, P_ARM_L = 4, P_ARM_R = 5, PARTS = 6;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, 1);
class Kit {
  constructor(lite = false, low = lite) { this.parts = []; this.part = 0; this.lite = lite; this.low = low; } // part: 지금 넣는 부품 번호 (P_BODY …), lite: 잔장식 뺌, low: 면을 덜 촘촘하게
  add(geo, { p = [0, 0, 0], r = null, q = null, s = 1, c = '#ffffff', m = NO } = {}) {
    if (q) _q.copy(q); else _q.setFromEuler(_e.set(...(r || [0, 0, 0])));
    _s.set(...(typeof s === 'number' ? [s, s, s] : s));
    geo.applyMatrix4(_m.compose(_v.set(...p), _q, _s));
    if (!geo.index) geo.setIndex([...Array(geo.attributes.position.count).keys()]);
    this.parts.push({ geo, c: _c.set(c).toArray(), m, part: this.part });
    return this;
  }
  // a → b 로 이어진 둥근 막대
  limb(a, b, rad, o = {}) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), len = d.length();
    const geo = new THREE.CapsuleGeometry(rad, Math.max(0.001, len), 3, seg(12));
    return this.add(geo, Object.assign({}, o, { p: A.add(B).multiplyScalar(0.5).toArray(), q: new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()) }));
  }
  build() {
    let nv = 0, ni = 0;
    for (const { geo } of this.parts) { nv += geo.attributes.position.count; ni += geo.index.count; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), mix = new Float32Array(nv * 4);
    const idx = new (nv > 65535 ? Uint32Array : Uint16Array)(ni);
    let ov = 0, oi = 0;
    for (const { geo, c, m, part } of this.parts) {
      const n = geo.attributes.position.count;
      pos.set(geo.attributes.position.array, ov * 3);
      nor.set(geo.attributes.normal.array, ov * 3);
      for (let i = 0; i < n; i++) { col.set(c, (ov + i) * 3); mix.set(m, (ov + i) * 4); mix[(ov + i) * 4 + 3] = part; }
      const ix = geo.index.array;
      for (let i = 0; i < ix.length; i++) idx[oi + i] = ix[i] + ov;
      ov += n; oi += ix.length;
      geo.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.setAttribute('aMix', new THREE.BufferAttribute(mix, 4)); // 색 섞기 셋 + 부품 번호
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    out.computeBoundingSphere();
    out.userData.shared = true; // 여러 캐릭터가 같이 씀 → 캐릭터가 사라져도 지우지 않음
    return out;
  }
}
// 둥근 부품의 면 개수. 1이면 매끈하지만 무거움. 0.7 → 캐릭터 하나 약 6천 삼각형 (예전 원통 캐릭터는 약 7백)
const DETAIL = 0.7, DETAIL_LITE = 0.45; // 가벼운 디자인은 면을 더 줄임
let detail = DETAIL;
const seg = (n) => Math.max(4, Math.round(n * detail));
function withDetail(d, fn) { const old = detail; detail = d; try { return fn(); } finally { detail = old; } }
const sphere = (r, w = 18, h = 12, ...a) => new THREE.SphereGeometry(r, seg(w), seg(h), ...a);
const cyl = (rt, rb, h, n = 18, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg(n), 1, open);
const torus = (r, tube, rs, ts, arc) => new THREE.TorusGeometry(r, tube, Math.max(4, seg(rs)), seg(ts), arc);

// 머리 겉면(반지름 rad)의 한 점: 얼굴 앞(-z)을 보고 dx(오른쪽) · dy(위) 만큼 → [자리, 겉면을 향하는 방향]
function onHead(dx, dy, rad = HEAD_R, lift = 0) {
  const z = -Math.sqrt(Math.max(0.0001, rad * rad - dx * dx - dy * dy));
  const n = new THREE.Vector3(dx, dy, z).normalize();
  const p = n.clone().multiplyScalar(rad + lift);
  return { p: p.toArray(), q: new THREE.Quaternion().setFromUnitVectors(FWD, n.clone().negate()) };
}

// ----- 몸통 (모든 캐릭터 같음) -----
function bodyParts(k) {
  // 유니폼 몸통: 아래가 살짝 좁고 가슴이 둥근 모양, 앞뒤로 조금 납작
  const prof = [[0.2, 0.6], [0.245, 0.66], [0.275, 0.8], [0.29, 0.94], [0.282, 1.05], [0.245, 1.13], [0.16, 1.185], [0.07, 1.205], [0.001, 1.21]].map(([r, y]) => new THREE.Vector2(r, y));
  k.add(new THREE.LatheGeometry(prof, seg(22)), { s: [1, 1, 0.82], m: T });
  // 가슴 줄무늬 (연한 옷색)
  k.add(cyl(0.294, 0.296, 0.06, 22, true), { p: [0, 0.9, 0], s: [1, 1, 0.83], m: [0.35, 0, 0] });
  // 목둘레 (흰 칼라)
  k.add(torus(0.105, 0.028, 8, 20), { p: [0, 1.175, 0], r: [Math.PI / 2, 0, 0], s: [1, 0.85, 1] });
  // 가슴 무늬: 흰 동그라미 안에 옷색 물감 방울
  if (!k.lite) {
    k.add(sphere(0.06, 14, 8), { p: [-0.11, 1.0, -0.222], s: [1, 1, 0.25] });
    k.add(sphere(0.032, 12, 8), { p: [-0.11, 0.995, -0.236], s: [1, 1.15, 0.3], m: T, c: '#d8d8d8' });
  }
  // 목
  k.add(cyl(0.085, 0.09, 0.12, 12), { p: [0, 1.22, 0], m: SK });
  // 어깨 (둥글게)
  for (const sx of [-1, 1]) k.add(sphere(0.085, 14, 10), { p: [sx * SHOULDER_X, SHOULDER_Y - 0.01, 0], s: [1, 0.85, 1], m: T });
  // 허리띠 + 버클
  k.add(cyl(0.252, 0.252, 0.07, 22), { p: [0, 0.645, 0], s: [1, 1, 0.86], c: DARK });
  if (!k.lite) k.add(new THREE.BoxGeometry(0.09, 0.06, 0.03), { p: [0, 0.645, -0.218], c: '#f2c14e' });
  // 엉덩이 (바지)
  k.add(cyl(0.225, 0.2, 0.16, 18), { p: [0, 0.55, 0], s: [1, 1, 0.86], c: PANTS });
  k.add(sphere(0.2, 18, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), { p: [0, 0.48, 0], s: [1.1, 0.5, 0.95], c: PANTS });
}

// ----- 다리 (엉덩이 축 기준, 한쪽) -----
function legParts(k) {
  k.limb([0, 0, 0], [0, -0.46, 0], 0.088, { c: PANTS });
  if (!k.lite) k.add(sphere(0.064, 12, 8), { p: [0, -0.3, -0.068], s: [1.05, 1.1, 0.5], m: T, c: '#d6d6d6' }); // 무릎 보호대 (옷색)
  k.add(sphere(0.1, 16, 10), { p: [0, -0.535, -0.045], s: [0.95, 0.62, 1.42], c: SHOE }); // 운동화
  k.add(new THREE.BoxGeometry(0.17, 0.032, 0.27), { p: [0, -0.585, -0.045], m: T, c: '#c8c8c8' }); // 옷색 밑창
}

// ----- 팔 (어깨 축 기준, 한쪽. 아래로 늘어뜨린 모양 → animate가 어깨를 축으로 돌림) -----
function armParts(k, sx) {
  const e = [sx * 0.05, -0.23, 0.02], h = [sx * 0.02, -0.43, -0.09];
  k.limb([0, 0, 0], e, 0.066, { m: T });
  if (!k.lite) k.add(sphere(0.066, 12, 10), { p: e, m: T });
  k.limb(e, h, 0.058, { m: T, c: '#e2e2e2' });
  k.add(sphere(0.082, 14, 10), { p: [h[0], h[1] - 0.03, h[2] - 0.02], s: [0.9, 1.1, 1], c: '#ffffff' }); // 하얀 장갑
  if (!k.lite) k.add(sphere(0.034, 10, 8), { p: [h[0] - sx * 0.07, h[1], h[2] - 0.05], c: '#ffffff' });
}

// ----- 머리 (머리 가운데 기준) -----
function face(k) {
  k.add(sphere(HEAD_R, 24, 18), { m: SK });
  // 귀
  if (!k.lite) for (const sx of [-1, 1]) k.add(sphere(0.058, 10, 8), { p: [sx * 0.262, -0.035, 0.01], s: [0.55, 1, 0.8], m: SK, c: '#f0f0f0' });
  // 눈 (까만 타원 + 반짝이)
  for (const sx of [-1, 1]) {
    const e = onHead(sx * 0.098, -0.02);
    k.add(sphere(0.05, 14, 10), { p: e.p, q: e.q, s: [0.8, 1.12, 0.32], c: '#1e2030' });
    const h1 = onHead(sx * 0.098 - 0.016, 0.006, HEAD_R, 0.012);
    k.add(sphere(0.016, 8, 6), { p: h1.p, q: h1.q, s: [1, 1, 0.5] });
    if (k.lite) continue;
    const h2 = onHead(sx * 0.098 + 0.014, -0.04, HEAD_R, 0.01);
    k.add(sphere(0.008, 6, 4), { p: h2.p, q: h2.q, s: [1, 1, 0.5] });
  }
  // 볼 터치
  for (const sx of [-1, 1]) { const b = onHead(sx * 0.17, -0.085, HEAD_R, -0.004); k.add(sphere(0.045, 12, 8), { p: b.p, q: b.q, s: [1.25, 0.72, 0.3], c: '#ff9fb2' }); }
  // 웃는 입
  const mo = onHead(0, -0.105, HEAD_R, 0.002);
  const smile = torus(0.03, 0.0085, 6, 12, Math.PI);
  smile.rotateZ(Math.PI);
  k.add(smile, { p: mo.p, q: mo.q, c: '#7a3340' });
}
// 짧은 머리: 정수리 + 뒤통수 + 옆머리. front=true면 이마에 앞머리
function hair(k, { top = true, back = 0.78, fringe = true, r = HEAD_R * 1.055 } = {}) {
  if (top) k.add(sphere(r, 24, 8, 0, Math.PI * 2, 0, Math.PI * 0.36), { m: HR, p: [0, 0.004, 0] });
  k.add(sphere(r, 24, 10, -0.32, Math.PI + 0.64, Math.PI * 0.3, Math.PI * (back - 0.3)), { m: HR, p: [0, 0.004, 0] });
  if (fringe && !k.lite) {
    for (const [dx, dy, sc, rz] of [[-0.15, 0.115, 1.05, 0.5], [-0.07, 0.135, 1.15, 0.2], [0.02, 0.14, 1.2, -0.1], [0.1, 0.13, 1.1, -0.35], [0.17, 0.1, 0.95, -0.6]]) {
      const f = onHead(dx, dy, r, -0.006);
      const q = f.q.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rz)));
      k.add(sphere(0.06, 12, 8), { p: f.p, q, s: [0.95 * sc, 1.25 * sc, 0.5], m: HR });
    }
  }
}
// 이마에 올려 쓴 고글: 옷색 테 + 까만 렌즈 + 반짝이 + 까만 끈
function goggles(k, rad, dy = 0.15, strapTilt = 0.42) {
  k.add(torus(rad + 0.008, 0.017, 6, 28), { r: [Math.PI / 2 + strapTilt, 0, 0], c: DARK, p: [0, dy * 0.4, 0] });
  const g = onHead(0, dy, rad, 0.03);
  const pill = (r, len) => { const geo = new THREE.CapsuleGeometry(r, len, 3, seg(14)); geo.rotateZ(Math.PI / 2); return geo; };
  k.add(pill(0.06, 0.2), { p: g.p, q: g.q, s: [1, 1, 0.55], m: T, c: '#bdbdbd' });
  const l = onHead(0, dy, rad, 0.05);
  k.add(pill(0.044, 0.19), { p: l.p, q: l.q, s: [1, 1, 0.45], c: '#2b3654' });
  const sh = onHead(-0.07, dy + 0.018, rad, 0.066);
  k.add(sphere(0.014, 8, 6), { p: sh.p, q: sh.q, s: [1.6, 1, 0.5] });
}
function headParts(k, style) {
  face(k);
  const R = HEAD_R;
  if (style === 'cap') {
    hair(k, { top: false, fringe: false });
    k.add(sphere(R * 1.1, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.43), { p: [0, 0.015, 0], m: T });
    k.add(cyl(0.21, 0.21, 0.022, 24), { p: [0, 0.095, -0.2], r: [-0.14, 0, 0], s: [1, 1, 1.1], m: T, c: '#b0b0b0' });
    k.add(sphere(0.028, 10, 6), { p: [0, R * 1.1 + 0.01, 0], m: T, c: '#c8c8c8' });
    const lg = onHead(0, 0.17, R * 1.1, 0.004);
    k.add(sphere(0.045, 12, 8), { p: [lg.p[0], lg.p[1] + 0.015, lg.p[2]], q: lg.q, s: [1, 1, 0.25] });
  } else if (style === 'beanie') {
    hair(k, { top: false });
    k.add(sphere(R * 1.1, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.44), { p: [0, 0.03, 0], s: [1, 1.08, 1], m: T });
    k.add(cyl(0.292, 0.3, 0.075, 26, true), { p: [0, 0.09, 0], m: [0.3, 0, 0] });
    k.add(torus(0.296, 0.018, 6, 26), { p: [0, 0.055, 0], r: [Math.PI / 2, 0, 0], m: [0.3, 0, 0] });
    k.add(sphere(0.085, 14, 10), { p: [0, R * 1.18 + 0.07, 0.01], m: [0.25, 0, 0] });
  } else if (style === 'spiky') {
    hair(k, { fringe: true });
    for (const [x, z, rx, rz, h] of [[0, -0.08, -0.6, 0, 0.17], [-0.12, -0.02, -0.25, 0.5, 0.15], [0.12, -0.02, -0.25, -0.5, 0.15], [0, 0.06, 0.3, 0, 0.18], [-0.1, 0.12, 0.7, 0.4, 0.14], [0.1, 0.12, 0.7, -0.4, 0.14]]) {
      k.add(new THREE.ConeGeometry(0.075, h, seg(10)), { p: [x, 0.26, z], r: [rx, 0, rz], m: HR });
    }
    goggles(k, R * 1.06, 0.15);
  } else if (style === 'helmet') {
    const HR2 = R * 1.12;
    hair(k, { top: false, fringe: false, back: 0.74 });
    k.add(sphere(HR2, 24, 8, 0, Math.PI * 2, 0, Math.PI * 0.4), { m: T });
    k.add(sphere(HR2, 24, 10, -0.45, Math.PI + 0.9, Math.PI * 0.4 - 0.001, Math.PI * 0.24), { m: T });
    for (const x of [-0.07, 0, 0.07]) k.add(new THREE.BoxGeometry(0.03, 0.03, 0.2), { p: [x, HR2 + 0.004, 0.02], m: T, c: '#a8a8a8' });
    for (const sx of [-1, 1]) k.add(cyl(0.1, 0.1, 0.05, 18), { p: [sx * 0.285, -0.035, 0.02], r: [0, 0, Math.PI / 2], m: T, c: '#a8a8a8' });
    goggles(k, HR2, 0.15, 0.25);
  } else if (style === 'cat') {
    hair(k, { top: false, back: 0.5 });
    const CR = R * 1.13;
    k.add(sphere(CR, 24, 8, 0, Math.PI * 2, 0, Math.PI * 0.4), { m: T });
    k.add(sphere(CR, 24, 12, -0.6, Math.PI + 1.2, Math.PI * 0.4 - 0.001, Math.PI * 0.45), { m: T });
    k.add(torus(0.2, 0.03, 8, 24, Math.PI * 1.25), { p: [0, -0.01, -0.21], r: [0.25, 0, -Math.PI * 1.125 + Math.PI / 2], s: [1.2, 1.25, 1], m: [0.4, 0, 0] });
    for (const sx of [-1, 1]) {
      k.add(new THREE.ConeGeometry(0.09, 0.16, 4), { p: [sx * 0.16, 0.27, 0.0], r: [0, Math.PI / 4, sx * -0.45], s: [1, 1, 0.55], m: T });
      k.add(new THREE.ConeGeometry(0.05, 0.1, 4), { p: [sx * 0.155, 0.26, -0.03], r: [0, Math.PI / 4, sx * -0.45], s: [1, 1, 0.4], c: '#ffb3c4' });
    }
  } else if (style === 'buns') {
    hair(k);
    for (const sx of [-1, 1]) {
      k.add(sphere(0.1, 16, 12), { p: [sx * 0.18, 0.22, 0.05], m: HR });
      k.add(torus(0.07, 0.022, 6, 16), { p: [sx * 0.15, 0.18, 0.04], r: [Math.PI / 2 + 0.2, sx * 0.6, 0], m: T });
    }
  } else if (style === 'bucket') {
    hair(k, { top: false });
    k.add(cyl(0.235, 0.29, 0.15, 24), { p: [0, 0.2, 0.01], m: T });
    k.add(sphere(0.235, 24, 6, 0, Math.PI * 2, 0, Math.PI / 2), { p: [0, 0.275, 0.01], s: [1, 0.25, 1], m: T });
    k.add(cyl(0.3, 0.4, 0.07, 28, true), { p: [0, 0.105, 0.01], m: T, c: '#c4c4c4' });
    k.add(cyl(0.3, 0.4, 0.07, 28, true), { p: [0, 0.103, 0.01], r: [Math.PI, 0, 0], s: [1, -1, 1], m: T, c: '#a0a0a0' }); // 챙 안쪽
    k.add(cyl(0.292, 0.292, 0.035, 24, true), { p: [0, 0.145, 0.01], c: '#ffffff' });
  } else { // pony
    hair(k);
    k.limb([0, 0.16, 0.24], [0, -0.06, 0.37], 0.075, { m: HR });
    k.add(sphere(0.085, 12, 10), { p: [0, -0.1, 0.38], s: [1, 1.2, 1], m: HR });
    k.add(torus(0.06, 0.022, 6, 16), { p: [0, 0.15, 0.26], r: [0.9, 0, 0], m: T });
  }
}

// 발밑 동그란 그림자
function shadowTex() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 4, 32, 32, 31);
  gr.addColorStop(0, 'rgba(0,0,0,.42)'); gr.addColorStop(0.6, 'rgba(0,0,0,.22)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

let SH = null;
function shared() {
  if (SH) return SH;
  const shadowGeo = new THREE.PlaneGeometry(0.95, 0.95).rotateX(-Math.PI / 2); shadowGeo.userData.shared = true;
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }); shadowMat.userData.shared = true;
  SH = { chars: {}, shadowGeo, shadowMat };
  return SH;
}
// 캐릭터 한 명의 모양 (머리 모양마다 · 종류마다 하나씩, 처음 쓸 때 만듦). 부품은 저마다 제 축(엉덩이 · 어깨 · 머리 가운데)을 원점으로 둔 채 합침
//  kind: 'full' 가까이서 보는 모양 / 'far' 멀리서 보는 모양(부품은 같고 면만 덜 촘촘) / 'lite' 가벼운 그래픽(잔장식도 뺌)
function charGeo(style, kind) {
  const S = shared(), key = style + '|' + kind;
  if (S.chars[key]) return S.chars[key];
  const geo = withDetail(kind === 'full' ? DETAIL : DETAIL_LITE, () => {
    const k = new Kit(kind === 'lite', kind !== 'full');
    k.part = P_BODY; bodyParts(k);
    k.part = P_HEAD; headParts(k, style);
    k.part = P_LEG_L; legParts(k);
    k.part = P_LEG_R; legParts(k);
    k.part = P_ARM_L; armParts(k, -1);
    k.part = P_ARM_R; armParts(k, 1);
    return k.build();
  });
  geo.boundingSphere.set(new THREE.Vector3(0, 0.95, 0), 1.35); // 부품을 제자리에 놓았을 때의 크기 (뻗은 팔 · 모자 끝까지 넉넉하게)
  return (S.chars[key] = geo);
}

// 캐릭터마다 재질 하나: 바탕색 × (옷색 · 머리색 · 피부색을 부품마다 섞음) + 가장자리를 살짝 밝게 (배경에서 잘 보이게)
// + 부품마다 자세 행렬(uPart)을 곱해 다리 · 팔 · 고개를 움직임. 
function makeMat(color, look) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const pose = Array.from({ length: PARTS }, () => new THREE.Matrix4());
  const u = mat.userData.u = { uTint: { value: new THREE.Color(color) }, uHair: { value: new THREE.Color(look.hair) }, uSkin: { value: new THREE.Color(look.skin) }, uPart: { value: pose } };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aMix;\nuniform mat4 uPart[' + PARTS + '];\nvarying vec4 vMix;')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nmat4 partM = uPart[int(aMix.w + 0.5)];\nobjectNormal = mat3(partM) * objectNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = (partM * vec4(transformed, 1.0)).xyz;\nvMix = vec4(aMix.xyz, 1.0);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uTint;\nuniform vec3 uHair;\nuniform vec3 uSkin;\nvarying vec4 vMix;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mix(vec3(1.0), uTint, vMix.x) * mix(vec3(1.0), uHair, vMix.y) * mix(vec3(1.0), uSkin, vMix.z);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vMix.w;')
      .replace('#include <opaque_fragment>', 'outgoingLight += diffuseColor.rgb * (0.55 * vMix.w) * pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 2.5);\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => 'tp-avatar-1'; // 모든 캐릭터가 같은 셰이더를 같이 씀 (보통 재질과는 섞이지 않게 이름을 따로)
  return mat;
}

const _pe = new THREE.Euler();
// 축 자리(x, y, z)로 옮기고 x축으로 a만큼 돌리는 행렬
function pivotX(m, x, y, z, a) { return m.makeRotationX(a).setPosition(x, y, z); }

export function makeCharacter(info, color, opt = {}) {
  const look = lookOf(info), lite = !!opt.lite;
  const mat = makeMat(color, look);
  const pose = mat.userData.u.uPart.value;
  const near = charGeo(look.style, lite ? 'lite' : 'full');
  const farGeo = lite ? null : charGeo(look.style, 'far'); // 지금 같이 만들어 둠 (경기 중 처음 멀어질 때 만들면 그 화면이 멈칫함. 머리 모양마다 한 번만 만들고 같이 씀)
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(near, mat); // 걸을 때 통통 튀고 앞으로 숙이는 것은 이 덩어리를 통째로 움직임
  group.add(mesh);
  let phase = 0, walk = 0, t = Math.random() * 10, isFar = false, aim = 0, fly = 0, down = 0;
  const near1 = (v, to, k) => v + (to - v) * k;
  const av = {
    group, mat, mesh, look, lite,
    animate(dt, moved, st = 0, far = false) {
      if (!lite && far !== isFar) { isFar = far; mesh.geometry = far ? farGeo : near; } // 멀면 면이 적은 모양
      t += dt;
      const sp = dt > 0 && moved < 1 ? moved / dt : 0; // 1m 넘게 한 번에 옮겨진 것(부활 · 순간 보정)은 걸음으로 치지 않음
      walk = near1(walk, sp > 0.6 && st < 2 ? 1 : 0, Math.min(1, dt * 10));
      aim = near1(aim, st === 1 ? 1 : 0, Math.min(1, dt * 14)); fly = near1(fly, st === 2 ? 1 : 0, Math.min(1, dt * 22)); down = near1(down, st === 3 ? 1 : 0, Math.min(1, dt * 12));
      if (sp > 0.6) phase += moved * STRIDE; else phase += (Math.round(phase / Math.PI) * Math.PI - phase) * Math.min(1, dt * 8); // 멈추면 다리를 모음
      const s = Math.sin(phase) * SWING * walk, hz = Math.sin(phase) * 0.05 * walk + Math.sin(t * 1.7) * 0.015, wig = Math.sin(t * 22) * 0.1 * aim; // 노릴 때 엉덩이 씰룩
      mesh.position.y = Math.abs(Math.cos(phase)) * BOB * walk + fly * 0.55 + down * 0.16 - aim * 0.1;
      mesh.position.z = down * 0.5;
      mesh.rotation.set(-LEAN * walk - aim * 0.32 - fly * 1.2 - down * 1.45, wig, 0);
      pose[P_BODY].makeScale(1, 1 + Math.sin(t * 2.4) * 0.008 * (1 - walk), 1);
      pose[P_HEAD].makeRotationFromEuler(_pe.set(aim * 0.3 + fly * 0.9 + down * 0.5, 0, hz)).setPosition(0, HEAD_Y, 0);
      pivotX(pose[P_LEG_L], -HIP_X, HIP_Y, 0, s - fly * 0.25); pivotX(pose[P_LEG_R], HIP_X, HIP_Y, 0, -s + fly * 0.2);
      const up = aim * (1.75 + Math.sin(t * 9) * 0.12) + fly * 2.9 + down * 2.6; // 두 팔: 노리면 앞으로, 덮치면 쭉 뻗음
      pivotX(pose[P_ARM_L], -SHOULDER_X, SHOULDER_Y, 0, up - s * 1.1); pivotX(pose[P_ARM_R], SHOULDER_X, SHOULDER_Y, 0, up + s * 1.1);
    },
  };
  av.animate(0, 0);
  return av;
}

// 발밑 그림자: 캐릭터마다 따로 그리지 않고 한 판(InstancedMesh)에 모아 한 번에 그림
//  매 프레임 begin() → 보이는 캐릭터마다 add(x, 발 높이, z) → end()
const _sm = new THREE.Matrix4();
export function makeShadows(max = 16) {
  const S = shared();
  const mesh = new THREE.InstancedMesh(S.shadowGeo, S.shadowMat, max);
  mesh.count = 0; mesh.frustumCulled = false; mesh.renderOrder = -1;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.userData.keep = true;
  let n = 0;
  return {
    mesh,
    begin() { n = 0; },
    add(x, y, z) { if (n < max) mesh.setMatrixAt(n++, _sm.makeTranslation(x, y + 0.02, z)); },
    end() { if (n || mesh.count) { mesh.count = n; mesh.instanceMatrix.needsUpdate = true; } },
  };
}
