// 정원 그림: 맵 · 꼬리 · 이름표 · 조각. 폰(play.js)과 큰 화면(host.html)이 같이 써요. 맵 모양(숫자)은 rules.js의 makeMap.
// 그리기 부담을 줄이려고 같은 재질은 한 덩어리로 묶고(InstancedMesh · merge), 폰에서는 그림자를 땅 그림에 미리 칠해 둠.
import * as THREE from './vendor/three.module.min.js';
const { P, NODES } = globalThis.Rules;
const M4 = new THREE.Matrix4(), V3 = new THREE.Vector3(), Q = new THREE.Quaternion(), S3 = new THREE.Vector3(), C3 = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, 1);
export const lam = (color, o) => new THREE.MeshLambertMaterial(Object.assign({ color }, o));
const SPH = new THREE.SphereGeometry(1, 14, 10), ICO = new THREE.IcosahedronGeometry(1, 1), BOX = new THREE.BoxGeometry(1, 1, 1);
const SHARED = new Set([SPH, ICO, BOX]);
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; // 늘 같은 모양이 나오게
const pick = (a) => a[Math.floor(rnd() * a.length)];

export const AREA = [ // 네 귀퉁이 나무 색 → 어디쯤인지 알 수 있음
  { name: '분홍', leaf: ['#ff9fc6', '#ffb7d5', '#f785b4'] }, { name: '노랑', leaf: ['#ffd04a', '#ffdf78', '#f5b92e'] },
  { name: '하늘', leaf: ['#6fc6e8', '#8dd8f2', '#55b0d8'] }, { name: '주황', leaf: ['#ff8f45', '#ffa864', '#f07628'] },
];
const GREEN = ['#4f9d43', '#5cae4b', '#478f3e', '#69b952'];

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function texture(c, rep) { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; if (rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; } t.anisotropy = 4; return t; }
export function instanced(geo, mat, list, shadow) { // list: [x, y, z, sx, sy, sz, ry, 색?]
  const m = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length)); m.count = list.length;
  list.forEach((a, i) => { Q.setFromAxisAngle(UP, a[6] || 0); m.setMatrixAt(i, M4.compose(V3.set(a[0], a[1], a[2]), Q, S3.set(a[3], a[4], a[5]))); if (a[7]) m.setColorAt(i, C3.set(a[7])); });
  m.castShadow = !!shadow; m.receiveShadow = !!shadow; m.frustumCulled = false; return m;
}
// 상자 여러 개를 한 덩어리로. 무늬는 1.6m마다 한 번
function boxes(list, tile) {
  const pos = [], nor = [], uv = [], idx = [];
  for (const b of list) {
    const g = new THREE.BoxGeometry(b.sx, b.h, b.sz), p = g.attributes.position, n = g.attributes.normal, o = pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) + b.x, y = p.getY(i) + b.h / 2 + (b.y0 || 0), z = p.getZ(i) + b.z, ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
      pos.push(x, y, z); nor.push(n.getX(i), n.getY(i), n.getZ(i)); uv.push((ax > 0.5 ? z : x) / tile, (ay > 0.5 ? z : y) / tile);
    }
    for (const i of g.index.array) idx.push(i + o); g.dispose();
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g;
}

