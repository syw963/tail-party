// 폰 화면: 1인칭으로 뛰고, 노리고, 덮침. 내 움직임은 여기서 바로 계산하고(rules.js의 숫자 · 벽) 자리를 서버에 알려 줌.
// 꼬리를 잡았는지는 서버가 정해서 알려 줌('steal'). 다른 사람은 조금 전(0.06~0.2초) 자리를 부드럽게 이어서 그림.
import { THREE, buildWorld, lights, Tails, Bits, label } from './world.js';
import { makeCharacter, makeShadows } from './avatar.js';
import { sfx } from './sfx.js';
const R = globalThis.Rules, { P, NODES, clamp, wrap, solid, clear, drag, straight, pay } = R;

// ---------- 조작감 숫자 ----------
const LOOK = 0.0054, MOUSE = 0.0022, PITCH = 1.1; // 둘러보기: 폰(rad/px) · 마우스 · 위아래 한계
const STICK = 52;                                 // 스틱 최대 반경 (px)
const FOV = 64, FOV_AIM = 54, FOV_FLY = 80;       // 시야각: 보통 · 노릴 때 · 덮칠 때
const SLIDE = 0.12;                               // 덮치기가 끝나고 넘어지기 전 짬 (그사이 잡았다는 소식이 오면 안 넘어짐)
const MAX_PIXELS = 1.4e6, MIRROR = [196, 58];     // 한 번에 그리는 점 개수 상한 · 백미러 크기(px, play.html의 #mirror와 같게)

const $ = (id) => document.getElementById(id);
const store = { get(k) { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* 무시 */ } } };
let key = store.get('tail_key');
if (!key) { const cs = 'abcdefghijklmnopqrstuvwxyz0123456789'; key = ''; for (let i = 0; i < 24; i++) key += cs[Math.floor(Math.random() * cs.length)]; store.set('tail_key', key); }
const HUB = window.HUB || null, PC = !('ontouchstart' in window) && !!(window.matchMedia && matchMedia('(pointer: fine)').matches);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const lerp = (a, b, k) => a + (b - a) * k;

// ---------- 서버 ----------
let ws = null, retry = 0, my = null, state = null, F = null, autoJoin = !!(HUB && HUB.name);
const people = new Map(), colors = new Map(), colorOf = (id) => colors.get(id) || '#999999', nameOf = (id) => (people.get(id) || {}).name || '?';
const tag = (id) => `<b style="color:${colorOf(id)}">${esc(nameOf(id))}</b>`;
$('name').value = (HUB && HUB.name) || store.get('tail_name');
function send(m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }
function connect() {
  try { ws = new WebSocket('ws://' + location.host + '/ws'); } catch { return; }
  ws.onopen = () => { retry = 0; $('net').classList.remove('on'); if (HUB && HUB.token) send({ t: 'auth', hub: HUB.token }); send({ t: 'hello', key }); };
  ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch { return; } onMsg(m); };
  ws.onclose = () => { $('net').classList.add('on'); clock.reset(); retry = Math.min(retry + 1, 6); setTimeout(connect, 400 * retry); };
  ws.onerror = () => { try { ws.close(); } catch { /* 무시 */ } };
}
const ERR = { full: '자리가 다 찼어요 (최대 8명)', bad_name: '닉네임을 적어 주세요', acct_in_use: '이 계정은 다른 폰에서 이미 참가 중이에요' };
function onMsg(m) {
  if (m.t === 'f') return onFrame(m);
  if (m.t === 'ev') { for (const e of m.e) onEvent(e); return; }
  if (m.t === 'spawn') return onSpawn(m);
  if (m.t === 'state') return onState(m);
  if (m.t === 'you') {
    if (m.id == null) { // 아직 참가 전 (또는 빠짐)
      my = null; show('join');
      if (m.full) $('msg').textContent = ERR.full; else if (autoJoin && $('name').value.trim()) { autoJoin = false; join(); } // 허브에서 닉네임을 갖고 넘어왔으면 바로 참가
      return;
    }
    my = m; document.documentElement.style.setProperty('--me', m.color); show('game'); layout(); paintHands(m.color); return;
  }
  if (m.t === 'error') { $('msg').textContent = ERR[m.code] || '참가하지 못했어요'; show('join'); }
}
function join() {
  const n = $('name').value.trim(); if (!n) { $('msg').textContent = ERR.bad_name; return; }
  $('msg').textContent = ''; store.set('tail_name', n); if (HUB && HUB.setName) HUB.setName(n);
  sfx.on(); send({ t: 'join', key, name: n }); keepAwake();
}
$('go').onclick = () => { fullOnce(); join(); };
$('name').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
function show(w) { $('join').classList.toggle('on', w === 'join'); $('game').classList.toggle('on', w === 'game'); if (w === 'join') { $('menu').classList.remove('on'); if (document.pointerLockElement) document.exitPointerLock(); } }
let lock = null; // 화면이 꺼지지 않게 (되는 브라우저만)
function keepAwake() { try { if (navigator.wakeLock && !lock) navigator.wakeLock.request('screen').then((l) => { lock = l; l.addEventListener('release', () => { lock = null; }); }).catch(() => {}); } catch { /* 무시 */ } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && my) keepAwake(); else resetInput(); });

// 서버 시계 맞추기 + 다른 사람을 얼마나 과거로 그릴지. 소식이 가장 빨리 온 때를 기준으로 삼고, 평소에 늦는 만큼(가운데보다 조금 위)만 여유를 둠
const clock = {
  L: [], off: null, delay: 80,
  reset() { this.L.length = 0; this.off = null; },
  got(T, net) {
    const d = performance.now() - T; this.L.push(d); if (this.L.length > 80) this.L.shift();
    const s = this.L.slice().sort((a, b) => a - b); this.off = this.off === null ? s[0] : lerp(this.off, s[0], 0.2);
    this.delay = lerp(this.delay, clamp(net + 8 + (s[Math.floor(s.length * 0.7)] - s[0]), 40, 170), 0.08);
  },
  view() { return this.off === null ? 0 : performance.now() - this.off - this.delay; }, // 화면에 보이는 상대들의 시각 (서버 시계)
};

