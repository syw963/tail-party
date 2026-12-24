// 폰 화면: 1인칭으로 뛰다가 조준점이 노래지면 눌러서 덮침. 내 움직임은 여기서 바로 계산하고(rules.js의 숫자 · 벽) 자리를 서버에 알려 줌.
// 꼬리를 잡았는지는 서버가 정해서 알려 줌('steal'). 다른 사람은 조금 전(0.05~0.1초) 자리를 부드럽게 이어서 그림.
// 서버와는 길이 둘: 자리처럼 새것이 오면 옛것은 쓸모없는 것은 빠른 길(허브의 PartyLink, 가끔 빠짐), 나머지는 확실한 길(웹소켓). 두 길 사이에는 순서가 뒤바뀔 수 있음
import { THREE, buildWorld, lights, Tails, Bits, label } from './world.js';
import { makeCharacter, makeShadows } from './avatar.js';
import { sfx } from './sfx.js';
const R = globalThis.Rules, { P, NODES, clamp, wrap, solid, clear, drag, straight, pay, worth, ahead } = R;

// ---------- 조작감 숫자 ----------
const LOOK = 0.0054, MOUSE = 0.0022, PITCH = 1.1; // 둘러보기: 폰(rad/px) · 마우스 · 위아래 한계
const STICK = 52;                                 // 스틱 최대 반경 (px)
const FOV = 64, FOV_FLY = 80;                     // 시야각: 보통 · 덮칠 때
const EARLY = 260;                                // 다시 덮칠 수 있기 직전(ms)에 미리 누른 것도 받아 줌
const BEHIND = 8;                                 // 뒤에서 이 거리(m) 안에 나를 보고 있으면 백미러가 빨개짐
const SLIDE = 0.12;                               // 덮치기가 끝나고 넘어지기 전 짬 (그사이 잡았다는 소식이 오면 안 넘어짐)
// 다른 사람을 얼마나 과거로 그릴지(ms). 사람마다 '평소' 소식이 늦는 만큼만: 최근 72번 가운데 65%가 안 끊길 폭. 나머지는 마지막 속도로 잠깐 이어 그리고(rules.js의 ahead), 틀린 만큼은 FIX초에 걸쳐 맞춤
const LAG_MIN = 30, LAG_MAX = 100, AGES = 72, AGE_Q = 0.65, FIX = 0.1;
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
function sendFast(m) { if (!ws || ws.readyState !== 1) return false; const s = JSON.stringify(m); return ws.fast ? ws.fast(s) : (ws.send(s), true); } // 못 보냈으면(길이 밀려 있으면) false
// 같은 폰에서 QR을 또 찍어 탭이 둘이면 서버가 앞의 것을 끊음(4001). 뒤에 숨은 탭까지 바로 다시 붙으면 둘이 1초마다 서로를 끊으니, 숨은 쪽은 다시 보일 때 이음
function whenSeen(f) { document.addEventListener('visibilitychange', function on() { if (document.hidden) return; document.removeEventListener('visibilitychange', on); f(); }); }
function connect() {
  const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'; try { ws = window.PartyLink ? window.PartyLink.open(url) : new WebSocket(url); } catch { return; }
  ws.onopen = () => { retry = 0; $('net').classList.remove('on'); if (HUB && HUB.token) send({ t: 'auth', hub: HUB.token }); send({ t: 'hello', key }); };
  ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch { return; } onMsg(m); };
  ws.onclose = (ev) => { $('net').classList.add('on'); clock.reset(); if (ev && ev.code === 4001 && document.hidden) return whenSeen(connect); retry = Math.min(retry + 1, 6); setTimeout(connect, 400 * retry); };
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
  sfx.on(); keepAwake(); if (!ws || ws.readyState !== 1) { autoJoin = true; return; } // (아직 연결 전이면 연결되는 대로 참가)
  send({ t: 'join', key, name: n });
}
$('go').onclick = () => { fullOnce(); join(); };
$('name').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
function show(w) { $('join').classList.toggle('on', w === 'join'); $('game').classList.toggle('on', w === 'game'); if (w === 'join') { $('menu').classList.remove('on'); if (document.pointerLockElement) document.exitPointerLock(); } }
let lock = null; // 화면이 꺼지지 않게 (되는 브라우저만)
function keepAwake() { try { if (navigator.wakeLock && !lock) navigator.wakeLock.request('screen').then((l) => { lock = l; l.addEventListener('release', () => { lock = null; }); }).catch(() => {}); } catch { /* 무시 */ } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && my) keepAwake(); else resetInput(); });