// ---------- 무늬 ----------
let TX = null;
function textures() {
  if (TX) return TX; seed = 5;
  const wrapDraw = (x, S, px, py, r, fn) => { for (const a of [0, -S, S]) for (const b of [0, -S, S]) if (px + a > -r && px + a < S + r && py + b > -r && py + b < S + r) fn(px + a, py + b); };
  const [g, gx] = canvas(512, 512); gx.fillStyle = '#7fc455'; gx.fillRect(0, 0, 512, 512); // 잔디: 4m에 한 번
  for (let i = 0; i < 90; i++) { const r = 20 + rnd() * 50, a = rnd() < 0.5 ? '150,220,100' : '80,160,60', px = rnd() * 512, py = rnd() * 512; wrapDraw(gx, 512, px, py, r, (u, v) => { const q = gx.createRadialGradient(u, v, 0, u, v, r); q.addColorStop(0, `rgba(${a},.22)`); q.addColorStop(1, `rgba(${a},0)`); gx.fillStyle = q; gx.fillRect(u - r, v - r, r * 2, r * 2); }); }
  gx.lineCap = 'round'; for (let i = 0; i < 2600; i++) { gx.strokeStyle = pick(['rgba(60,140,45,.42)', 'rgba(175,232,115,.42)', 'rgba(95,175,65,.5)']); gx.lineWidth = 1.5 + rnd() * 1.2; const px = rnd() * 512, py = rnd() * 512, l = 5 + rnd() * 9, d = (rnd() - 0.5) * 7; wrapDraw(gx, 512, px, py, 16, (u, v) => { gx.beginPath(); gx.moveTo(u, v); gx.lineTo(u + d, v - l); gx.stroke(); }); }
  const [l, lx] = canvas(256, 256); lx.fillStyle = '#3f8f3d'; lx.fillRect(0, 0, 256, 256); // 울타리 잎
  for (let i = 0; i < 620; i++) { lx.fillStyle = pick(['#357f36', '#4da548', '#5cb653', '#2f7332', '#6ec45f', '#439a42']); const px = rnd() * 256, py = rnd() * 256, r = 5 + rnd() * 7, a = rnd() * 6; wrapDraw(lx, 256, px, py, 14, (u, v) => { lx.beginPath(); lx.ellipse(u, v, r, r * 0.55, a, 0, 7); lx.fill(); }); }
  const [w, wx] = canvas(256, 256); wx.fillStyle = '#cbbfa6'; wx.fillRect(0, 0, 256, 256); // 낮은 돌담
  for (let j = 0; j < 4; j++) for (let i = -1; i < 4; i++) { const px = i * 85 + (j % 2) * 42 + 3, py = j * 64 + 3; wx.fillStyle = pick(['#d9cfb9', '#cfc4ad', '#e2d9c6', '#c5b99f']); wx.beginPath(); wx.roundRect(px, py, 79, 58, 14); wx.fill(); if (i === -1) { wx.beginPath(); wx.roundRect(px + 255, py, 79, 58, 14); wx.fill(); } }
  return (TX = { grass: texture(g, 1), leaf: texture(l, 1), stone: texture(w, 1) });
}
// 맵 전체를 위에서 본 덧그림: 그림자 · 흙길 (땅 셰이더가 잔디 위에 섞음)
function shadeMap(map, X, Z, baked) {
  const W = 400, k = W / (2 * X), /* 일부러 작게 그림: 늘어나면서 가장자리가 부드러워짐 */ Hh = Math.round(2 * Z * k), [c, x] = canvas(W, Hh), px = (v) => (v + X) * k, pz = (v) => (v + Z) * k;
  const soft = (u, v, r, col, a) => { const g = x.createRadialGradient(px(u), pz(v), 0, px(u), pz(v), r * k); g.addColorStop(0, `rgba(${col},${a})`); g.addColorStop(0.6, `rgba(${col},${a * 0.75})`); g.addColorStop(1, `rgba(${col},0)`); x.fillStyle = g; x.fillRect(px(u - r), pz(v - r), 2 * r * k, 2 * r * k); };
  soft(0, 0, map.nest.r + 3.4, '196,154,92', 0.95);                                                             // 둥지 둘레 흙바닥
  x.lineCap = 'round'; x.strokeStyle = 'rgba(200,164,104,.42)'; x.lineWidth = 1.7 * k;     // 가장자리를 도는 길 + 둥지로 가는 길 넷
  const E = [map.hx - 1.6 * map.s, map.hz - 1.5 * map.s]; x.beginPath(); x.roundRect(px(-E[0]), pz(-E[1]), 2 * E[0] * k, 2 * E[1] * k, 3 * k); x.stroke();
  x.beginPath(); for (const [a, b] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) { x.moveTo(px(a * 3), pz(b * 2.4)); x.quadraticCurveTo(px(a * 4.4 * map.s), pz(b * 8 * map.s), px(a * 4.6 * map.s), pz(b * E[1])); } x.moveTo(px(-E[0]), pz(2.2)); x.lineTo(px(E[0]), pz(2.2)); x.stroke();
  if (baked) { // 해는 왼쪽 앞에서 비침 → 그림자는 오른쪽 뒤로
    x.fillStyle = 'rgba(18,52,24,.42)'; const sx = 0.42, sz = 0.3;
    for (const b of map.boxes) { const w = b.sx / 2, d = b.sz / 2, h = b.h; x.beginPath(); for (const [u, v, q] of [[-w, d, 0], [-w, -d, 0], [w, -d, 0], [w, -d, 1], [w, d, 1], [-w, d, 1]]) x.lineTo(px(b.x + u + q * h * sx), pz(b.z + v + q * h * sz)); x.closePath(); x.fill(); }
    for (const q of map.rounds) { const r = q.k === 'tree' ? 2.1 : q.r * 1.15, o = q.k === 'tree' ? 1.5 : 0.4; x.beginPath(); x.ellipse(px(q.x + o), pz(q.z + o * 0.7), r * k, r * k * 0.9, 0, 0, 7); x.fill(); }
    for (const b of map.bushes) { x.beginPath(); x.ellipse(px(b.x + 0.35), pz(b.z + 0.25), b.r * 1.12 * k, b.r * 1.08 * k, 0, 0, 7); x.fill(); }
  }
  const t = texture(c); t.flipY = false; return t;
}

