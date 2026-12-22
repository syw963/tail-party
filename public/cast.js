// 큰 화면 3D 중계: 누가 곧 꼬리를 뺏는지 미리 알고(4초 늦게 보여 주니까) 그 사람 뒤로 카메라를 보냄. 작은 지도도 여기서 그림.
// 정원 · 캐릭터 · 꼬리 그림은 폰과 같은 파일(world.js · avatar.js)을 씀.
import { THREE, buildWorld, lights, Tails, Bits, label, AREA } from './world.js';
import { makeCharacter } from './avatar.js';
const { P, NODES, clamp, wrap, drag, straight, worth } = globalThis.Rules;

// ---------- 고치기 쉬운 숫자 ----------
const LEAD = 2.8;        // 뺏기 이만큼(초) 전부터 그 사람을 비출 수 있음
const HOLD = 1.5;        // 뺏은 뒤 이만큼은 그대로 보여 줌
const MIN_SHOT = 2.4;    // 한 사람을 적어도 이만큼은 비춤
const IDLE = 7;          // 조용하면 이만큼마다 다른 사람으로
const DIST = 5.4;        // 카메라 거리
const HIGHS = [2.7, 4.4, 7]; // 카메라 높이 (낮은 것부터, 가리면 더 높이)
const TURNS = [0.3, -0.3, 0.8, -0.8, 1.4, -1.4, 2.1, -2.1, 3.1]; // 뒤에서 옆으로 비켜서는 각도
const FOV = 50, FLY = [21, 12]; // 시야각 · 경기 시작 전 정원을 도는 카메라 (거리, 높이)

const lerp = (a, b, k) => a + (b - a) * k, V = new THREE.Vector3();
// 카메라에서 그 자리가 보이는지: 울타리 · 돌담은 높이까지, 나무는 잎이 있는 높이만 가림
function sees(m, ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dz = bz - az, dy = by - ay;
  for (const b of m.boxes) {
    const hx = b.sx / 2 + 0.25, hz = b.sz / 2 + 0.25; let t0 = 0, t1 = 1, ok = true;
    for (const [o, d, c, h] of [[ax, dx, b.x, hx], [az, dz, b.z, hz]]) {
      if (Math.abs(d) < 1e-9) { if (Math.abs(o - c) > h) { ok = false; break; } continue; }
      let u = (c - h - o) / d, v = (c + h - o) / d; if (u > v) { const q = u; u = v; v = q; }
      t0 = Math.max(t0, u); t1 = Math.min(t1, v); if (t0 > t1) { ok = false; break; }
    }
    if (ok && Math.min(ay + dy * t0, ay + dy * t1) < b.h + 0.25) return false;
  }
  const L2 = dx * dx + dz * dz || 1e-9, near = (q, a, b) => { const t = clamp(((q.x - ax) * dx + (q.z - az) * dz) / L2, a, b); return Math.hypot(ax + dx * t - q.x, az + dz * t - q.z); };
  for (const q of m.rounds) {
    if (q.k !== 'tree') { if (ay + dy * 0.7 < q.r * 1.7 && near(q, 0, 1) < q.r + 0.2) return false; continue; }
    const at = (y) => (Math.abs(dy) < 1e-6 ? (ay > y ? 1 : 0) : clamp((y - ay) / dy, 0, 1)), lo = at(1.6), hi = at(5.8); // 잎이 있는 높이를 지나는 구간만 봄 (카메라가 위 · 사람이 아래)
    if (near(q, 0, 1) < 0.6 || (ay > 1.6 && lo > hi && near(q, hi, lo) < 2.5)) return false;
  }
  return true;
}