// ---------- 화면 준비 ----------
const root = $('game'), dprHi = (window.devicePixelRatio || 1) >= 1.5;
const renderer = new THREE.WebGLRenderer({ canvas: $('cv'), antialias: !dprHi, powerPreference: 'high-performance' }); // (촘촘한 폰 화면은 계단 현상이 잘 안 보여서 끔 → 훨씬 가벼움)
renderer.autoClear = false;
const scene = new THREE.Scene(); scene.background = new THREE.Color('#d8f0fb'); scene.fog = new THREE.Fog('#d8f0fb', 26, 105);
const camera = new THREE.PerspectiveCamera(FOV, 2, 0.06, 300), rear = new THREE.PerspectiveCamera(34, MIRROR[0] / MIRROR[1], 0.1, 300); camera.rotation.order = rear.rotation.order = 'YXZ';
scene.add(camera); lights(scene);
const tails = new Tails(scene, 8), bits = new Bits(scene, 90), shadows = makeShadows(10); scene.add(shadows.mesh);
let world = null, mapKey = '';
// 떨어질 자리 표시
const spot = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.8, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false })); spot.visible = false; spot.renderOrder = 4; scene.add(spot);
// 내 두 손 (노릴 때 앞으로 뻗음)
const hands = new THREE.Group(), sleeve = new THREE.MeshLambertMaterial({ color: '#2f8bff' }), glove = new THREE.MeshLambertMaterial({ color: '#ffffff' }); camera.add(hands);
const hand = [-1, 1].map((s) => { const g = new THREE.Group(), a = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.3, 3, 10).rotateX(Math.PI / 2), sleeve), b = new THREE.Mesh(new THREE.SphereGeometry(0.072, 14, 10), glove), c = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), glove); a.position.z = 0.2; b.scale.set(0.9, 0.8, 1.15); c.position.set(-s * 0.06, 0.02, -0.02); g.add(a, b, c); hands.add(g); return { g, s }; });
function paintHands(c) { sleeve.color.set(c); }
// 백미러: 뒤를 작은 그림에 그려서 좌우를 뒤집어 붙임
const mirRT = new THREE.WebGLRenderTarget(MIRROR[0] * 2, MIRROR[1] * 2, { samples: 0 }), over = new THREE.Scene(), ortho = new THREE.OrthographicCamera(0, 1, 0, -1, -1, 1);
const mirQuad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: mirRT.texture, depthTest: false })); { const u = mirQuad.geometry.attributes.uv; for (let i = 0; i < u.count; i++) u.setX(i, 1 - u.getX(i)); } over.add(mirQuad);
let mirrorOn = store.get('tail_mirror') !== '0', mirN = 0, safeT = 0;

let rotated = false, gw = 1, gh = 1, quality = 1, qn = 0, qsum = 0, qslow = 0, qok = 0, qwait = 6, qskip = 0;
function layout() {
  const w = innerWidth, h = innerHeight; rotated = !PC && h > w; root.classList.toggle('rot', rotated); gw = rotated ? h : w; gh = rotated ? w : h;
  root.style.width = gw + 'px'; root.style.height = gh + 'px'; root.style.transform = rotated ? 'rotate(90deg) translateY(-100%)' : '';
  camera.aspect = gw / gh; ortho.right = gw; ortho.bottom = -gh; ortho.updateProjectionMatrix(); resize(); restStick();
  const m = $('mirror'); safeT = m.offsetTop; mirQuad.position.set(gw / 2, -(safeT + MIRROR[1] / 2), 0); mirQuad.scale.set(MIRROR[0] - 4, MIRROR[1] - 4, 1);
}
function resize() { const cap = Math.sqrt(MAX_PIXELS / Math.max(1, gw * gh)); renderer.setDrawingBufferSize(gw, gh, Math.max(0.4, Math.min(window.devicePixelRatio || 1, 2, cap) * quality)); }
// 1초마다 재서 느리면 선명도를 낮추고, 여유가 이어지면 한 칸 올려 봄
function tune(ms, t) {
  if (ms > 250) { qn = qsum = 0; qskip = t + 500; return; } if (t < qskip) return;
  qn++; qsum += ms; if (qsum < 1000) return; const a = qsum / qn; qn = qsum = 0;
  if (a > 20) { qok = 0; if (++qslow >= 2 && quality > 0.4) { quality = Math.max(0.4, quality - (a > 27 ? 0.24 : 0.12)); qwait = Math.min(90, qwait * 2); qslow = 0; qskip = t + 400; resize(); } }
  else { qslow = 0; if (a < 17.8 && quality < 1 && ++qok >= qwait) { quality = Math.min(1, quality + 0.1); qok = 0; qskip = t + 400; resize(); } }
}
addEventListener('resize', layout); addEventListener('orientationchange', () => setTimeout(layout, 220));