// ---------- 맵 ----------
// o: { shadow: 진짜 그림자(큰 화면), far: 먼 숲 · 하늘(폰) }
export function buildWorld(scene, map, o = {}) {
  const T = textures(); seed = 11;
  const g = new THREE.Group(); scene.add(g); const { hx, hz } = map, add = (...m) => { for (const q of m) g.add(q); return m[0]; };
  // 땅
  const X = hx + 9, Z = hz + 9, gm = lam('#ffffff', { map: T.grass }), shade = shadeMap(map, X, Z, !o.shadow);
  gm.onBeforeCompile = (s) => {
    s.uniforms.uShade = { value: shade }; s.uniforms.uHalf = { value: new THREE.Vector2(X, Z) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform vec2 uHalf;\nvarying vec2 vSh;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSh = (position.xz + uHalf) / (2.0 * uHalf);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uShade;\nvarying vec2 vSh;').replace('#include <map_fragment>', '#include <map_fragment>\nif (vSh.x > 0.0 && vSh.x < 1.0 && vSh.y > 0.0 && vSh.y < 1.0) { vec4 sh = texture2D(uShade, vSh); diffuseColor.rgb = mix(diffuseColor.rgb, sh.rgb, sh.a); }');
  };
  const gg = new THREE.PlaneGeometry(260, 260).rotateX(-Math.PI / 2), gu = gg.attributes.uv; for (let i = 0; i < gu.count; i++) gu.setXY(i, gu.getX(i) * 65, gu.getY(i) * 65);
  const ground = add(new THREE.Mesh(gg, gm)); ground.receiveShadow = !!o.shadow; ground.renderOrder = 1;
  // 울타리(높음) · 돌담(낮음)
  const hedge = map.boxes.filter((b) => b.k === 'hedge'), low = map.boxes.filter((b) => b.k === 'low');
  const hm = add(new THREE.Mesh(boxes(hedge.map((b) => ({ ...b, h: b.h - 0.08 })), 1.7), lam('#ffffff', { map: T.leaf }))), lm = add(new THREE.Mesh(boxes(low, 1.5), lam('#ffffff', { map: T.stone })));
  hm.castShadow = hm.receiveShadow = lm.castShadow = lm.receiveShadow = !!o.shadow;
  const clump = [], buds = [], caps = [];
  for (const b of hedge) {
    const long = b.sx > b.sz, L = Math.max(b.sx, b.sz), W = Math.min(b.sx, b.sz), n = Math.round(L / 0.62);
    for (let i = 0; i <= n; i++) for (const q of [-1, 1]) { const u = (i / n - 0.5) * (L - 0.3), v = q * (W / 2 - 0.2) + (rnd() - 0.5) * 0.1, r = 0.34 + rnd() * 0.12; clump.push([b.x + (long ? u : v), b.h - 0.12 + rnd() * 0.08, b.z + (long ? v : u), r, r * 0.8, r, rnd() * 6, pick(['#4da548', '#5cb653', '#459a42', '#6ec45f'])]); }
    for (let i = 0; i < L * 1.6; i++) { const u = (rnd() - 0.5) * L * 0.94, q = rnd() < 0.5 ? -1 : 1, v = q * (W / 2 + 0.02), y = 0.4 + rnd() * (b.h - 0.7); buds.push([b.x + (long ? u : v), y, b.z + (long ? v : u), 0.075, 0.075, 0.075, 0, pick(['#ffffff', '#ffd84d', '#ff9ec4'])]); }
  }
  for (const b of low) caps.push([b.x, b.h, b.z, b.sx + 0.14, 0.13, b.sz + 0.14, 0, '#efe7d6']);
  // 둘레 나무 담장
  const posts = [], X1 = hx + 0.12, Z1 = hz + 0.12;
  const side = (x0, z0, x1, z1) => { const L = Math.hypot(x1 - x0, z1 - z0), n = Math.round(L / 0.42), ry = Math.atan2(x1 - x0, z1 - z0); for (let i = 0; i <= n; i++) posts.push([x0 + (x1 - x0) * i / n, 0.72 + (i % 2) * 0.05, z0 + (z1 - z0) * i / n, 0.08, 1.5 + (i % 2) * 0.1, 0.33, ry, pick(['#f3e3c4', '#ecd9b5', '#f8ebd2'])]); for (const y of [0.45, 1.1]) posts.push([(x0 + x1) / 2, y, (z0 + z1) / 2, 0.16, 0.12, L, ry, '#d9bf92']); };
  side(-X1, -Z1, X1, -Z1); side(-X1, Z1, X1, Z1); side(-X1, -Z1, -X1, Z1); side(X1, -Z1, X1, Z1);
  add(instanced(BOX, lam('#ffffff'), posts, o.shadow), instanced(BOX, lam('#ffffff'), caps, o.shadow));
  // 나무: 귀퉁이마다 색이 다름 + 담장 밖 숲
  const trunks = [], leaves = [];
  const tree = (x, z, s, cols, r) => { trunks.push([x, 1.35 * s, z, (r || 0.32) * s * 0.9, 2.7 * s, (r || 0.32) * s * 0.9, rnd() * 6, '#8a5d37']); for (const [a, y, b, q] of [[0, 3.4, 0, 1.55], [0.85, 2.95, 0.3, 1.05], [-0.8, 3.05, -0.35, 1.1], [0.1, 4.25, -0.2, 1.05], [-0.2, 2.9, 0.85, 0.95]]) leaves.push([x + a * s, y * s, z + b * s, q * s, q * s * 0.86, q * s, rnd() * 6, pick(cols)]); };
  for (const q of map.rounds) if (q.k === 'tree') tree(q.x, q.z, 1, AREA[q.area].leaf, q.r);
  const n1 = 13, n2 = 10;
  for (let i = 0; i < n1; i++) { const x = -hx - 3 + (2 * hx + 6) * i / (n1 - 1); tree(x + rnd(), -hz - 4 - rnd() * 4, 1.2 + rnd() * 0.6, GREEN); tree(x + rnd(), hz + 4 + rnd() * 4, 1.2 + rnd() * 0.6, GREEN); }
  for (let i = 0; i < n2; i++) for (const s of [-1, 1]) tree(s * (hx + 4 + rnd() * 4), -hz + 2 * hz * i / (n2 - 1), 1.2 + rnd() * 0.6, GREEN);
  add(instanced(new THREE.CylinderGeometry(0.75, 1, 1, 7), lam('#ffffff'), trunks, o.shadow));
  const flat = lam('#ffffff', { flatShading: true }); add(instanced(ICO, flat, leaves.concat(clump), o.shadow));
  // 바위 + 이끼
  const rocks = [], moss = []; for (const r of map.rounds) if (r.k === 'rock') { rocks.push([r.x, r.r * 0.55, r.z, r.r * 1.06, r.r * 1.05, r.r * 1.04, rnd() * 6, '#a3acb0'], [r.x + r.r * 0.8, 0.2, r.z + r.r * 0.8, 0.5, 0.42, 0.46, rnd() * 6, '#929ba1']); moss.push([r.x - 0.1, r.r * 1.36, r.z - 0.1, r.r * 0.62, r.r * 0.3, r.r * 0.58, rnd() * 6, '#7fbf5a']); }
  add(instanced(new THREE.DodecahedronGeometry(1, 0), flat, rocks, o.shadow), instanced(ICO, flat, moss));
  // 꽃 · 풀포기
  const tufts = [], FC = ['#ffffff', '#ffd84d', '#ff9ec4', '#c9a2ff'], tmp = [0, 0, 0];
  for (let i = 0; i < 520; i++) { const x = (rnd() * 2 - 1) * hx, z = (rnd() * 2 - 1) * hz; if (Math.hypot(x, z) < 6 || globalThis.Rules.solid(map, x, z, 0.12, false, tmp)[2]) continue; if (i % 3 === 0) buds.push([x, 0.2, z, 0.07, 0.055, 0.07, 0, FC[i % 4]]); tufts.push([x, 0.13, z, 0.05, 0.3 + rnd() * 0.12, 0.05, rnd() * 3, pick(['#6db54c', '#7cc458', '#5da844'])]); }
  add(instanced(new THREE.OctahedronGeometry(1, 0), lam('#ffffff'), buds), instanced(new THREE.ConeGeometry(1, 1, 4), lam('#ffffff'), tufts));
  // 덤불: 하나씩 따로 (내가 들어가면 비쳐 보이고, 누가 움직이면 흔들림)
  const bushMat = lam('#ffffff', { flatShading: true }), thin = lam('#ffffff', { flatShading: true, transparent: true, opacity: 0.22, depthWrite: false }), bushes = [];
  for (const b of map.bushes) {
    const L = []; for (let i = 0; i < 17; i++) { const a = i * 2.4, q = b.r * 0.84 * Math.sqrt((i + 0.4) / 17), h = 1.25 - 0.55 * (q / b.r) ** 2; L.push([Math.sin(a) * q, h * 0.62 + rnd() * 0.12, Math.cos(a) * q, 0.72 + rnd() * 0.16, h * 0.78, 0.72 + rnd() * 0.16, rnd() * 6, pick(['#3f9440', '#4aa348', '#388739', '#55ad4e'])]); }
    for (let i = 0; i < 9; i++) { const a = rnd() * 6.28; L.push([Math.sin(a) * b.r * 0.93, 0.7 + rnd() * 0.6, Math.cos(a) * b.r * 0.93, 0.1, 0.1, 0.1, 0, b.area >= 0 ? AREA[b.area].leaf[0] : '#ffffff']); }
    const m = instanced(ICO, bushMat, L, o.shadow); m.position.set(b.x, 0, b.z); add(m); bushes.push({ m, x: b.x, z: b.z, r: b.r, shake: 0, want: 0 });
  }
  // 둥지: 나뭇가지 고리 + 짚 바닥 + 꼬리를 거는 장대 + 멀리서도 보이는 빛기둥
  const NG = new THREE.Group(), addN = (q) => { NG.add(q); return q; }; g.add(NG); // (꼬리 사냥에서는 통째로 숨김)
  const R = map.nest.r, straw = addN(new THREE.Mesh(new THREE.CircleGeometry(R, 32).rotateX(-Math.PI / 2), lam('#e8c67e'))); straw.position.y = 0.03; straw.receiveShadow = !!o.shadow; straw.renderOrder = 2;
  for (let i = 0; i < 5; i++) { const t = addN(new THREE.Mesh(new THREE.TorusGeometry(R * (0.98 + rnd() * 0.06), 0.09 + rnd() * 0.04, 5, 34), lam(['#8f6236', '#a87642', '#7a5230'][i % 3]))); t.rotation.set(-Math.PI / 2 + (rnd() - 0.5) * 0.07, (rnd() - 0.5) * 0.07, rnd() * 6); t.position.y = 0.08 + i * 0.045; t.castShadow = !!o.shadow; }
  const pole = addN(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 5.2, 8), lam('#8a5d37'))); pole.position.y = 2.6; pole.castShadow = !!o.shadow;
  const ring = addN(new THREE.Mesh(new THREE.RingGeometry(1.06, 1.3, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffd23a', transparent: true, opacity: 0.4, depthWrite: false }))); ring.scale.setScalar(R); ring.position.y = 0.05; ring.renderOrder = 3;
  const hung = instanced(SPH, lam('#ffffff'), Array.from({ length: 72 }, () => [0, 0, 0, 1, 1, 1, 0, '#ffffff'])); hung.count = 0; hung.castShadow = !!o.shadow; addN(hung); let hungN = 0;
  let beam = null;
  if (o.far) {
    const [c, x] = canvas(8, 128), gr = x.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(255,255,255,1)'); x.fillStyle = gr; x.fillRect(0, 0, 8, 128);
    beam = addN(new THREE.Mesh(new THREE.CylinderGeometry(R * 0.5, R * 0.8, 15, 20, 1, true), new THREE.MeshBasicMaterial({ color: '#ffe88a', map: texture(c), transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: false }))); beam.position.y = 7.5; beam.renderOrder = 6;
    add(sky());
    const hills = []; for (let i = 0; i < 16; i++) { const a = i / 16 * 6.283 + rnd() * 0.2, d = 74 + rnd() * 14; hills.push([Math.sin(a) * d, -3, Math.cos(a) * d, 20 + rnd() * 10, 11 + rnd() * 9, 20 + rnd() * 8, rnd() * 6, pick(['#7dbb7c', '#8fc790', '#74b27a'])]); } add(instanced(ICO, flat, hills));
  }
  return {
    g, map, bushes,
    hang(color) { const i = hungN % 72, a = i * 0.9, r = 0.4; hung.setMatrixAt(i, M4.compose(V3.set(Math.sin(a) * r, 0.7 + (i / 72) * 4.3, Math.cos(a) * r), Q.identity(), S3.set(0.27, 0.27, 0.27))); hung.setColorAt(i, C3.set(color)); hungN++; hung.count = Math.min(72, hungN); hung.instanceMatrix.needsUpdate = true; hung.instanceColor.needsUpdate = true; },
    setNest(on) { NG.visible = on; }, // 둥지전에서만 둥지가 보임
    clearHung() { hungN = 0; hung.count = 0; },
    // inside: 내가 들어가 있는 덤불 번호 (-1이면 없음), near: 둥지까지 거리(가까우면 빛기둥을 흐리게)
    update(dt, T, x2, inside, near) {
      for (let i = 0; i < bushes.length; i++) { const b = bushes[i]; b.shake += (b.want - b.shake) * (1 - Math.exp(-10 * dt)); b.want = 0; b.m.rotation.set(Math.sin(T * 23 + b.z) * 0.05 * b.shake, 0, Math.sin(T * 19 + b.x) * 0.05 * b.shake); const m = i === inside ? thin : bushMat; if (b.m.material !== m) b.m.material = m; }
      ring.material.opacity = x2 ? 0.65 + 0.35 * Math.sin(T * 9) : 0.32 + 0.12 * Math.sin(T * 2.4); ring.material.color.set(x2 ? '#ff5a3a' : '#ffd23a');
      if (beam) { beam.material.color.set(x2 ? '#ff9a6a' : '#ffe88a'); beam.material.opacity = (x2 ? 0.45 + 0.15 * Math.sin(T * 9) : 0.34) * (near === undefined ? 1 : Math.min(1, Math.max(0, (near - 3) / 7))); }
    },
    dispose() { scene.remove(g); g.traverse((q) => { if (q.geometry && !SHARED.has(q.geometry)) q.geometry.dispose(); if (q.isInstancedMesh) q.dispose(); }); shade.dispose(); },
  };
}
function sky() { // 하늘: 위로 갈수록 파랗고 뭉게구름
  const [c, x] = canvas(1024, 512), g = x.createLinearGradient(0, 0, 0, 512); g.addColorStop(0, '#3f9fe8'); g.addColorStop(0.36, '#86cbf5'); g.addColorStop(0.5, '#d8f0fb'); g.addColorStop(1, '#d8f0fb'); x.fillStyle = g; x.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < 15; i++) { const u = rnd() * 1024, v = 105 + rnd() * 105, s = 0.6 + rnd() * 0.9; for (let k = 0; k < 9; k++) { const r = (12 + rnd() * 18) * s, du = (k - 4) * 14 * s, dv = (rnd() - 0.6) * 14 * s; for (const w of [0, -1024, 1024]) { const q = x.createRadialGradient(u + du + w, v + dv, 0, u + du + w, v + dv, r); q.addColorStop(0, 'rgba(255,255,255,.75)'); q.addColorStop(0.7, 'rgba(255,255,255,.4)'); q.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = q; x.fillRect(u + du + w - r, v + dv - r, r * 2, r * 2); } } }
  const m = new THREE.Mesh(new THREE.SphereGeometry(130, 24, 14), new THREE.MeshBasicMaterial({ map: texture(c), side: THREE.BackSide, fog: false, depthWrite: false })); m.renderOrder = -5; return m;
}
export function lights(scene, shadow) {
  scene.add(new THREE.HemisphereLight('#ffffff', '#86ad68', 1.75)); const sun = new THREE.DirectionalLight('#fff0cf', 1.9); sun.position.set(-20, 34, -14); scene.add(sun);
  if (shadow) { sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 28, bottom: -28, near: 1, far: 100 }); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.05; }
  return sun;
}