export function makeCast(cv) {
  const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#d8f0fb'); scene.fog = new THREE.Fog('#d8f0fb', 30, 115);
  const camera = new THREE.PerspectiveCamera(FOV, 1.6, 0.1, 300); lights(scene, true);
  const tails = new Tails(scene, 8, true), bits = new Bits(scene, 160), actors = new Map();
  let world = null, map = null, W = 0, H = 0, quality = 1;

  // ---------- 사람 ----------
  function actor(id, p) {
    const av = makeCharacter({ name: p.name }, p.color), lb = label(p.name, p.color, true); av.mesh.castShadow = true; scene.add(av.group, lb);
    return { id, av, lb, name: p.name, color: p.color, x: null, z: 0, yaw: 0, look: 0, tx: new Array(NODES).fill(0), tz: new Array(NODES).fill(0), n: 3, st: 0, hid: false, tail: [] };
  }
  function drop(id) { const o = actors.get(id); if (!o) return; scene.remove(o.av.group, o.lb); o.av.mat.dispose(); o.lb.material.map.dispose(); o.lb.material.dispose(); actors.delete(id); }

  // ---------- 누구를 비출지 ----------
  const D = { id: null, vs: null, since: 0, hold: 0, seen: new Map(), cut: true };
  function shoot(id, vs, T) { if (D.id !== id) { D.cut = true; D.since = T; D.seen.set(id, T); } D.id = id; D.vs = vs; }
  // soon: 곧 일어날 뺏기 [{ in: 몇 초 뒤, by, id, n }], F: 지금 판 모습
  function direct(T, soon, F, people) {
    const human = (id) => { const p = people.get(id); return p && !p.bot; }, alive = (id) => { const o = actors.get(id); return o && o.st !== 4; };
    const mine = soon.find((s) => s.by === D.id && s.in < LEAD); // 지금 비추는 사람이 곧 뺏음 → 그대로
    if (mine) { D.vs = mine.id; D.hold = T + mine.in + HOLD; return; }
    if (T < D.hold && actors.has(D.id)) { D.vs = null; return; }
    let best = null, bv = 0;
    for (const s of soon) { if (s.in > LEAD || s.in < 0.5 || !alive(s.by)) continue; const v = 2 + s.n * 1.3 + (human(s.by) ? 2.5 : 0) + (human(s.id) ? 1.5 : 0) - Math.abs(s.in - 2) * 0.8; if (v > bv) { bv = v; best = s; } }
    const shot = T - D.since, ok = D.id !== null && alive(D.id) && !actors.get(D.id).hid;
    if (best && (shot > MIN_SHOT || !ok || bv > 9)) { shoot(best.by, best.id, T); D.hold = T + best.in + HOLD; return; }
    if (ok && shot < IDLE) { D.vs = null; return; }
    let pick = null, pv = -99; // 조용할 때: 꼬리가 길거나, 사람이거나, 오래 안 나온 사람
    for (const f of F.f) { const o = actors.get(f[0]); if (!o || o.st === 4 || o.hid) continue; const v = f[8].length * 1.2 + (human(f[0]) ? 2 : 0) + Math.min(4, (T - (D.seen.get(f[0]) || T - 30)) / 8) - (f[0] === D.id ? 3 : 0); if (v > pv) { pv = v; pick = f[0]; } }
    if (pick !== null) shoot(pick, null, T);
  }

  // ---------- 카메라 ----------
  const C = { a: 0, h: HIGHS[0], d: DIST, wa: 0, wh: HIGHS[0], fx: 0, fz: 0, fy: 1.2, at: 0, bad: 0 };
  const spotAt = (fx, fz, a, d, h) => { const e = -0.3; V.set(clamp(fx + Math.sin(a) * d, -map.hx - e, map.hx + e), h, clamp(fz + Math.cos(a) * d, -map.hz - e, map.hz + e)); return V; };
  const inTree = (x, y, z) => map.rounds.some((q) => q.k === 'tree' && Math.hypot(q.x - x, q.z - z) < 3.4 && y > 1.2 && y < 6.6); // 나뭇잎 속이나 바로 앞
  const inBush = (x, y, z, o) => map.bushes.some((b) => { // 덤불이 몸을 가리는지 (그 사람이 들어가 있는 덤불은 빼고)
    if (Math.hypot(b.x - o.x, b.z - o.z) < b.r) return false; const dx = o.x - x, dz = o.z - z, t = clamp(((b.x - x) * dx + (b.z - z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    return Math.hypot(x + dx * t - b.x, z + dz * t - b.z) < b.r + 0.3 && y + (0.6 - y) * t < 1.6;
  });
  function choose(o, v, fx, fz, d) { // 뒤쪽에서 두 사람이 다 보이는 자리를 고름
    let best = null, bs = 1e9; const back = o.look + Math.PI;
    for (let i = 0; i < HIGHS.length; i++) for (const t of TURNS) {
      const a = wrap(back + t), p = spotAt(fx, fz, a, d, HIGHS[i]), near = Math.hypot(p.x - o.x, p.z - o.z);
      let s = Math.abs(t) * 1.1 + i * 1.6 + Math.abs(wrap(a - C.a)) * (D.cut ? 0 : 0.7) + (near < 2.4 ? 4 : 0);
      if (s >= bs) continue; const x = p.x, y = p.y, z = p.z;
      if (inTree(x, y, z)) s += 8; if (!sees(map, x, y, z, o.x, 1.2, o.z)) s += 9; else if (inBush(x, y, z, o)) s += 3; if (v && !sees(map, x, y, z, v.x, 1.0, v.z)) s += 4; else if (v && inBush(x, y, z, v)) s += 1.5;
      if (s < bs) { bs = s; best = [a, HIGHS[i]]; }
    }
    return best;
  }
  function place(dt, T, F) {
    const o = actors.get(D.id);
    if (!F || !o || o.x === null) { const a = T * 0.16; camera.position.set(Math.sin(a) * FLY[0], FLY[1], Math.cos(a) * FLY[0]); camera.lookAt(0, 0.5, 0); D.cut = true; return; } // 시작 전: 정원 한 바퀴
    const vv = D.vs !== null ? actors.get(D.vs) : null, v = vv && vv.st !== 4 && vv.x !== null && Math.hypot(vv.x - o.x, vv.z - o.z) < 12 ? vv : null;
    const gap = v ? Math.hypot(v.x - o.x, v.z - o.z) : 0, k = v ? 0.38 : 0, fx = lerp(o.x, v ? v.x : 0, k), fz = lerp(o.z, v ? v.z : 0, k), d = DIST + gap * 0.42;
    if (D.cut || T > C.at) { C.at = T + 0.2; const b = choose(o, v, fx, fz, d); C.wa = b[0]; C.wh = b[1]; }
    const p0 = camera.position; if (inTree(p0.x, p0.y, p0.z) || !sees(map, p0.x, p0.y, p0.z, o.x, 1.2, o.z)) C.bad += dt; else C.bad = 0;
    if (C.bad > 0.3 && Math.abs(wrap(C.wa - C.a)) + Math.abs(C.wh - C.h) * 0.3 > 0.25) D.cut = true; // 가렸으면 돌아가지 말고 바로 다른 자리로
    if (D.cut) { D.cut = false; C.bad = 0; C.a = C.wa; C.h = C.wh; C.d = d; C.fx = fx; C.fz = fz; }
    const e = 1 - Math.exp(-3.2 * dt), q = 1 - Math.exp(-7 * dt), da = wrap(C.wa - C.a) * e, lim = 1.7 * dt; C.a = wrap(C.a + clamp(da, -lim, lim)); C.h = lerp(C.h, C.wh, e); C.d = lerp(C.d, d, e); C.fx = lerp(C.fx, fx, q); C.fz = lerp(C.fz, fz, q);
    const p = spotAt(C.fx, C.fz, C.a, C.d, C.h); camera.position.copy(p); camera.lookAt(C.fx, 1.15, C.fz);
  }

  return {
    canvas: cv, renderer, camera, get subject() { return D.id; }, get world() { return world; }, get debug() { return { D, C, actors, sees: (o) => sees(map, camera.position.x, camera.position.y, camera.position.z, o.x, 1.2, o.z) }; },
    setMap(m) { if (world) world.dispose(); map = m; world = buildWorld(scene, m, { shadow: true, far: true }); },
    reset() { D.id = D.vs = null; D.hold = D.since = 0; D.seen.clear(); D.cut = true; for (const id of [...actors.keys()]) drop(id); if (world) world.clearHung(); },
    check(people) { for (const [id, o] of actors) { const p = people.get(id); if (!p || p.name !== o.name || p.color !== o.color) drop(id); } }, // (이름 · 색이 바뀌면 다시 만듦)
    puff: (...a) => bits.puff(...a),
    size(w, h) { if (w === W && h === H) return; W = w; H = h; this.fit(); },
    fit() { if (!W || !H) return; renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1) * quality); renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix(); },
    lower() { if (quality <= 0.5) { if (!renderer.shadowMap.enabled) return false; renderer.shadowMap.enabled = false; scene.traverse((o) => { if (o.isLight) o.castShadow = false; if (o.material) o.material.needsUpdate = true; }); return true; } quality = Math.max(0.5, quality - 0.17); this.fit(); return true; }, // 버거우면 선명도 → 그림자 순으로 뺌
    project(x, y, z) { V.set(x, y, z).project(camera); return { x: (V.x + 1) / 2 * W, y: (1 - V.y) / 2 * H, on: V.z < 1 && Math.abs(V.x) < 1.05 && Math.abs(V.y) < 1.05 }; },
    // 판 모습을 부드럽게 이어서 옮김 (지도만 볼 때도 부름)
    move(dt, T, F, people, colorOf, soon) {
      if (!F) return; const seen = new Set(), k = 1 - Math.exp(-28 * dt), show = new Set(soon.map((s) => s.by)); // show: 곧 뺏을 사람은 숨어 있어도 보여 줌
      for (const [id, x, z, yaw, st, bit, , , tail] of F.f) {
        const p = people.get(id); if (!p) continue; seen.add(id); let f = actors.get(id); if (!f) { f = actor(id, p); actors.set(id, f); }
        const px = f.x, pz = f.z;
        if (f.x === null || st === 4 || f.st === 4 || Math.hypot(x - f.x, z - f.z) > 4) { f.x = x; f.z = z; f.yaw = f.look = yaw; straight(f.tx, f.tz, x, z, yaw); } else { f.x += (x - f.x) * k; f.z += (z - f.z) * k; f.yaw = wrap(f.yaw + wrap(yaw - f.yaw) * k); f.look = wrap(f.look + wrap(yaw - f.look) * (1 - Math.exp(-2.4 * dt))); }
        f.st = st; f.bit = bit; f.tail = tail; f.n = 3 + tail.length; f.mv = px === null ? 0 : Math.hypot(f.x - px, f.z - pz); f.hid = (bit & 1) > 0 && tail.length < P.SHOW && !show.has(id); f.cols = tail.map(colorOf);
        drag(f.tx, f.tz, f.n, f.x, f.z, f.yaw);
      }
      for (const id of [...actors.keys()]) if (!seen.has(id)) drop(id);
      direct(T, soon, F, people);
    },
    draw(dt, T, F, kind) {
      if (!world) return; tails.begin();
      for (const f of actors.values()) {
        const out = f.st === 4, vis = !out && !f.hid; f.av.group.visible = f.lb.visible = vis; f.av.group.position.set(f.x, 0, f.z); f.av.group.rotation.y = f.yaw + Math.PI; f.av.animate(dt, f.mv, f.st, false); f.av.mat.emissive.setScalar((f.bit & 2) ? 0.35 + 0.25 * Math.sin(T * 14) : 0);
        if (vis) { const d = Math.hypot(camera.position.x - f.x, camera.position.z - f.z), s = 0.7 + d * 0.046; f.lb.position.set(f.x, 2.15 + d * 0.015, f.z); f.lb.scale.set(s * 2.4, s * 0.5, 1); f.lb.userData.set(worth(kind, f.tail.length) * (F ? F.k : 1), F && F.k > 1); tails.add(f.tx, f.tz, f.n, f.color, f.cols, T, f.st === 2 ? 0.3 : 0); }
        if (!out && f.mv > 0.01) for (const b of world.bushes) if (Math.hypot(b.x - f.x, b.z - f.z) < b.r + 0.3) b.want = 1; // 덤불이 흔들림
      }
      tails.end(); world.setNest(kind === 'nest'); world.update(dt, T, !!F && F.k > 1, -1); bits.update(dt); place(dt, T, F); renderer.render(scene, camera);
    },
    // 위에서 본 지도. big: 크게 볼 때 (이름 · 점수도)
    map(ctx, w, h, big, kind, colorOf) {
      ctx.clearRect(0, 0, w, h); if (!map) return; const m = map, k = Math.min(w * 0.95 / (2 * m.hx), (big ? h - 136 : h * 0.95) / (2 * m.hz)), X = (v) => w / 2 + v * k, Z = (v) => h / 2 + v * k;
      const rr = (x, z, a, b, r) => { ctx.beginPath(); ctx.roundRect(X(x - a / 2), Z(z - b / 2), a * k, b * k, r * k); ctx.fill(); }, dot = (x, z, r) => { ctx.beginPath(); ctx.arc(X(x), Z(z), r, 0, 7); ctx.fill(); };
      ctx.fillStyle = '#8fd065'; rr(0, 0, 2 * m.hx, 2 * m.hz, 1); ctx.fillStyle = '#d9c48e'; dot(0, 0, (m.nest.r + 0.8) * k);
      if (kind === 'nest') { ctx.strokeStyle = '#c47a1c'; ctx.lineWidth = Math.max(2, 0.4 * k); ctx.beginPath(); ctx.arc(X(0), Z(0), m.nest.r * k, 0, 7); ctx.stroke(); }
      for (const b of m.bushes) { ctx.fillStyle = '#5fae4a'; dot(b.x, b.z, b.r * k); }
      for (const b of m.boxes) { ctx.fillStyle = b.k === 'low' ? '#efe4c8' : '#2f6e35'; rr(b.x, b.z, b.sx, b.sz, 0.25); }
      for (const q of m.rounds) { ctx.fillStyle = q.k === 'tree' ? AREA[q.area].leaf[0] : '#9aa4a8'; dot(q.x, q.z, (q.k === 'tree' ? 1.1 : q.r) * k); }
      const R = big ? Math.max(9, 0.62 * k) : 5; ctx.textAlign = 'center';
      for (const f of actors.values()) {
        if (f.st === 4 || f.hid || f.x === null) continue;
        for (let j = f.n - 1; j >= 1; j--) { ctx.fillStyle = j < 3 ? f.color : f.cols[j - 3] || f.color; dot(f.tx[j], f.tz[j], R * (j < 3 ? 0.4 : 0.58)); }
        ctx.fillStyle = '#14151c'; dot(f.x, f.z, R * 1.28); ctx.fillStyle = f.color; dot(f.x, f.z, R);
        if (f.id === D.id && !big) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(f.x), Z(f.z), R * 1.7, 0, 7); ctx.stroke(); }
        if (big) { ctx.font = `800 ${Math.round(clamp(k * 0.85, 12, 22))}px system-ui, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(20,21,28,.8)'; ctx.strokeText(f.name, X(f.x), Z(f.z) - R * 1.9); ctx.fillStyle = '#fff'; ctx.fillText(f.name, X(f.x), Z(f.z) - R * 1.9); }
      }
    },
  };
}