// ---------- 나 ----------
const me = { on: false, s: 0, x: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, st: 'run', ch: 0, cd: 0, tm: 0, dyaw: 0, dist: 0, spin: 0, spinTo: 0, spinCd: 0, bob: 0, tx: new Array(NODES).fill(0), tz: new Array(NODES).fill(0), y: 0, roll: 0, lean: 0, by: null, outAt: 0, tail: [], hid: false, held: false, safe: false, hang: 0, score: 0 };
const frozen = () => !F || F.m === 'count' || F.m === 'over';
function onSpawn(m) { me.on = true; me.s = m.s; me.x = m.x; me.z = m.z; me.yaw = m.y; me.pitch = 0; me.vx = me.vz = 0; me.st = 'run'; me.ch = me.cd = me.tm = me.spin = 0; me.by = null; straight(me.tx, me.tz, me.x, me.z, me.yaw); $('out').classList.remove('on'); sentAt = 0; }
let sentAt = 0;
function sendPos(force) { const t = performance.now(); if (!me.on || me.st === 'out' || (!force && t - sentAt < (me.st === 'fly' ? 14 : (F ? F.net : 50) - 4))) return; sentAt = t; send({ t: 'p', a: [me.s, Math.round(me.x * 100) / 100, Math.round(me.z * 100) / 100, Math.round(wrap(me.yaw) * 1000) / 1000, Math.round(clock.view())] }); }
function press() { me.held = true; }
function letGo() { if (!me.held) return; me.held = false; if (me.st === 'aim') launch(); }
function startAim() { me.st = 'aim'; me.ch = 0; send({ t: 'aim', on: 1 }); sfx.aim(); vibe(12); }
function launch() {
  const t = target(); me.dyaw = me.yaw; if (t.turn) { me.dyaw = wrap(me.yaw + t.turn); me.yaw = me.dyaw; }
  me.dist = R.reach(me.ch); me.st = 'fly'; me.ch = 0; me.stuck = 0; sendPos(true); send({ t: 'dash', s: me.s, y: me.dyaw, v: Math.round(clock.view()) }); sfx.pounce(); vibe(20);
}
function touchDown(why) { send({ t: 'land', s: me.s, k: why }); me.st = 'slide'; me.tm = SLIDE; me.why = why; }
function tumble(sec) { me.st = 'down'; me.tm = sec; me.ch = 0; }
function spinBack() { if (me.spinCd > 0 || me.spin > 0 || frozen() || (me.st !== 'run' && me.st !== 'aim')) return; me.spin = P.SPIN; me.spinCd = P.SPIN_CD; sfx.spin(); }
const tmp = [0, 0, 0];
function moveMe(dt) {
  if (me.cd > 0) me.cd -= dt; if (me.spinCd > 0) me.spinCd -= dt;
  if (me.spin > 0) { const d = Math.min(dt, me.spin); me.yaw = wrap(me.yaw + Math.PI * d / P.SPIN); me.spin -= dt; }
  if (me.st === 'out' || !world) return;
  const m = world.map, fz = frozen();
  if (fz && me.st !== 'run') { me.st = 'run'; me.ch = 0; }
  if (me.st === 'fly') {
    const d = Math.min(P.FLY_V * dt, me.dist), x = me.x, z = me.z; solid(m, x + Math.sin(me.dyaw) * d, z + Math.cos(me.dyaw) * d, P.R, true, tmp);
    me.x = tmp[0]; me.z = tmp[1]; me.dist -= d; me.vx = Math.sin(me.dyaw) * 9; me.vz = Math.cos(me.dyaw) * 9;
    if (tmp[2] && Math.hypot(me.x - x, me.z - z) < d * 0.5) { sendPos(true); touchDown('wall'); sfx.bonk(); } else if (me.dist <= 1e-6) { sendPos(true); touchDown('miss'); }
    return;
  }
  if (me.st === 'slide') { me.tm -= dt; if (me.tm <= 0) { tumble(P.DOWN - SLIDE); sfx.miss(); vibe(40); } }
  if (me.st === 'down') { me.tm -= dt; if (me.tm <= 0) { me.st = 'run'; me.cd = P.CD; } }
  if (me.held && me.st === 'run' && me.cd <= 0 && !fz) startAim(); // 누른 채 기다렸으면 되는 순간 바로 노리기 시작
  if (me.st === 'aim') me.ch = Math.min(P.AIM_T, me.ch + dt);
  let fx = 0, fz2 = 0; const go = !fz && (me.st === 'run' || me.st === 'aim'), sl = me.st === 'slide' || me.st === 'down';
  if (go) {
    let x = input.x, y = input.y; const q = Math.hypot(x, y); if (q > 1) { x /= q; y /= q; }
    const v = P.V * (me.st === 'aim' ? P.AIM_V : 1), f = y * v * (y < 0 ? P.BACK : 1), s = x * v * P.SIDE, sy = Math.sin(me.yaw), cy = Math.cos(me.yaw); fx = sy * f - cy * s; fz2 = cy * f + sy * s;
  }
  const dx = fx - me.vx, dz = fz2 - me.vz, d = Math.hypot(dx, dz), a = (sl ? 16 : P.ACC) * dt, k = d > a ? a / d : 1; me.vx += dx * k; me.vz += dz * k;
  solid(m, me.x + me.vx * dt, me.z + me.vz * dt, P.R, false, tmp); const mv = Math.hypot(tmp[0] - me.x, tmp[1] - me.z); me.x = tmp[0]; me.z = tmp[1];
  if (go) { const b = Math.floor(me.bob / Math.PI); me.bob += mv * 1.75; if (Math.floor(me.bob / Math.PI) !== b) sfx.from(0.5).step(); }
}
// 지금 떼면 어떻게 되나: get(잡음) · block(앞모습이라 막힘) · null. 조금 빗나갔으면 turn만큼 맞춰 줌
function target() {
  const far = R.reach(me.ch), m = world.map; let best = null, bt = P.ASSIST, turn = 0, blocked = false;
  for (const o of others.values()) {
    if (!o.on || o.st === 4 || o.safe || o.ghost) continue;
    const ox = o.x - me.x, oz = o.z - me.z, od = Math.hypot(ox, oz); if (od > far + 8) continue;
    const face = -(ox * Math.sin(o.yaw) + oz * Math.cos(o.yaw)) / (od || 1), shield = o.st !== 3 && face > P.FRONT, sx = Math.sin(me.yaw), cx = Math.cos(me.yaw), bf = ox * sx + oz * cx, bs = Math.abs(ox * cx - oz * sx);
    const bodyHit = bf > 0 && bf < far + P.BODY && bs < P.BODY * 0.9; let near = 99;
    for (let j = shield ? 1 : 0; j < o.n; j++) {
      const dx = o.tx[j] - me.x, dz = o.tz[j] - me.z, d = Math.hypot(dx, dz); if (d > far + P.GRAB * 0.8) continue;
      const a = wrap(Math.atan2(dx, dz) - me.yaw), miss = Math.max(0, Math.abs(a) - Math.asin(Math.min(1, P.GRAB * 0.75 / Math.max(d, 0.8))));
      if (miss >= bt || !clear(m, me.x, me.z, o.tx[j], o.tz[j], 0.2, true)) continue;
      if (shield && bodyHit && d > od - 0.4) continue; // 몸이 먼저 닿음
      if (miss < bt || d < near) { bt = Math.max(1e-6, miss); near = d; best = o; turn = miss > 1e-6 ? a : 0; }
    }
    if (shield && bodyHit && clear(m, me.x, me.z, o.x, o.z, 0.2, true)) blocked = true;
  }
  return { k: best ? 'get' : blocked ? 'block' : null, o: best, turn };
}