// ---------- 꼬리: 모두의 꼬리를 한 번에 그림. 뺏은 꼬리는 원래 주인 색, 맨 끝은 하얀 털 ----------
export class Tails {
  constructor(scene, people, shadow) { this.max = people * (P.CAP + 4); const m = this.m = new THREE.InstancedMesh(SPH, lam('#ffffff', { emissive: '#ffffff', emissiveIntensity: 0.1 }), this.max); m.setColorAt(0, C3.set('#fff')); m.frustumCulled = false; m.castShadow = !!shadow; scene.add(m); this.n = 0; }
  begin() { this.n = 0; }
  put(x, y, z, dx, dz, s, l, color) { if (this.n >= this.max) return; Q.setFromUnitVectors(FWD, V3.set(dx || 0.001, 0, dz).normalize()); this.m.setMatrixAt(this.n, M4.compose(V3.set(x, y, z), Q, S3.set(s, s, s * l))); this.m.setColorAt(this.n++, C3.set(color)); }
  // tx · tz: 꼬리 마디 자리, n: 마디 수, own: 내 색, cols: 뺏은 꼬리 색들, lift: 덮치는 중이면 조금 높이
  add(tx, tz, n, own, cols, T, lift) {
    for (let j = 1; j < n; j++) {
      const dx = tx[j] - tx[j - 1], dz = tz[j] - tz[j - 1], y = (j === 1 ? 0.78 : j === 2 ? 0.74 : 0.62 - Math.min(5, j - 3) * 0.035) + Math.sin(T * 7 - j * 0.8) * 0.06 + (lift || 0), c = j < 3 ? own : cols[j - 3] || own;
      this.put(tx[j] - dx * 0.3, y, tz[j] - dz * 0.3, dx, dz, j === 1 ? 0.17 : j === 2 ? 0.24 : 0.27, 1.35, c);
      if (j === n - 1) { const d = Math.hypot(dx, dz) || 1; this.put(tx[j] + dx / d * 0.16, y + 0.02, tz[j] + dz / d * 0.16, dx, dz, 0.2, 1.1, '#fffaf0'); }
    }
  }
  end() { this.m.count = this.n; this.m.instanceMatrix.needsUpdate = true; this.m.instanceColor.needsUpdate = true; }
}