// 서버 시계 맞추기: 최근 소식 가운데 가장 빨리 온 것을 기준으로 삼음 (off = 내 시계 - 서버 시계). 내 자리를 잰 시각도, 남을 그릴 시각도 이 시계로
const clock = {
  L: [], off: null, want: 0, last: -1, odd: 0,
  reset() { this.L.length = 0; this.last = -1; }, // 연결이 끊겼을 때 (서버를 다시 켰으면 시계도 처음부터 감)
  got(T) { // 새 소식이면 true, 뒤늦게 온 옛것이면 false
    if (T <= this.last) return false; this.last = T; const d = performance.now() - T;
    if (d - this.want < 1500) this.odd = 0; else if (++this.odd > 20) this.L.length = this.odd = 0; // (계속 1.5초 넘게 어긋나면 컴퓨터가 잠들었다 깬 것 → 새로 맞춤)
    this.L.push(d); if (this.L.length > 160) this.L.shift(); this.want = Math.min(...this.L);
    if (this.off === null || this.L.length < 20 || Math.abs(this.want - this.off) > 250) this.off = this.want; return true;
  },
  tick(dt) { if (this.off !== null) this.off += clamp(this.want - this.off, -50 * dt, 50 * dt); }, // 기준이 바뀌면 천천히 옮김 (남들이 한꺼번에 튀지 않게)
  of(t) { return this.off === null ? 0 : t - this.off; }, // 내 시계의 t는 서버 시계로 언제인지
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
// 겨눈 상대 발밑 표시
const spot = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.8, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false })); spot.visible = false; spot.renderOrder = 4; scene.add(spot);
// 내 두 손 (잡을 수 있을 때 앞으로 뻗음)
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
const me = { on: false, s: 0, x: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, st: 'run', cd: 0, tm: 0, dyaw: 0, dist: 0, spin: 0, spinTo: 0, spinCd: 0, bob: 0, tx: new Array(NODES).fill(0), tz: new Array(NODES).fill(0), y: 0, roll: 0, lean: 0, by: null, outAt: 0, tail: [], hid: false, want: 0, safe: false, hang: 0, score: 0 };
const frozen = () => !F || F.m === 'count' || F.m === 'over';
function onSpawn(m) { me.on = true; me.s = m.s; me.x = m.x; me.z = m.z; me.yaw = m.y; me.pitch = 0; me.vx = me.vz = 0; me.st = 'run'; me.cd = me.tm = me.spin = 0; me.by = null; straight(me.tx, me.tz, me.x, me.z, me.yaw); $('out').classList.remove('on'); nextAt = 0; }
// 내 자리 알리기. '지난번에서 얼마 지났나'가 아니라 정해 둔 시각표(nextAt)대로 → 화면이 초당 30 · 45 · 90번 그려지는 폰도 똑같은 횟수로 보냄. 덮치는 중에는 그릴 때마다
let nextAt = 0, drawnAt = 0; // 다음에 보낼 시각 · 지금 화면(= 지금 내 자리)의 시각
const r2 = (v) => Math.round(v * 100) / 100, here = () => [r2(me.x), r2(me.z), Math.round(wrap(me.yaw) * 1000) / 1000, Math.round(clock.of(drawnAt))]; // [x, z, 방향, 잰 시각(서버 시계)]
function sendPos() {
  const t = drawnAt, net = me.st === 'fly' ? 14 : F ? F.net : 50; if (!me.on || me.st === 'out' || clock.off === null || t < nextAt - 4) return;
  const m = { t: 'p', a: [me.s, ...here()] }; if (me.st === 'fly') { m.d = me.leap; m.v = views(); } // (날아가는 중에는 어디서 시작했는지도: 'dash'보다 먼저 닿을 수 있음)
  if (sendFast(m)) { nextAt += net; if (nextAt < t) nextAt = t + net; } // (밀렸다고 몰아서 보내지 않음)
}
function views() { const v = []; for (const o of others.values()) if (o.on && o.st !== 4 && Math.hypot(o.x - me.x, o.z - me.z) < 16) v.push(o.id, Math.round(o.lag)); return v; } // 가까운 상대마다 얼마나 과거로 그리고 있는지 → 서버가 내 화면에 보이던 자리로 판정
function press() { me.want = performance.now() + EARLY; tryDash(); } // 누르면 바로 덮침
function tryDash() { if (!me.want || performance.now() > me.want) { me.want = 0; return; } if (me.st === 'run' && me.cd <= 0 && me.on && !frozen()) { me.want = 0; launch(); } }
function launch() {
  const t = target(); me.dyaw = me.yaw; if (t.turn) { me.dyaw = wrap(me.yaw + t.turn); me.yaw = me.dyaw; }
  me.dist = P.DASH; me.st = 'fly'; nextAt = 0; const a = here(); me.leap = [a[3], a[0], a[1], a[2]]; send({ t: 'dash', s: me.s, d: me.leap, v: views() }); sfx.pounce(); vibe(20);
}
function touchDown(why) { send({ t: 'land', s: me.s, k: why, n: me.leap[0], a: here(), v: views() }); me.st = 'slide'; me.tm = SLIDE; me.why = why; } // (마지막 자리도 같이: 날아가는 중의 자리가 빠졌어도 판정은 그대로)
function tumble(sec) { if (me.st === 'out') return; me.st = 'down'; me.tm = sec; }
function spinBack() { if (me.spinCd > 0 || me.spin > 0 || frozen() || me.st !== 'run') return; me.spin = P.SPIN; me.spinCd = P.SPIN_CD; sfx.spin(); coach.did('spin'); }
const tmp = [0, 0, 0];
function moveMe(dt) {
  if (me.cd > 0) me.cd -= dt; if (me.spinCd > 0) me.spinCd -= dt;
  if (me.spin > 0) { const d = Math.min(dt, me.spin); me.yaw = wrap(me.yaw + Math.PI * d / P.SPIN); me.spin -= dt; }
  if (me.st === 'out' || !world) return;
  const m = world.map, fz = frozen();
  if (fz && me.st !== 'run') me.st = 'run';
  if (me.st === 'fly') {
    const d = Math.min(P.FLY_V * dt, me.dist), x = me.x, z = me.z; solid(m, x + Math.sin(me.dyaw) * d, z + Math.cos(me.dyaw) * d, P.R, true, tmp);
    me.x = tmp[0]; me.z = tmp[1]; me.dist -= d; me.vx = Math.sin(me.dyaw) * 9; me.vz = Math.cos(me.dyaw) * 9;
    if (tmp[2] && Math.hypot(me.x - x, me.z - z) < d * 0.5) { touchDown('wall'); sfx.bonk(); } else if (me.dist <= 1e-6) touchDown('miss');
    return;
  }
  if (me.st === 'slide') { me.tm -= dt; if (me.tm <= 0) { tumble(P.DOWN - SLIDE); sfx.miss(); vibe(40); } }
  if (me.st === 'down') { me.tm -= dt; if (me.tm <= 0) { me.st = 'run'; me.cd = P.CD; } }
  if (me.want) { tryDash(); if (me.st === 'fly') return; }
  let fx = 0, fz2 = 0; const go = !fz && me.st === 'run', sl = me.st === 'slide' || me.st === 'down';
  if (go) {
    let x = input.x, y = input.y; const q = Math.hypot(x, y); if (q > 1) { x /= q; y /= q; }
    const v = P.V, f = y * v * (y < 0 ? P.BACK : 1), s = x * v * P.SIDE, sy = Math.sin(me.yaw), cy = Math.cos(me.yaw); fx = sy * f - cy * s; fz2 = cy * f + sy * s;
  }
  const dx = fx - me.vx, dz = fz2 - me.vz, d = Math.hypot(dx, dz), a = (sl ? 16 : P.ACC) * dt, k = d > a ? a / d : 1; me.vx += dx * k; me.vz += dz * k;
  solid(m, me.x + me.vx * dt, me.z + me.vz * dt, P.R, false, tmp); const mv = Math.hypot(tmp[0] - me.x, tmp[1] - me.z); me.x = tmp[0]; me.z = tmp[1];
  if (go) { const b = Math.floor(me.bob / Math.PI); me.bob += mv * 1.75; coach.did('move', mv); if (Math.floor(me.bob / Math.PI) !== b) sfx.from(0.5).step(); }
}
// 지금 누르면 어떻게 되나: get(잡음) · block(앞모습이라 막힘) · null. 조금 빗나갔으면 turn만큼 맞춰 줌
function target() {
  const far = P.DASH, m = world.map; let best = null, bt = P.ASSIST, turn = 0, blocked = null;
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
    if (shield && bodyHit && clear(m, me.x, me.z, o.x, o.z, 0.2, true)) blocked = o;
  }
  return { k: best ? 'get' : blocked ? 'block' : null, o: best || blocked, turn };
}