// ---------- 다른 사람 ----------
const others = new Map();
function makeOther(id) {
  const p = people.get(id) || { name: '?', color: '#888888' }, av = makeCharacter({ name: p.name }, p.color), lb = label(p.name, p.color); scene.add(av.group); scene.add(lb);
  return { id, av, lb, name: p.name, color: p.color, S: [], on: false, x: 0, z: 0, yaw: 0, st: 0, bit: 0, n: 3, tx: new Array(NODES).fill(0), tz: new Array(NODES).fill(0), step: 0, safe: false, ghost: false, sp: 0 };
}
function dropOther(id) { const o = others.get(id); if (!o) return; scene.remove(o.av.group, o.lb); o.av.mat.dispose(); o.lb.material.map.dispose(); o.lb.material.dispose(); others.delete(id); }
function onFrame(m) {
  clock.got(m.T, m.net); F = m; if (!my) return;
  for (const a of m.f) {
    if (a[0] === my.id) { me.tail = a[8]; me.score = a[7]; me.hang = a[6]; me.hid = !!(a[5] & 1); me.safe = !!(a[5] & 2); if (a[4] === 4 && me.st !== 'out' && me.on) { me.st = 'out'; me.outAt = performance.now(); } continue; }
    let o = others.get(a[0]); if (!o) { if (!people.has(a[0])) continue; o = makeOther(a[0]); others.set(a[0], o); }
    o.S.push([m.T, a[1], a[2], a[3], a[4], a[5]]); if (o.S.length > 24) o.S.shift(); o.tail = a[8]; o.score = a[7]; o.seen = m.T;
  }
  for (const [id, o] of others) if (o.seen !== m.T) dropOther(id);
  hud();
}
function sample(o, t) { // 그 시각의 자리. 소식이 늦으면 마지막 속도로 잠깐(0.12초) 이어 그림
  const S = o.S, n = S.length; if (!n) return false; let i = n - 1; while (i > 0 && S[i][0] > t) i--;
  const a = S[i], b = S[i + 1]; let x = a[1], z = a[2], y = a[3], far = false;
  if (b && t >= a[0]) { const k = (t - a[0]) / (b[0] - a[0]); far = Math.hypot(b[1] - a[1], b[2] - a[2]) > 3; if (!far) { x += (b[1] - a[1]) * k; z += (b[2] - a[2]) * k; } y += wrap(b[3] - a[3]) * k; }
  else if (!b && i > 0 && a[4] < 3) { const p = S[i - 1], q = Math.min(120, t - a[0]) / (a[0] - p[0]); if (q > 0 && Math.hypot(a[1] - p[1], a[2] - p[2]) < 1.5) { x += (a[1] - p[1]) * q; z += (a[2] - p[2]) * q; } }
  const jump = o.on && Math.hypot(x - o.x, z - o.z) > 3; o.mv = o.on && !jump ? Math.hypot(x - o.x, z - o.z) : 0; o.x = x; o.z = z; o.yaw = wrap(y);
  if (!o.on || jump || (o.st === 4 && a[4] !== 4)) straight(o.tx, o.tz, x, z, o.yaw);
  o.st = a[4]; o.bit = a[5]; o.safe = !!(a[5] & 2); o.on = true; return true;
}
let threat = false, threatAt = 0;
function drawOthers(dt, T) {
  const vt = clock.view(), x2 = F && F.k > 1; let danger = false; tails.begin(); shadows.begin();
  for (const o of others.values()) {
    if (!sample(o, vt)) continue;
    const tn = (o.tail || []).length; o.n = 3 + tn; drag(o.tx, o.tz, o.n, o.x, o.z, o.yaw);
    const dx = o.x - me.x, dz = o.z - me.z, d = Math.hypot(dx, dz), out = o.st === 4, shown = tn >= P.SHOW, hid = !!(o.bit & 1) && d > 2.8; o.ghost = hid && !shown;
    o.av.group.visible = !out && !(hid && !shown) && (d > 0.8 || me.st === 'out'); /* (코앞에서는 얼굴 속이 보이지 않게) */ o.lb.visible = !out && (shown || (!hid && d < 26));
    if (!out) {
      o.av.group.position.set(o.x, 0, o.z); o.av.group.rotation.y = o.yaw + Math.PI; o.av.animate(dt, o.mv, o.st, d > 15); o.av.mat.emissive.setScalar(o.safe ? 0.35 + 0.25 * Math.sin(T * 14) : 0);
      if (!hid) shadows.add(o.x, 0, o.z);
      const s = 0.62 + d * 0.052; o.lb.position.set(o.x, 2.05 + d * 0.012 + (o.st === 2 ? 0.3 : 0), o.z); o.lb.scale.set(s * 2.4, s * 0.5, 1); o.lb.userData.set(tn ? pay(tn) * (F ? F.k : 1) : 0, x2); if (o.lb.material.depthTest === shown) o.lb.material.depthTest = !shown;
      const cols = o.tail.map(colorOf); tailOut(o, hid && !shown, o.color, cols, T, o.st === 2 ? 0.3 : 0);
      for (const b of world.bushes) if (Math.hypot(b.x - o.x, b.z - o.z) < b.r + 0.3 && o.mv > 0.01) b.want = 1;
      o.step += o.mv; if (o.step > 1.9) { o.step = 0; if (d < 9 && o.st === 0) sfx.from(1.5 * (1 - d / 9), panOf(dx, dz)).step(); }
      // 뒤에서 나를 노리는 사람
      const back = -(dx * Math.sin(me.yaw) + dz * Math.cos(me.yaw)) / (d || 1), face = -(dx * Math.sin(o.yaw) + dz * Math.cos(o.yaw)) / (d || 1);
      if (o.st === 1 && d < 10 && back > 0.2 && face > 0.85 && me.st !== 'out' && clear(world.map, me.x, me.z, o.x, o.z, 0, true)) danger = true;
    }
  }
  const alive = me.on && me.st !== 'out'; if (alive) { drag(me.tx, me.tz, 3 + me.tail.length, me.x, me.z, me.yaw); tails.add(me.tx, me.tz, 3 + me.tail.length, my.color, me.tail.map(colorOf), T, me.st === 'fly' ? 0.3 : 0); }
  tails.end(); shadows.end();
  if (danger && !threat && T - threatAt > 0.7) { threatAt = T; sfx.danger(); vibe([30, 60, 30]); } threat = danger; $('mirror').classList.toggle('danger', danger);
}
const hx = new Array(NODES).fill(0), hz = new Array(NODES).fill(0);
function tailOut(o, hid, own, cols, T, lift) { // 덤불에 숨었으면 덤불 밖으로 삐져나온 마디부터만 그림
  if (!hid) { tails.add(o.tx, o.tz, o.n, own, cols, T, lift); return; }
  let k = 1; while (k < o.n && world.map.bushes.some((b) => Math.hypot(b.x - o.tx[k], b.z - o.tz[k]) < b.r * 0.92)) k++;
  for (let j = k; j < o.n; j++) { const dx = o.tx[j] - o.tx[j - 1], dz = o.tz[j] - o.tz[j - 1]; tails.put(o.tx[j], 0.55 + Math.sin(T * 7 - j * 0.8) * 0.06, o.tz[j], dx, dz, 0.26, 1.3, j < 3 ? own : cols[j - 3]); }
}
const panOf = (dx, dz) => clamp((-dx * Math.cos(me.yaw) + dz * Math.sin(me.yaw)) / (Math.hypot(dx, dz) || 1), -1, 1) * 0.8;