// ---------- 터지는 조각 ----------
export class Bits {
  constructor(scene, max = 120) { this.max = max; const m = this.m = new THREE.InstancedMesh(ICO, lam('#ffffff'), max); m.setColorAt(0, C3.set('#fff')); m.frustumCulled = false; m.count = 0; scene.add(m); this.L = []; }
  puff(x, z, color, n, v, y = 0.9) { for (let i = 0; i < n; i++) { if (this.L.length >= this.max) this.L.shift(); const a = Math.random() * 6.28, s = v * (0.4 + Math.random() * 0.6); this.L.push({ x, y, z, vx: Math.sin(a) * s, vz: Math.cos(a) * s, vy: 2 + Math.random() * 4.5, t: 0, r: 0.07 + Math.random() * 0.1, c: Math.random() < 0.25 ? '#ffffff' : color }); } }
  update(dt) {
    const L = this.L; for (let i = L.length - 1; i >= 0; i--) { const b = L[i]; b.t += dt; if (b.t > 0.75) { L.splice(i, 1); continue; } b.vy -= 16 * dt; b.x += b.vx * dt; b.z += b.vz * dt; b.y = Math.max(0.06, b.y + b.vy * dt); }
    L.forEach((b, i) => { this.m.setMatrixAt(i, M4.compose(V3.set(b.x, b.y, b.z), Q.identity(), S3.setScalar(b.r * (1 - b.t / 0.75)))); this.m.setColorAt(i, C3.set(b.c)); }); if (!L.length && !this.m.count) return; this.m.count = L.length; this.m.instanceMatrix.needsUpdate = true; this.m.instanceColor.needsUpdate = true;
  }
}