// ---------- 다른 사람 ----------
const others = new Map();
function makeOther(id) {
  const p = people.get(id) || { name: '?', color: '#888888' }, av = makeCharacter({ name: p.name }, p.color), lb = label(p.name, p.color); scene.add(av.group); scene.add(lb);
  return { id, av, lb, name: p.name, color: p.color, S: [], life: 0, ages: [], want: 60, lag: 0, cx: 0, cz: 0, cy: 0, on: false, x: 0, z: 0, yaw: 0, st: 0, bit: 0, n: 3, tx: new Array(NODES).fill(0), tz: new Array(NODES).fill(0), step: 0, safe: false, ghost: false, sp: 0 };
}
function dropOther(id) { const o = others.get(id); if (!o) return; scene.remove(o.av.group, o.lb); o.av.mat.dispose(); o.lb.material.map.dispose(); o.lb.material.dispose(); others.delete(id); }
function onFrame(m) {
  if (clock.last < 0) for (const o of others.values()) o.S.length = 0; // (새로 연결됨)
  if (!clock.got(m.T)) return; F = m; if (!my) return; const now = clock.of(performance.now());
  for (const a of m.f) { // (a의 뜻은 server.js의 out)
    if (a[0] === my.id) { me.tail = a[8]; me.score = a[7]; me.hang = a[6]; me.hid = !!(a[5] & 1); me.safe = !!(a[5] & 2); if (a[4] === 4 && a[10] === me.s && me.st !== 'out' && me.on) { /* (다시 태어난 뒤에 온 지난번 소식이 아니면) */ me.st = 'out'; me.outAt = performance.now(); } continue; }
    let o = others.get(a[0]); if (!o) { if (!people.has(a[0])) continue; o = makeOther(a[0]); others.set(a[0], o); }
    if (o.life !== a[10]) { o.life = a[10]; o.S.length = 0; o.cx = o.cz = o.cy = 0; o.on = false; } // (새로 태어났으면 옛 자리에서 미끄러져 오지 않게)
    arrive(o, [m.T - a[9], a[1], a[2], a[3], a[4], a[5]], now); o.tail = a[8]; o.score = a[7]; o.seen = m.T;
  }
  for (const [id, o] of others) if (o.seen !== m.T) dropOther(id);
  hud();
}
// 새 자리 s = [잰 시각, x, z, 방향, 상태, 비트]를 넣음. 자리를 '온 때'가 아니라 '잰 때'에 놓으므로 들쭉날쭉 와도 고르게 움직임. now = 지금 서버 시각
function arrive(o, s, now) {
  const S = o.S, last = S[S.length - 1]; if (last && s[0] <= last[0]) { if (s[0] === last[0]) { last[4] = s[4]; last[5] = s[5]; } return; } // 이미 받은 자리 (상태만 바뀌었을 수 있음)
  if (last && now - last[0] < 2000) { // 새것이 오기 직전까지 가진 것이 얼마나 묵어 있었나 → 이 사람을 얼마나 과거로 그릴지
    o.ages.push(now - last[0]); if (o.ages.length > AGES) o.ages.shift(); o.want = o.ages.slice().sort((a, b) => a - b)[Math.floor(o.ages.length * AGE_Q)];
  }
  const t = now - o.lag, fix = last && o.on && t > last[0], a = fix && spotAt(S, t); S.push(s); if (S.length > 24) S.shift();
  if (fix) { const b = spotAt(S, t); o.cx += a[0] - b[0]; o.cz += a[1] - b[1]; o.cy += wrap(a[2] - b[2]); if (Math.hypot(o.cx, o.cz) > 3) o.cx = o.cz = 0; } // 이어 그리던 자리와 실제 자리의 차이는 한 번에 옮기지 않고 서서히 줄임 (너무 멀면 그냥 옮김)
}
function spotAt(S, t) { // 그 시각의 자리 [x, z, 방향, 그때의 기록]. 가장 새 자리보다 뒤면 마지막 속도로 잠깐 더
  let i = S.length - 1; while (i > 0 && S[i][0] > t) i--; const a = S[i], b = S[i + 1], p = S[i - 1];
  if (b) { const k = clamp((t - a[0]) / (b[0] - a[0]), 0, 1); return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + wrap(b[3] - a[3]) * k, a]; }
  if (!p || a[4] > 2) return [a[1], a[2], a[3], a];
  const q = ahead(world.map, a[1], a[2], a[1] - p[1], a[2] - p[2], a[0] - p[0], t - a[0], a[4] === 2, []); return [q[0], q[1], a[3] + clamp(wrap(a[3] - p[3]) * q[2], -0.5, 0.5), a];
}
function sample(o, now, dt) { // 지금 화면에 그릴 자리
  if (!o.S.length) return false; const want = clamp(o.want, LAG_MIN, LAG_MAX); o.lag = o.lag ? o.lag + clamp(want - o.lag, -60 * dt, 200 * dt) : want; // (늘릴 때는 빨리, 줄일 때는 천천히)
  const q = Math.exp(-dt / FIX), [x0, z0, y0, a] = spotAt(o.S, now - o.lag); o.cx *= q; o.cz *= q; o.cy *= q; const x = x0 + o.cx, z = z0 + o.cz, y = y0 + o.cy;
  const jump = o.on && Math.hypot(x - o.x, z - o.z) > 3; o.mv = o.on && !jump ? Math.hypot(x - o.x, z - o.z) : 0; o.x = x; o.z = z; o.yaw = wrap(y);
  if (!o.on || jump || (o.st === 4 && a[4] !== 4)) straight(o.tx, o.tz, x, z, o.yaw);
  o.st = a[4]; o.bit = a[5]; o.safe = !!(a[5] & 2); o.on = true; return true;
}
let threat = false, threatAt = 0, dangerT = -9, aimAt = { k: null, o: null, turn: 0 };
const GOLD = new THREE.Color('#fff06a'), glows = Array.from({ length: NODES }, () => new THREE.Color()), glow = (i, c, T) => glows[i].set(c).lerp(GOLD, 0.55 + 0.45 * Math.sin(T * 13));
const kind = () => (state && state.kind) || 'hunt';
function drawOthers(dt, T) {
  const now = clock.of(drawnAt), x2 = F && F.k > 1; let danger = false; tails.begin(); shadows.begin();
  for (const o of others.values()) {
    if (!sample(o, now, dt)) continue;
    const tn = (o.tail || []).length; o.n = 3 + tn; drag(o.tx, o.tz, o.n, o.x, o.z, o.yaw);
    const dx = o.x - me.x, dz = o.z - me.z, d = Math.hypot(dx, dz), out = o.st === 4, shown = tn >= P.SHOW, hid = !!(o.bit & 1) && d > 2.8; o.ghost = hid && !shown;
    o.av.group.visible = !out && !(hid && !shown) && (d > 0.8 || me.st === 'out'); /* (코앞에서는 얼굴 속이 보이지 않게) */ o.lb.visible = !out && (shown || (!hid && d < 26));
    if (!out) {
      o.av.group.position.set(o.x, 0, o.z); o.av.group.rotation.y = o.yaw + Math.PI; o.av.animate(dt, o.mv, o.st, d > 15); o.av.mat.emissive.setScalar(o.safe ? 0.35 + 0.25 * Math.sin(T * 14) : 0);
      if (!hid) shadows.add(o.x, 0, o.z);
      const s = 0.62 + d * 0.052; o.lb.position.set(o.x, 2.05 + d * 0.012 + (o.st === 2 ? 0.3 : 0), o.z); o.lb.scale.set(s * 2.4, s * 0.5, 1); o.lb.userData.set(worth(kind(), tn) * (F ? F.k : 1), x2); if (o.lb.material.depthTest === shown) o.lb.material.depthTest = !shown;
      const hot = aimAt.k === 'get' && aimAt.o === o, cols = hot ? o.tail.map((id, i) => glow(i + 1, colorOf(id), T)) : o.tail.map(colorOf); tailOut(o, hid && !shown, hot ? glow(0, o.color, T) : o.color, cols, T, o.st === 2 ? 0.3 : 0); // (잡을 수 있는 꼬리는 금빛으로 반짝임)
      for (const b of world.bushes) if (Math.hypot(b.x - o.x, b.z - o.z) < b.r + 0.3 && o.mv > 0.01) b.want = 1;
      o.step += o.mv; if (o.step > 1.9) { o.step = 0; if (d < 9 && o.st === 0) sfx.from(1.5 * (1 - d / 9), panOf(dx, dz)).step(); }
      // 뒤에서 나를 보고 있는 사람 (가깝고 사이가 트여 있을 때)
      const back = -(dx * Math.sin(me.yaw) + dz * Math.cos(me.yaw)) / (d || 1), face = -(dx * Math.sin(o.yaw) + dz * Math.cos(o.yaw)) / (d || 1);
      if ((o.st === 0 || o.st === 2) && o.id > 0 && d < BEHIND && back > 0.2 && face > 0.92 && me.st !== 'out' && !me.safe && F.m !== 'over' && clear(world.map, me.x, me.z, o.x, o.z, 0, true)) danger = true;
    }
  }
  const alive = me.on && me.st !== 'out'; if (alive) { drag(me.tx, me.tz, 3 + me.tail.length, me.x, me.z, me.yaw); tails.add(me.tx, me.tz, 3 + me.tail.length, my.color, me.tail.map(colorOf), T, me.st === 'fly' ? 0.3 : 0); }
  tails.end(); shadows.end();
  if (danger && !threat && T - threatAt > 1.6) { threatAt = T; sfx.danger(); vibe([30, 60, 30]); } threat = danger; if (danger) dangerT = T; const warn = T - dangerT < 0.35; $('mirror').classList.toggle('danger', warn); $('spin').classList.toggle('now', warn && me.spinCd <= 0); // (깜빡거리지 않게 조금 이어 줌)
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
    if (e.by === my.id) { if (me.st !== 'out') me.st = 'run'; me.cd = P.CD; me.vx *= 0.5; me.vz *= 0.5; sfx.steal(e.n); flash('#ffd23a'); vibe([40, 30, 70]); coach.did('steal'); toast(kind() === 'nest' ? `꼬리 ${e.n}개!<small>둥지에 걸면 점수가 돼요</small>` : `+${e.pts}점!<small>${e.x2 ? '두 배! ' : ''}${esc(nameOf(e.id))}의 꼬리${e.n > 1 ? ' ' + e.n + '개를 한꺼번에' : ''}</small>`, '#ffd23a', e.n > 2 ? 1700 : 1300); }
    else if (mine) { me.st = 'out'; me.outAt = performance.now(); me.by = e.by; me.want = 0; sfx.lost(); flash('#ff3d5a'); vibe([220]); $('out').innerHTML = ''; $('out').classList.add('on'); }
    else heard(e.x, e.z).steal(e.n);
    if (F && F.m === 'play' && (e.n >= 3 || mine || e.by === my.id)) feed(`${tag(e.by)} → ${tag(e.id)} ${e.pts ? `<b style="color:var(--gold)">+${e.pts}</b>` : `꼬리 ${e.n}개`}`);
  } else if (e.k === 'hang') {
    if (world) { for (const c of e.tail) world.hang(colorOf(c)); bits.puff(0, 0, '#ffd23a', 8 + e.n, 3); }
    if (mine) { sfx.hang(e.n); flash('#ffffff'); vibe([30, 30, 30, 30, 90]); toast(`+${e.pts}점!${e.x2 ? '<small>두 배!</small>' : ''}`, '#ffd23a', 1500); } else sfx.from(0.35).hang(e.n);
    if (F && F.m === 'play' && e.n >= 3) feed(`${tag(e.id)} 둥지에 ${e.n}개 <b style="color:var(--gold)">+${e.pts}</b>`);
  } else if (e.k === 'block' || e.k === 'clash') {
    if (world) bits.puff(e.x, e.z, '#ffe27a', 9, 4, 1.2);
    if (mine) { tumble(P.DOWN_BLOCK); me.vx = -Math.sin(me.dyaw) * 7; me.vz = -Math.cos(me.dyaw) * 7; sfx.guard(); vibe(90); toast(e.k === 'clash' ? '쿵! 정면충돌' : '막혔어요!<small>앞에서는 못 뺏어요 · 뒤로 돌아가세요</small>', '#ff9aa8'); }
    else if (e.by === my.id) { sfx.guard(); flash('#9fe0ff'); vibe([20, 20, 60]); toast(`막았다!<small>${esc(nameOf(e.id))}의 꼬리가 비었어요</small>`, '#9fe0ff'); }
    else heard(e.x, e.z).bonk();
  } else if (e.k === 'miss' || e.k === 'wall') { if (!mine) heard(e.x, e.z).miss(); else if (me.st === 'fly') tumble(P.DOWN); }
  else if (e.k === 'pounce') { const o = others.get(e.id); if (o) heard(o.x, o.z).pounce(); }
  else if (e.k === 'lead') { feed(`새 1등 ${tag(e.id)}`); if (mine) { sfx.lead(); toast('1등!', '#ffd23a'); } }
  else if (e.k === 'go') { toast('출발!', '#fff', 800); sfx.beep(true); }
  else if (e.k === 'last') { toast('마지막 30초!<small>점수가 두 배</small>', '#ffd23a', 2200); sfx.last(); vibe([60, 60, 60]); }
  else if (e.k === 'over') { sfx.end(); $('out').classList.remove('on'); resetInput(); }
}
function onState(m) {
  const was = state && state.mode; state = m; people.clear(); for (const [id, c] of m.gone) colors.set(id, c); for (const p of m.players.concat(m.dummies)) { people.set(p.id, p); colors.set(p.id, p.color); }
  for (const [id, o] of others) { const p = people.get(id); if (!p || p.name !== o.name || p.color !== o.color) dropOther(id); } // (이름 · 색이 바뀌면 다시 만듦)
  const k = JSON.stringify(m.map); if (k !== mapKey) { mapKey = k; if (world) world.dispose(); world = buildWorld(scene, m.map, { far: true }); }
  world.setNest(m.kind === 'nest'); if (was !== m.mode && (m.mode === 'lobby' || m.mode === 'count')) world.clearHung();
  const over = m.mode === 'over' && m.last; $('over').classList.toggle('on', !!over); if (over && document.pointerLockElement) document.exitPointerLock();
  if (over) {
    const L = m.last, mine = L.rows.find((r) => my && r.id === my.id), win = mine && mine.rank === 1;
    $('overIn').innerHTML = `<small>${win ? '우승' : `${esc(L.winner)} 우승`}</small><h2 style="color:${win ? 'var(--gold)' : '#fff'}">${win ? '1위!' : mine ? mine.rank + '위' : '경기 끝'}</h2>` + (mine ? `<p>${mine.score}점 · 뺏은 꼬리 ${mine.steals}개 · 뺏긴 횟수 ${mine.lost}번</p>` : '')
      + L.rows.map((r) => `<div class="r${my && r.id === my.id ? ' me' : ''}"><u>${r.rank}</u><i class="blob" style="background:${r.color}"></i><span class="nm">${esc(r.name)}</span><span class="d">꼬리 ${r.steals}</span><span class="p">${r.score}점</span></div>`).join('');
  }
  $('lobby').classList.toggle('on', m.mode === 'lobby'); coach.paint();
}