// ---------- 일어난 일 ----------
const canVibe = typeof navigator.vibrate === 'function'; // 아이폰은 진동이 없어서 화면 번쩍임 · 소리로
function vibe(p) { if (canVibe) try { navigator.vibrate(p); } catch { /* 무시 */ } }
function flash(color) { const f = $('flash'); f.style.background = color; f.classList.add('on'); setTimeout(() => f.classList.remove('on'), 90); }
let toastT = 0; function toast(html, color, ms) { const t = $('toast'); t.innerHTML = html; t.style.color = color || '#fff'; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms || 1300); }
function feed(html) { const d = document.createElement('div'); d.innerHTML = html; $('feed').appendChild(d); setTimeout(() => d.remove(), 4000); while ($('feed').children.length > 3) $('feed').firstChild.remove(); }
function heard(x, z) { const dx = x - me.x, dz = z - me.z, d = Math.hypot(dx, dz); return sfx.from(clamp(1.1 - d / 24, 0.08, 1), panOf(dx, dz)); }
function onEvent(e) {
  if (!my) return; const mine = e.id === my.id;
  if (e.k === 'steal') {
    if (world) bits.puff(e.x, e.z, colorOf(e.id), 12 + e.n * 2, 4.5);
    if (e.by === my.id) { me.st = 'run'; me.cd = P.CD; me.vx *= 0.5; me.vz *= 0.5; sfx.steal(e.n); flash('#ffd23a'); vibe([40, 30, 70]); toast(`${esc(nameOf(e.id))}의 꼬리${e.n > 1 ? ' ' + e.n + '개' : ''}!`, '#ffd23a'); }
    else if (mine) { me.st = 'out'; me.outAt = performance.now(); me.by = e.by; me.held = false; sfx.lost(); flash('#ff3d5a'); vibe([220]); $('out').innerHTML = ''; $('out').classList.add('on'); }
    else heard(e.x, e.z).steal(e.n);
    if (F && F.m === 'play' && (e.n >= 3 || mine || e.by === my.id)) feed(`${tag(e.by)} → ${tag(e.id)} 꼬리 ${e.n}개`);
  } else if (e.k === 'hang') {
    if (world) { for (const c of e.tail) world.hang(colorOf(c)); bits.puff(0, 0, '#ffd23a', 8 + e.n, 3); }
    if (mine) { sfx.hang(e.n); flash('#ffffff'); vibe([30, 30, 30, 30, 90]); toast(`+${e.pts}점!${e.x2 ? '<small>두 배!</small>' : ''}`, '#ffd23a', 1500); } else sfx.from(0.35).hang(e.n);
    if (F && F.m === 'play' && e.n >= 3) feed(`${tag(e.id)} 둥지에 ${e.n}개 <b style="color:var(--gold)">+${e.pts}</b>`);
  } else if (e.k === 'block' || e.k === 'clash') {
    if (world) bits.puff(e.x, e.z, '#ffe27a', 9, 4, 1.2);
    if (mine) { tumble(P.DOWN_BLOCK); me.vx = -Math.sin(me.dyaw) * 7; me.vz = -Math.cos(me.dyaw) * 7; sfx.guard(); vibe(90); toast(e.k === 'clash' ? '쿵! 정면충돌' : '막혔어요!<small>앞모습에는 못 덮쳐요</small>', '#ff9aa8'); }
    else if (e.by === my.id) { sfx.guard(); flash('#9fe0ff'); vibe([20, 20, 60]); toast(`막았다!<small>${esc(nameOf(e.id))}의 꼬리가 비었어요</small>`, '#9fe0ff'); }
    else heard(e.x, e.z).bonk();
  } else if (e.k === 'miss' || e.k === 'wall') { if (!mine) heard(e.x, e.z).miss(); else if (me.st === 'fly' || me.st === 'aim') tumble(P.DOWN); }
  else if (e.k === 'pounce') { const o = others.get(e.id); if (o) heard(o.x, o.z).pounce(); }
  else if (e.k === 'lead') { feed(`새 1등 ${tag(e.id)}`); if (mine) { sfx.lead(); toast('1등!', '#ffd23a'); } }
  else if (e.k === 'go') { toast('출발!', '#fff', 800); sfx.beep(true); }
  else if (e.k === 'last') { toast('마지막 30초!<small>둥지 점수가 두 배</small>', '#ffd23a', 2200); sfx.last(); vibe([60, 60, 60]); }
  else if (e.k === 'over') { sfx.end(); $('out').classList.remove('on'); resetInput(); }
}
function onState(m) {
  const was = state && state.mode; state = m; people.clear(); for (const [id, c] of m.gone) colors.set(id, c); for (const p of m.players) { people.set(p.id, p); colors.set(p.id, p.color); }
  for (const [id, o] of others) { const p = people.get(id); if (!p || p.name !== o.name || p.color !== o.color) dropOther(id); } // (이름 · 색이 바뀌면 다시 만듦)
  const k = JSON.stringify(m.map); if (k !== mapKey) { mapKey = k; if (world) world.dispose(); world = buildWorld(scene, m.map, { far: true }); }
  if (was !== m.mode && (m.mode === 'lobby' || m.mode === 'count')) world.clearHung();
  const over = m.mode === 'over' && m.last; $('over').classList.toggle('on', !!over); if (over && document.pointerLockElement) document.exitPointerLock();
  if (over) { const L = m.last, mine = L.rows.find((r) => my && r.id === my.id), win = mine && mine.rank === 1; $('overIn').innerHTML = `<h2>${win ? '우승!' : (mine ? mine.rank + '위 · ' : '') + esc(L.winner) + ' 우승'}</h2>` + L.rows.map((r) => `<div class="r${my && r.id === my.id ? ' me' : ''}"><u>${r.rank}위</u><i style="background:${r.color}"></i><span class="nm">${esc(r.name)}</span><span class="d">뺏음 ${r.steals} · 막음 ${r.blocks}</span><span class="p">${r.score}점</span></div>`).join(''); }
  $('lobby').classList.toggle('on', m.mode === 'lobby'); if (m.mode === 'lobby') $('lobby').innerHTML = `<b>대기실</b> ${m.players.length}명 · 돌아다니며 연습해 보세요<br>버튼을 <b>꾹</b> 눌러 노리고 <b>떼면</b> 덮쳐요 · 앞모습에는 막혀요`;
}