// ---------- 이름표 + 지금 걸면 받을 점수 ----------
export function label(name, color, through) {
  const [c, x] = canvas(384, 80), tex = texture(c), s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: !through, depthWrite: false, transparent: true, fog: false })); s.renderOrder = 10;
  let shown = null; const F = 'system-ui, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';
  s.userData.set = (pts, x2) => {
    const k = pts + (x2 ? 'x' : ''); if (k === shown) return; shown = k;
    x.clearRect(0, 0, 384, 80); x.textBaseline = 'middle'; x.textAlign = 'center';
    const f1 = '800 38px ' + F, f2 = '900 42px ' + F; x.font = f1; const nw = Math.min(210, x.measureText(name).width) + 36; x.font = f2; const t = '+' + pts, pw = pts ? x.measureText(t).width + 30 : 0;
    let x0 = 192 - (nw + (pw ? pw + 6 : 0)) / 2;
    x.fillStyle = 'rgba(18,28,20,.74)'; x.beginPath(); x.roundRect(x0, 12, nw, 56, 28); x.fill(); x.lineWidth = 5; x.strokeStyle = color; x.stroke();
    x.font = f1; x.fillStyle = '#fff'; x.fillText(name, x0 + nw / 2, 42, 210); x0 += nw + 6;
    if (pw) { x.fillStyle = x2 ? '#ff4b3a' : '#ffd23a'; x.beginPath(); x.roundRect(x0, 9, pw, 62, 20); x.fill(); x.font = f2; x.fillStyle = x2 ? '#fff' : '#3a2a00'; x.fillText(t, x0 + pw / 2, 42); }
    tex.needsUpdate = true;
  };
  s.userData.set(0, false); return s;
}
export { THREE, NODES };