// ---------- 대기실 첫걸음: 한 가지씩 해 보면 다음으로 넘어감. 한 번 끝내면 다음부터는 안 나옴 (설정에서 다시 볼 수 있음) ----------
const coach = {
  steps: [
    { k: 'move', need: 5, el: 'base', t: PC ? '<b>W A S D</b>로 뛰어 보세요' : '<b>왼쪽 엄지</b>로 뛰어 보세요' },
    { k: 'look', need: 2.2, el: null, t: PC ? '<b>마우스</b>로 둘러보세요' : '<b>오른쪽</b>을 밀어 둘러보세요' },
    { k: 'steal', need: 1, el: 'dash', t: `연습 인형 <b>뒤로</b> 가서 조준점이 <b>노래지면</b> ${PC ? '클릭' : '덮치기'}!` },
    { k: 'spin', need: 1, el: 'spin', t: PC ? '<b>Q</b>를 누르면 휙 뒤돌아요. 뒤를 지킬 때 써요' : '<b>뒤돌기</b>를 누르면 휙 돌아요. 뒤를 지킬 때 써요' },
  ],
  i: store.get('tail_coach') === '1' ? 4 : 0, n: 0, busy: false, // busy: 연습 중 (그동안은 백미러 자리에 안내를 띄움)
  did(k, v = 1) {
    const s = this.steps[this.i]; if (!s || s.k !== k || !state || state.mode !== 'lobby') return;
    this.n += v; if (this.n < s.need) return;
    this.i++; this.n = 0; sfx.ok(); vibe(25); if (this.i === this.steps.length) store.set('tail_coach', '1'); this.paint();
  },
  again() { this.i = this.n = 0; store.set('tail_coach', ''); this.paint(); },
  paint() {
    const on = state && state.mode === 'lobby', s = on ? this.steps[this.i] : null; this.busy = !!s; root.classList.toggle('coach', !!s); for (const q of this.steps) if (q.el) $(q.el).classList.toggle('hint', !!s && s === q);
    if (!on) return; const goal = state.kind === 'nest' ? '꼬리를 뺏어 <b>둥지</b>에 걸면 점수예요' : '꼬리를 <b>많이 뺏은</b> 사람이 이겨요';
    $('lobby').innerHTML = s ? `<div class="dots">${this.steps.map((_, i) => `<i class="${i < this.i ? 'done' : i === this.i ? 'now' : ''}">${i < this.i ? '✓' : i + 1}</i>`).join('')}</div>${s.t}` : `${goal}<br><small>${state.players.length}명 모였어요 · 시작할 때까지 연습 인형으로 몸을 풀어요</small>`;
  },
};