// ---------- 글자 ----------
let hudKey = '', tailKey = '', countN = 0;
function hud() {
  const m = F.m, last = F.k > 1, sec = Math.ceil(m === 'count' ? -F.c : F.left), rk = 1 + F.f.filter((a) => a[7] > me.score).length, k = [m, sec, me.score, rk, last].join('|');
  if (k !== hudKey) {
    hudKey = k; $('clock').textContent = m === 'lobby' ? '대기' : m === 'count' ? '준비' : Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); $('info').classList.toggle('last', last);
    $('score').innerHTML = `${me.score}점${m === 'play' && me.score ? ` <small>${rk}위</small>` : ''}`;
    if (m === 'count') { if (sec !== countN && sec > 0) { countN = sec; toast(String(sec), '#fff', 900); sfx.beep(false); } } else countN = 0;
    if (m === 'play' && sec <= 5 && sec > 0) sfx.tick();
  }
  const n = me.tail.length, t = n + '|' + last; if (t !== tailKey) { tailKey = t; $('tailT').innerHTML = n ? `꼬리 ${n}개 · 둥지에 걸면 <b>+${pay(n) * F.k}점</b>${n >= P.SHOW ? ' · 모두에게 보여요!' : ''}` : '상대 꼬리를 노려 보세요'; $('tails').classList.toggle('x2', last); }
  $('hang').style.width = me.hang * 100 + '%';
}
const V = new THREE.Vector3(); let crossKey = '', btnKey = '';
function hudFrame(t) {
  // 조준점
  const aim = me.st === 'aim', k = aim ? me.ch / P.AIM_T : 0, got = aim && world ? target() : null, ck = [aim, Math.round(k * 24), got && got.k].join();
  if (ck !== crossKey) { crossKey = ck; const c = $('cross'); c.classList.toggle('aim', aim); c.classList.toggle('get', !!got && got.k === 'get'); c.classList.toggle('block', !!got && got.k === 'block'); $('ring').setAttribute('stroke-dasharray', `${k * 182.2} 200`); $('crossT').textContent = got && got.k === 'get' ? '지금!' : got && got.k === 'block' ? '앞모습' : ''; }
  $('cross').style.display = me.st === 'out' || me.st === 'down' ? 'none' : '';
  spot.visible = aim; if (aim) { const far = R.reach(me.ch); spot.position.set(me.x + Math.sin(me.yaw) * far, 0.07, me.z + Math.cos(me.yaw) * far); spot.material.color.set(got.k === 'get' ? '#ffd23a' : got.k === 'block' ? '#ff3d5a' : '#ffffff'); }
  // 버튼
  const cool = me.st === 'down' || me.st === 'slide' || me.cd > 0, h = aim ? k : me.cd > 0 ? 1 - me.cd / P.CD : 0, T = me.st === 'down' ? '으악' : aim ? '떼면<br>덮치기' : '덮치기', bk = [cool, Math.round(h * 20), T, Math.round(Math.max(0, me.spinCd) * 10)].join();
  if (bk !== btnKey) { btnKey = bk; const b = $('dash'); b.classList.toggle('aim', aim); b.classList.toggle('cool', cool); b.firstElementChild.style.height = h * 100 + '%'; if ($('dashT').innerHTML !== T) $('dashT').innerHTML = T; const s = $('spin'); s.classList.toggle('cool', me.spinCd > 0); s.firstElementChild.style.height = (me.spinCd > 0 ? (1 - me.spinCd / P.SPIN_CD) * 100 : 0) + '%'; }
  // 둥지 쪽 알림: 보이면 그 자리에, 안 보이면 화면 가장자리에
  const el = $('nest'), d = Math.hypot(me.x, me.z), show = me.on && me.st !== 'out' && F && F.m !== 'over' && F.m !== 'lobby' && d > P.NEST_R + 0.5; el.style.display = show ? '' : 'none';
  if (show) {
    V.set(0, 3.4, 0).project(camera); const front = V.z < 1 && Math.abs(V.x) < 0.8, a = wrap(Math.atan2(-me.x, -me.z) - me.yaw), n = me.tail.length; let x = front ? (V.x + 1) / 2 * gw : a > 0 ? gw * 0.1 + 60 : gw * 0.9 - 60, y = front ? clamp((1 - V.y) / 2 * gh, 84 + safeT, gh * 0.6) : gh * 0.36;
    el.classList.toggle('go', n > 0); const s = `${!front && a > 0 ? '◀ ' : ''}둥지 ${Math.round(d)}m${!front && a <= 0 ? ' ▶' : ''}`; if (el.textContent !== s) el.textContent = s; el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`;
  }
  $('hid').classList.toggle('on', me.hid && me.st !== 'out'); root.classList.toggle('dead', me.st === 'out');
  if (me.st === 'out' && F && F.m !== 'over') $('out').innerHTML = `${me.by ? tag(me.by) + '에게 ' : ''}꼬리를 뺏겼어요<small>${Math.max(0, P.RESPAWN - (t - me.outAt) / 1000).toFixed(1)}초 뒤 새 꼬리로 다시 시작</small>`;
}

// ---------- 카메라 ----------
let fov = FOV, eye = P.EYE, swayX = 0, swayY = 0, kx = 0, kz = 0, ky = 0;
function placeCamera(dt, T) {
  const want = me.st === 'aim' ? FOV_AIM : me.st === 'fly' ? FOV_FLY : FOV, e = 1 - Math.exp(-12 * dt); fov = lerp(fov, want, me.st === 'fly' ? 1 - Math.exp(-22 * dt) : e);
  const killer = me.st === 'out' ? others.get(me.by) : null;
  if (me.st === 'out') { // 뺏은 사람을 뒤에서 보여 줌
    const o = killer && killer.on ? killer : { x: 0, z: 0, yaw: me.yaw }, m = world.map; solid(m, o.x - Math.sin(o.yaw) * 3.2, o.z - Math.cos(o.yaw) * 3.2, 0.3, false, tmp); const s = 1 - Math.exp(-7 * dt); kx = lerp(kx, tmp[0], s); kz = lerp(kz, tmp[1], s); ky = lerp(ky, killer ? 2.5 : 7, s);
    camera.position.set(kx, ky, kz); camera.lookAt(o.x, 1.1, o.z); hands.visible = false; camera.fov = lerp(camera.fov, 62, s); camera.updateProjectionMatrix(); return;
  }
  kx = me.x; kz = me.z; ky = eye;
  const down = me.st === 'down', run = Math.min(1, Math.hypot(me.vx, me.vz) / P.V), up = down && me.tm < 0.35;
  eye = lerp(eye, down && !up ? 0.45 : me.st === 'fly' ? 1.15 : me.st === 'aim' ? 1.35 : P.EYE, e); me.roll = lerp(me.roll, down && !up ? 0.55 : 0, e); me.lean = lerp(me.lean, down && !up ? -0.12 : 0, e);
  const b = me.st === 'run' || me.st === 'aim' ? run : 0; camera.position.set(me.x, eye + Math.abs(Math.sin(me.bob)) * 0.055 * b, me.z); camera.rotation.set(me.pitch + me.lean, me.yaw + Math.PI, me.roll + Math.sin(me.bob) * 0.006 * b);
  camera.fov = fov; camera.updateProjectionMatrix();
  rear.position.set(me.x, 1.62, me.z); rear.rotation.set(-0.1, me.yaw, 0);
  // 손
  hands.visible = true; const aim = me.st === 'aim' ? 1 : 0, fly = me.st === 'fly' || me.st === 'slide' ? 1 : 0; swayX = lerp(swayX, aim, e); swayY = lerp(swayY, fly, 1 - Math.exp(-24 * dt));
  for (const { g, s } of hand) { const w = Math.sin(me.bob + (s > 0 ? 0 : Math.PI)) * 0.03 * b * (1 - swayX), z = Math.sin(T * 9 + s) * 0.012 * swayX; g.position.set(s * (0.3 - swayX * 0.08 - swayY * 0.1), -0.33 + swayX * 0.12 + swayY * 0.16 + w + z, -0.52 - swayX * 0.1 - swayY * 0.28); g.rotation.set(0.25 - swayX * 0.1, s * 0.22, 0); }
}

// ---------- 매 화면 ----------
let lastT = performance.now();
function frame(now) {
  requestAnimationFrame(frame); if (!my || !world || !F) { lastT = now; return; } if (window.__hold) return;
  const ms = now - lastT; lastT = now; tune(ms, now); draw(Math.min(0.05, ms / 1000), now / 1000);
}
function draw(dt, T) {
  keyMove(); moveMe(dt); sendPos(false);
  let inside = -1; world.map.bushes.forEach((b, i) => { if (Math.hypot(b.x - me.x, b.z - me.z) < b.r + 0.15) { inside = i; if (Math.hypot(me.vx, me.vz) > 1) world.bushes[i].want = 1; } }); if (me.st === 'out') inside = -1;
  drawOthers(dt, T); world.update(dt, T, F.k > 1, inside, Math.hypot(me.x, me.z)); bits.update(dt); placeCamera(dt, T); hudFrame(performance.now());
  const mir = mirrorOn && me.st !== 'out' && F.m !== 'over'; $('mirror').classList.toggle('off', !mir);
  if (mir && (mirN++ & 1) === 0) { const h = hands.visible, s = spot.visible; hands.visible = spot.visible = false; renderer.setRenderTarget(mirRT); renderer.clear(); renderer.render(scene, rear); renderer.setRenderTarget(null); hands.visible = h; spot.visible = s; }
  renderer.clear(); renderer.render(scene, camera); if (mir) renderer.render(over, ortho);
}

// ---------- 조작: 왼쪽 엄지 = 스틱, 오른쪽 엄지 = 둘러보기, 덮치기 버튼은 누른 채로 둘러보며 겨눌 수 있음 ----------
const input = { x: 0, y: 0 }, looks = new Map(), keys = {}; let stick = null, sens = Number(store.get('tail_sens')) || 1, kb = false;
const swap = () => root.classList.contains('swap');
function local(e) { return rotated ? { x: e.clientY, y: innerWidth - e.clientX } : { x: e.clientX, y: e.clientY }; } // 화면 좌표 → 게임 화면 안의 좌표
function placeStick(x, y, dx, dy) { const b = $('base').style; b.left = x + 'px'; b.top = y + 'px'; $('knob').style.transform = `translate(${dx}px,${dy}px)`; }
function restStick() { if (!stick) placeStick(swap() ? gw - 106 : 106, gh - 100, 0, 0); }
function look(dx, dy, k) { if (me.st === 'out') return; const z = k * sens * (fov / FOV); me.yaw = wrap(me.yaw - dx * z); me.pitch = clamp(me.pitch - dy * z, -PITCH, PITCH); }
root.addEventListener('pointerdown', (e) => {
  sfx.on(); if (e.target.closest('.cover') || e.target.closest('button')) return; e.preventDefault();
  if (PC && e.pointerType === 'mouse') { if (document.pointerLockElement === root) { if (e.button === 0) press(); else spinBack(); } else if (root.requestPointerLock) { const r = root.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } return; }
  const p = local(e); try { root.setPointerCapture(e.pointerId); } catch { /* 일부 브라우저 */ }
  if (e.target.closest('#spin')) { spinBack(); looks.set(e.pointerId, { x: p.x, y: p.y }); return; }
  if (e.target.closest('#dash')) { looks.set(e.pointerId, { x: p.x, y: p.y, dash: true }); press(); return; }
  if (!stick && (swap() ? p.x > gw * 0.55 : p.x < gw * 0.45)) { stick = { id: e.pointerId, x: p.x, y: p.y }; placeStick(p.x, p.y, 0, 0); return; }
  looks.set(e.pointerId, { x: p.x, y: p.y });
});
root.addEventListener('pointermove', (e) => {
  const p = local(e); if (stick && e.pointerId === stick.id) { let dx = p.x - stick.x, dy = p.y - stick.y; const d = Math.hypot(dx, dy); if (d > STICK) { dx *= STICK / d; dy *= STICK / d; } const q = Math.hypot(dx, dy) / STICK, k = q < 0.12 ? 0 : 1; input.x = dx / STICK * k; input.y = -dy / STICK * k; placeStick(stick.x, stick.y, dx, dy); return; }
  const l = looks.get(e.pointerId); if (l) { look(p.x - l.x, p.y - l.y, LOOK); l.x = p.x; l.y = p.y; }
});
function up(e) { if (stick && e.pointerId === stick.id) { stick = null; input.x = input.y = 0; restStick(); return; } const l = looks.get(e.pointerId); if (l) { looks.delete(e.pointerId); if (l.dash) letGo(); } if (e.type === 'pointerup' && !e.target.closest('button')) fullOnce(); }
root.addEventListener('pointerup', up); root.addEventListener('pointercancel', up);
function resetInput() { stick = null; input.x = input.y = 0; looks.clear(); me.held = false; if (me.st === 'aim') { me.st = 'run'; send({ t: 'aim', on: 0 }); } for (const k in keys) keys[k] = false; restStick(); }
document.addEventListener('touchmove', (e) => { if (my && !(e.target.closest && e.target.closest('.card'))) e.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', (e) => e.preventDefault());
// 컴퓨터: 마우스로 둘러보고 왼쪽 버튼으로 덮치기, WASD, Q = 뒤돌기
document.addEventListener('mousemove', (e) => { if (document.pointerLockElement === root) look(e.movementX || 0, e.movementY || 0, MOUSE); });
addEventListener('mouseup', (e) => { if (PC && e.button === 0) letGo(); });
document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement !== root) resetInput(); syncLock(); });
function syncLock() { $('lock').classList.toggle('on', PC && document.pointerLockElement !== root); }
if (PC) { root.classList.add('pc'); syncLock(); }
addEventListener('keydown', (e) => { if (!my || e.target === $('name')) return; if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) press(); return; } if (e.code === 'KeyQ' && !e.repeat) spinBack(); keys[e.code] = true; });
addEventListener('keyup', (e) => { if (e.code === 'Space') letGo(); keys[e.code] = false; });
addEventListener('blur', resetInput);
function keyMove() { const x = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0), y = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0); if (x || y) { input.x = x; input.y = y; kb = true; } else if (kb) { input.x = input.y = 0; kb = false; } }

// ---------- 설정 ----------
$('menuBtn').onclick = () => { resetInput(); $('menu').classList.add('on'); if (document.pointerLockElement) document.exitPointerLock(); };
$('menuX').onclick = () => $('menu').classList.remove('on');
$('leave').onclick = () => { autoJoin = false; $('menu').classList.remove('on'); send({ t: 'leave' }); };
function paintSet() { for (const b of $('sens').querySelectorAll('button')) b.classList.toggle('on', +b.dataset.v === sens); $('mirBtn').textContent = mirrorOn ? '켜짐' : '꺼짐'; }
for (const b of $('sens').querySelectorAll('button')) b.onclick = () => { sens = +b.dataset.v; store.set('tail_sens', sens); paintSet(); };
$('mirBtn').onclick = () => { mirrorOn = !mirrorOn; store.set('tail_mirror', mirrorOn ? '1' : '0'); paintSet(); };
if (store.get('tail_swap') === '1') root.classList.add('swap');
$('swapBtn').onclick = () => { store.set('tail_swap', root.classList.toggle('swap') ? '1' : '0'); restStick(); };
paintSet();
// 전체화면: 안드로이드 · 패드는 브라우저 기능으로(처음 누를 때 저절로). 아이폰 사파리는 '홈 화면에 추가'로 연 경우에만
const FS = (() => {
  const el = document.documentElement, req = el.requestFullscreen || el.webkitRequestFullscreen, ex = document.exitFullscreen || document.webkitExitFullscreen, alone = navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches), now = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const land = () => { try { const p = screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape'); if (p && p.catch) p.catch(() => {}); } catch { /* 지원 안 함 */ } };
  return { ok: !!req, alone, now, enter() { if (!req || now()) return; try { const p = req.call(el, { navigationUI: 'hide' }); if (p && p.then) p.then(land, () => {}); else land(); } catch { /* 거절됨 */ } }, exit() { if (ex && now()) try { const p = ex.call(document); if (p && p.catch) p.catch(() => {}); } catch { /* 무시 */ } } };
})();
const touchPhone = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches); let fsTried = false;
function fullOnce() { if (fsTried || !touchPhone || FS.alone || !FS.ok) return; fsTried = true; FS.enter(); } // (전체화면은 손가락을 뗄 때만 허락됨)
$('fsRow').style.display = FS.alone || !FS.ok ? 'none' : '';
if (!FS.ok && touchPhone && !FS.alone) $('tip').innerHTML = '아이폰 사파리는 <b>공유</b> → <b>홈 화면에 추가</b>로 만든 아이콘으로 열면 주소창 없이 전체화면이 돼요.';
$('fsBtn').onclick = () => { fsTried = true; if (FS.now()) FS.exit(); else FS.enter(); };
for (const n of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(n, () => { $('fsBtn').textContent = FS.now() ? '끄기' : '켜기'; setTimeout(layout, 150); });

window.__tail = { me, others, input, clock, renderer, camera, draw, press, letGo, spinBack, look, target, get F() { return F; }, get world() { return world; }, get quality() { return quality; } }; // (화면 시험용)
layout(); connect(); requestAnimationFrame(frame);