// ---------- 글자 ----------
let hudKey = '', tailKey = '', countN = 0;
function hud() {
  const m = F.m, last = F.k > 1, sec = Math.ceil(m === 'count' ? -F.c : F.left), rk = 1 + F.f.filter((a) => a[7] > me.score).length, k = [m, sec, me.score, rk, last].join('|');
  if (k !== hudKey) {
    hudKey = k; $('clock').textContent = m === 'lobby' ? '대기' : m === 'count' ? '준비' : Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); $('info').classList.toggle('last', last);
    $('score').innerHTML = `${me.score}점${m === 'play' && me.score ? ` <small>${rk}위</small>` : ''}`;
    if (m === 'count') { if (sec !== countN && sec > 0) { countN = sec; toast(`<u>${sec}</u><small>${kind() === 'nest' ? '뒤에서 덮쳐 뺏은 꼬리를 가운데 둥지에 걸어요' : '뒤에서 덮쳐 꼬리를 많이 뺏으면 이겨요'}</small>`, '#fff', 980); sfx.beep(false); } } else countN = 0;
    if (m === 'play' && sec <= 5 && sec > 0) sfx.tick();
  }
  const n = me.tail.length, t = n + '|' + last + kind(); if (t !== tailKey) { tailKey = t; const see = n >= P.SHOW ? ' · 모두에게 보여요!' : ''; $('tailT').innerHTML = kind() === 'nest' ? (n ? `꼬리 ${n}개 · 둥지에 걸면 <b>+${pay(n) * F.k}점</b>${see}` : '꼬리를 뺏어 둥지로 가져가세요') : n ? `꼬리 ${n}개 · 뺏기면 상대가 <b>+${(n + 1) * F.k}점</b>${see}` : ''; $('tails').style.display = kind() === 'nest' || n ? '' : 'none'; $('tails').classList.toggle('x2', last); }
  $('hang').style.width = me.hang * 100 + '%';
}
const V = new THREE.Vector3(); let crossKey = '', btnKey = '';
function hudFrame(t) {
  // 조준점: 늘 켜져 있음. 금색 = 지금 누르면 뺏음, 빨강 = 앞모습이라 막힘
  const ready = me.on && me.st === 'run' && me.cd <= 0 && world && !frozen(), was = aimAt.k; aimAt = ready ? target() : { k: null, o: null, turn: 0 };
  if (aimAt.k === 'get' && was !== 'get') { sfx.lock(); vibe(12); }
  if (aimAt.k !== crossKey) { crossKey = aimAt.k; const c = $('cross'); c.classList.toggle('get', aimAt.k === 'get'); c.classList.toggle('block', aimAt.k === 'block'); $('crossT').textContent = aimAt.k === 'get' ? '지금!' : aimAt.k === 'block' ? '앞은 막혀요' : ''; $('dash').classList.toggle('now', aimAt.k === 'get'); }
  $('cross').style.display = me.st === 'out' || me.st === 'down' ? 'none' : '';
  spot.visible = !!aimAt.o; if (aimAt.o) { spot.position.set(aimAt.o.x, 0.07, aimAt.o.z); spot.scale.setScalar(1.1 + 0.1 * Math.sin(t / 90)); spot.material.color.set(aimAt.k === 'get' ? '#ffd23a' : '#ff3d5a'); }
  // 버튼
  const cool = me.st === 'down' || me.st === 'slide' || me.cd > 0, h = me.cd > 0 ? 1 - me.cd / P.CD : 0, T = me.st === 'down' ? '으악' : '덮치기', bk = [cool, Math.round(h * 20), T, Math.round(Math.max(0, me.spinCd) * 10)].join();
  if (bk !== btnKey) { btnKey = bk; const b = $('dash'); b.classList.toggle('cool', cool); b.firstElementChild.style.height = h * 100 + '%'; if ($('dashT').innerHTML !== T) $('dashT').innerHTML = T; const s = $('spin'); s.classList.toggle('cool', me.spinCd > 0); s.firstElementChild.style.height = (me.spinCd > 0 ? (1 - me.spinCd / P.SPIN_CD) * 100 : 0) + '%'; }
  // 둥지 쪽 알림: 보이면 그 자리에, 안 보이면 화면 가장자리에
  const el = $('nest'), d = Math.hypot(me.x, me.z), show = kind() === 'nest' && me.on && me.st !== 'out' && F && F.m !== 'over' && F.m !== 'lobby' && d > P.NEST_R + 0.5; el.style.display = show ? '' : 'none';
  if (show) {
    V.set(0, 3.4, 0).project(camera); const front = V.z < 1 && Math.abs(V.x) < 0.8, a = wrap(Math.atan2(-me.x, -me.z) - me.yaw), n = me.tail.length; let x = front ? (V.x + 1) / 2 * gw : a > 0 ? gw * 0.1 + 60 : gw * 0.9 - 60, y = front ? clamp((1 - V.y) / 2 * gh, 84 + safeT, gh * 0.6) : gh * 0.36;
    el.classList.toggle('go', n > 0); const s = `${!front && a > 0 ? '◀ ' : ''}둥지 ${Math.round(d)}m${!front && a <= 0 ? ' ▶' : ''}`; if (el.textContent !== s) el.textContent = s; el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`;
  }
  $('hid').classList.toggle('on', me.hid && me.st !== 'out'); root.classList.toggle('dead', me.st === 'out');
  if (me.st === 'out' && F && F.m !== 'over') $('out').innerHTML = `${me.by ? tag(me.by) + '에게 ' : ''}뺏겼어요!<small>${Math.max(0, P.RESPAWN - (t - me.outAt) / 1000).toFixed(1)}초 뒤 다시 시작</small>`;
}

// ---------- 카메라 ----------
let fov = FOV, eye = P.EYE, swayX = 0, swayY = 0, kx = 0, kz = 0, ky = 0;
function placeCamera(dt, T) {
  const want = me.st === 'fly' ? FOV_FLY : FOV, e = 1 - Math.exp(-12 * dt); fov = lerp(fov, want, me.st === 'fly' ? 1 - Math.exp(-22 * dt) : e);
  const killer = me.st === 'out' ? others.get(me.by) : null;
  if (me.st === 'out') { // 뺏은 사람을 뒤에서 보여 줌
    const o = killer && killer.on ? killer : { x: 0, z: 0, yaw: me.yaw }, m = world.map; solid(m, o.x - Math.sin(o.yaw) * 3.2, o.z - Math.cos(o.yaw) * 3.2, 0.3, false, tmp); const s = 1 - Math.exp(-7 * dt); kx = lerp(kx, tmp[0], s); kz = lerp(kz, tmp[1], s); ky = lerp(ky, killer ? 2.5 : 7, s);
    camera.position.set(kx, ky, kz); camera.lookAt(o.x, 1.1, o.z); hands.visible = false; camera.fov = lerp(camera.fov, 62, s); camera.updateProjectionMatrix(); return;
  }
  kx = me.x; kz = me.z; ky = eye;
  const down = me.st === 'down', run = Math.min(1, Math.hypot(me.vx, me.vz) / P.V), up = down && me.tm < 0.35;
  eye = lerp(eye, down && !up ? 0.45 : me.st === 'fly' ? 1.15 : P.EYE, e); me.roll = lerp(me.roll, down && !up ? 0.55 : 0, e); me.lean = lerp(me.lean, down && !up ? -0.12 : 0, e);
  const b = me.st === 'run' ? run : 0; camera.position.set(me.x, eye + Math.abs(Math.sin(me.bob)) * 0.055 * b, me.z); camera.rotation.set(me.pitch + me.lean, me.yaw + Math.PI, me.roll + Math.sin(me.bob) * 0.006 * b);
  camera.fov = fov; camera.updateProjectionMatrix();
  rear.position.set(me.x, 1.62, me.z); rear.rotation.set(-0.1, me.yaw, 0);
  // 손: 잡을 수 있으면 저절로 앞으로 올라옴
  hands.visible = true; const aim = aimAt.k === 'get' ? 1 : 0, fly = me.st === 'fly' || me.st === 'slide' ? 1 : 0; swayX = lerp(swayX, aim, e); swayY = lerp(swayY, fly, 1 - Math.exp(-24 * dt));
  for (const { g, s } of hand) { const w = Math.sin(me.bob + (s > 0 ? 0 : Math.PI)) * 0.03 * b * (1 - swayX), z = Math.sin(T * 9 + s) * 0.012 * swayX; g.position.set(s * (0.3 - swayX * 0.08 - swayY * 0.1), -0.33 + swayX * 0.12 + swayY * 0.16 + w + z, -0.52 - swayX * 0.1 - swayY * 0.28); g.rotation.set(0.25 - swayX * 0.1, s * 0.22, 0); }
}

// ---------- 매 화면 ----------
let lastT = performance.now();
function frame(now) {
  requestAnimationFrame(frame); if (!my || !world || !F) { lastT = now; return; } if (window.__hold) return;
  const ms = now - lastT; lastT = now; tune(ms, now); draw(Math.min(0.05, ms / 1000), now / 1000);
}
function draw(dt, T) {
  drawnAt = T * 1000; clock.tick(dt); keyMove(); moveMe(dt); sendPos();
  let inside = -1; world.map.bushes.forEach((b, i) => { if (Math.hypot(b.x - me.x, b.z - me.z) < b.r + 0.15) { inside = i; if (Math.hypot(me.vx, me.vz) > 1) world.bushes[i].want = 1; } }); if (me.st === 'out') inside = -1;
  drawOthers(dt, T); world.update(dt, T, F.k > 1, inside, Math.hypot(me.x, me.z)); bits.update(dt); placeCamera(dt, T); hudFrame(performance.now());
  const mir = mirrorOn && !coach.busy && me.st !== 'out' && F.m !== 'over'; $('mirror').classList.toggle('off', !mir);
  if (mir && (mirN++ & 1) === 0) { const h = hands.visible, s = spot.visible; hands.visible = spot.visible = false; renderer.setRenderTarget(mirRT); renderer.clear(); renderer.render(scene, rear); renderer.setRenderTarget(null); hands.visible = h; spot.visible = s; }
  renderer.clear(); renderer.render(scene, camera); if (mir) renderer.render(over, ortho);
}

// ---------- 조작: 왼쪽 엄지 = 스틱, 오른쪽 엄지 = 둘러보기, 덮치기 버튼은 누르는 순간 바로 덮치고, 누른 채 밀면 둘러보기 ----------
const input = { x: 0, y: 0 }, looks = new Map(), keys = {}; let stick = null, sens = Number(store.get('tail_sens')) || 1, kb = false;
const swap = () => root.classList.contains('swap');
function local(e) { return rotated ? { x: e.clientY, y: innerWidth - e.clientX } : { x: e.clientX, y: e.clientY }; } // 화면 좌표 → 게임 화면 안의 좌표
function placeStick(x, y, dx, dy) { const b = $('base').style; b.left = x + 'px'; b.top = y + 'px'; $('knob').style.transform = `translate(${dx}px,${dy}px)`; }
function restStick() { if (!stick) placeStick(swap() ? gw - 106 : 106, gh - 100, 0, 0); }
function look(dx, dy, k) { if (me.st === 'out') return; const z = k * sens; coach.did('look', Math.abs(dx * z)); me.yaw = wrap(me.yaw - dx * z); me.pitch = clamp(me.pitch - dy * z, -PITCH, PITCH); }
root.addEventListener('pointerdown', (e) => {
  sfx.on(); if (e.target.closest('.cover') || e.target.closest('button')) return; e.preventDefault();
  if (PC && e.pointerType === 'mouse') { if (document.pointerLockElement === root) { if (e.button === 0) press(); else spinBack(); } else if (root.requestPointerLock) { const r = root.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } return; }
  const p = local(e); try { root.setPointerCapture(e.pointerId); } catch { /* 일부 브라우저 */ }
  if (e.target.closest('#spin')) { spinBack(); looks.set(e.pointerId, { x: p.x, y: p.y }); return; }
  if (e.target.closest('#dash')) { looks.set(e.pointerId, { x: p.x, y: p.y }); press(); return; }
  if (!stick && (swap() ? p.x > gw * 0.55 : p.x < gw * 0.45)) { stick = { id: e.pointerId, x: p.x, y: p.y }; placeStick(p.x, p.y, 0, 0); return; }
  looks.set(e.pointerId, { x: p.x, y: p.y });
});
root.addEventListener('pointermove', (e) => {
  const p = local(e); if (stick && e.pointerId === stick.id) { let dx = p.x - stick.x, dy = p.y - stick.y; const d = Math.hypot(dx, dy); if (d > STICK) { dx *= STICK / d; dy *= STICK / d; } const q = Math.hypot(dx, dy) / STICK, k = q < 0.12 ? 0 : 1; input.x = dx / STICK * k; input.y = -dy / STICK * k; placeStick(stick.x, stick.y, dx, dy); return; }
  const l = looks.get(e.pointerId); if (l) { look(p.x - l.x, p.y - l.y, LOOK); l.x = p.x; l.y = p.y; }
});
function up(e) { if (stick && e.pointerId === stick.id) { stick = null; input.x = input.y = 0; restStick(); return; } const l = looks.get(e.pointerId); if (l) looks.delete(e.pointerId); if (e.type === 'pointerup' && !e.target.closest('button')) fullOnce(); }
root.addEventListener('pointerup', up); root.addEventListener('pointercancel', up);
function resetInput() { stick = null; input.x = input.y = 0; looks.clear(); me.want = 0; for (const k in keys) keys[k] = false; restStick(); }
document.addEventListener('touchmove', (e) => { if (my && !(e.target.closest && e.target.closest('.card'))) e.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', (e) => e.preventDefault());
// 컴퓨터: 마우스로 둘러보고 왼쪽 버튼으로 덮치기, WASD, Q = 뒤돌기
document.addEventListener('mousemove', (e) => { if (document.pointerLockElement === root) look(e.movementX || 0, e.movementY || 0, MOUSE); });
document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement !== root) resetInput(); syncLock(); });
function syncLock() { $('lock').classList.toggle('on', PC && document.pointerLockElement !== root); }
if (PC) { root.classList.add('pc'); syncLock(); }
addEventListener('keydown', (e) => { if (!my || e.target === $('name')) return; if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) press(); return; } if (e.code === 'KeyQ' && !e.repeat) spinBack(); keys[e.code] = true; });
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', resetInput);
function keyMove() { const x = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0), y = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0); if (x || y) { input.x = x; input.y = y; kb = true; } else if (kb) { input.x = input.y = 0; kb = false; } }

// ---------- 설정 ----------
$('menuBtn').onclick = () => { resetInput(); $('menu').classList.add('on'); if (document.pointerLockElement) document.exitPointerLock(); };
$('menuX').onclick = () => $('menu').classList.remove('on');
$('coachBtn').onclick = () => { coach.again(); $('menu').classList.remove('on'); };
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

window.__tail = { me, others, input, clock, renderer, camera, draw, press, spinBack, look, target, coach, get aimAt() { return aimAt; }, get F() { return F; }, get world() { return world; }, get quality() { return quality; } }; // (화면 시험용)
layout(); connect(); requestAnimationFrame(frame);
