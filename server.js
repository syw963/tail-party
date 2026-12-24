// TAIL PARTY 서버: 뒤에서 덮쳐 꼬리를 뺏는 게임. 폰마다 1인칭 3D 화면으로 뛰고, 컴퓨터는 서버 겸 중계 화면.
// - 메인 화면(이 컴퓨터): http://localhost:PORT/host
// - 폰: http://<컴퓨터 주소>:PORT/
// - 내 움직임은 내 폰이 계산해서 자리를 알려 주고(그래야 조작이 바로 먹음), 꼬리를 잡았는지는 서버가 정함.
// - 숫자 · 맵은 public/rules.js, 판정 · 봇은 sim.js에 모여 있어요.
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { exec } = require('child_process');
const { WebSocketServer } = require('ws');
const qrcode = require('qrcode-generator');
const S = require('./sim.js');

const PUBLIC_DIR = path.join(__dirname, 'public');
let port = Number(process.env.PORT) || 3006;
const MAX_PLAYERS = 8;
const TICK_MS = 1000 / 60;
const OVER_MS = 25000;      // 결과 화면. 그 뒤 대기실로
const GONE_MS = 30000;      // 끊긴 폰을 이만큼 기다렸다가 뺌
const NET_STEPS = [[4, 33], [Infinity, 50]]; // 폰 수별로 자리를 주고받는 간격(ms). 와이파이는 보내는 '횟수'가 많으면 막혀서, 폰이 많으면 덜 자주
const NET_MS = Number(process.env.NET_MS) || 0; // (시험할 때만: NET_MS=33처럼 켜면 폰 수와 상관없이 이 간격)
const LEVELS = ['easy', 'normal', 'hard'], KINDS = S.R.KINDS; // 봇 실력 · 모드 (hunt 꼬리 사냥 · nest 둥지전)
const TIME = { min: 60, max: 600, step: 60 };                // 한 판 시간 (초)
const BOT_NAMES = ['번개', '도토리', '망고', '콩떡', '호떡', '감자', '치즈', '모찌', '쿠키', '두부', '라떼', '젤리', '만두', '누룽지'];
// 대기실 연습 인형. 하나는 꼬리를 더 달고 있어서 '머리 위 숫자 = 잡으면 받는 점수'를 바로 볼 수 있음
const DUMMIES = [{ id: -1, name: '연습 인형', color: '#ff8a1a', x: 4.2, z: 2.4, tail: [] }, { id: -2, name: '연습 인형', color: '#37c95a', x: -4.2, z: 2.4, tail: [] }, { id: -3, name: '연습 인형', color: '#a45cff', x: 0, z: -3.9, tail: [-1, -2] }];

const COLORS = ['#2f8bff', '#ff3d5a', '#37c95a', '#ffc21a', '#a45cff', '#ff8a1a', '#1fcfc4', '#ff6cc4'];

// ---------- 허브(party-hub) ----------
// 허브로 켜지면 HUB_URL이 넘어옴. 로그인은 허브에서 하고, 여기는 폰이 가져온 표(token)를 허브에 물어 누구인지 앎.
const HUB_URL = process.env.HUB_URL || null, HUB_PORT = Number(process.env.HUB_PORT) || 0, HUB_DIR = process.env.HUB_DIR || null;
function hubWho(token, cb) {
  if (!HUB_URL || typeof token !== 'string' || token.length < 10 || token.length > 100) return cb(null);
  let done = false; const fin = (v) => { if (!done) { done = true; cb(v); } };
  const req = http.get(HUB_URL + '/api/who?t=' + encodeURIComponent(token), (r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => { try { const j = JSON.parse(b); fin(typeof j.id === 'string' ? j.id : null); } catch { fin(null); } }); });
  req.on('error', () => fin(null)); req.setTimeout(3000, () => { req.destroy(); fin(null); });
}

// 빠른 길 (party-hub/link/server.js): 자리처럼 새것이 오면 옛것은 쓸모없는 것은 이 길로 → 하나가 사라져도 뒤의 것이 기다리지 않음. 허브 없이 켰으면 없음
const LINK = (() => { try { return require(path.join(HUB_DIR, 'link', 'server.js')); } catch { return null; } })();
// 폰에 판 모습을 보냄. 못 받고 있는 폰에는 건너뜀 (쌓이면 점점 더 늦어짐. 다음 것이 더 새것이라 괜찮음)
function fast(ws, s) { if (LINK) LINK.fast(ws, s); else if (ws.readyState === 1 && ws.bufferedAmount < 20000) ws.send(s); }

// ---------- 네트워크 주소 ----------
const isV4 = (a) => a.family === 'IPv4' || a.family === 4;
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces() || {})) for (const a of list || []) if (isV4(a) && !a.internal && !a.address.startsWith('169.254.')) out.push({ name, address: a.address });
  // 맥이 인터넷 공유로 와이파이를 직접 만들면 폰들은 bridge100(보통 192.168.2.1) 쪽에 있음 → 맨 앞. (192.168.64부터는 가상 컴퓨터가 쓰는 자리라 뺌)
  // 아이폰을 USB로 꽂은 쪽(172.20.10.x)은 다른 폰이 닿을 수 없으니 뒤로. 단, en0이면 맥이 아이폰 핫스팟에 붙은 것이라 그대로
  const rank = ({ name: n, address: a }) => (/^bridge1\d\d$/.test(n) && /^192\.168\.([2-9]|[1-5]\d|6[0-3])\./.test(a) ? 0 : n === 'en0' ? 1 : a.startsWith('172.20.10.') ? 4 : /^en\d+$/.test(n) ? 2 : /^(eth|wl)/.test(n) ? 3 : 5);
  return out.sort((a, b) => rank(a) - rank(b));
}
function joinUrl() {
  const lan = lanAddresses();
  return `http://${process.env.HOST_IP || (lan[0] && lan[0].address) || 'localhost'}:${HUB_PORT || port}/`; // (허브로 켰으면 QR은 허브 주소)
}
function isLocal(addr) {
  const a = String(addr || '').replace(/^::ffff:/, '');
  if (!a) return false;
  if (a === '127.0.0.1' || a === '::1') return true;
  for (const list of Object.values(os.networkInterfaces() || {})) for (const i of list || []) if (i.address === a) return true;
  return false;
}

// ---------- 사람 · 봇 ----------
// 사람도 봇도 참가자 목록에 똑같이 들어가요 (봇은 연결만 없음). 참가자 id = 판 위의 참가자 id.
const players = new Map(); // key(폰이 만든 비밀 값) → { key, id, name, color, ws, up, acct, bot, lostAt }
const world = S.createWorld();
const settings = { bots: 0, level: 'normal', time: 180, kind: 'hunt', x2: true };
S.addDummies(world, DUMMIES);
const hosts = new Set();
let nextId = 1;
let lastResult = null;      // 직전 경기 결과 (결과 화면 · 대기실에서 보여 줌)
let overAt = 0;             // 결과 화면이 끝나는 시각
const gone = new Map();     // 나간 사람의 색 (그 사람 꼬리를 아직 달고 다닐 수 있어서)
const byId = (id) => { for (const p of players.values()) if (p.id === id) return p; return null; };
const cleanName = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
const validKey = (k) => typeof k === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(k);
const humans = () => { let n = 0; for (const p of players.values()) if (!p.bot) n++; return n; };
function freeColor() { const used = new Set([...players.values()].map((p) => p.color)); return COLORS.find((c) => !used.has(c)) || COLORS[nextId % COLORS.length]; }
function send(ws, m) { if (ws && ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); }

function remove(p) { players.delete(p.key); gone.set(p.id, p.color); S.remove(world, p.id); }
// 봇 수 맞추기. 대기실에서는 고른 수대로, 경기 중에는 사람이 들어와 자리가 모자랄 때 빼기만 함
function syncBots() {
  const bots = [...players.values()].filter((p) => p.bot), lobby = world.mode === 'lobby';
  const want = Math.max(0, Math.min(settings.bots, MAX_PLAYERS - humans()));
  while (bots.length > (lobby ? want : MAX_PLAYERS - humans())) remove(bots.pop());
  while (lobby && bots.length < want) {
    const id = nextId++, used = new Set([...players.values()].map((p) => p.name)), free = BOT_NAMES.filter((n) => !used.has('🤖 ' + n));
    const b = { key: 'bot:' + id, id, name: '🤖 ' + free[Math.floor(Math.random() * free.length)], color: freeColor(), ws: null, up: true, acct: null, bot: true, lostAt: 0 };
    players.set(b.key, b); bots.push(b);
    S.add(world, id, { bot: settings.level });
  }
}
function dropPlayer(p) {
  remove(p);
  if (p.ws) { p.ws.player = null; send(p.ws, { t: 'you', id: null }); }
  if (world.mode !== 'lobby' && !humans()) return backToLobby(); // 사람이 다 나가면 대기실로
  syncBots(); pushAll();
}

// ---------- 진행 ----------
let lastReal = performance.now(), acc = 0;
function tick() {
  const now = performance.now(), ms = now - lastReal; lastReal = now;
  acc += Math.min(250, ms) / 1000; if (ms > 250) world.now += ms - 250; // (컴퓨터가 잠깐 멈췄다 돌아오면 판은 그만큼 쉬지만, 폰들이 맞춰 둔 시계는 어긋나지 않게)
  while (acc >= S.H) { acc -= S.H; S.step(world); }
  if (world.ev.length) { const l = world.ev; world.ev = []; events(l); }
  if (world.mode === 'over' && Date.now() >= overAt) backToLobby();
  frames(now);
}
const clock = () => world.now + acc * 1000 + performance.now() - lastReal; // 서버 시각 (ms). world.now는 1/60초씩 뛰므로 그 사이까지 셈
setInterval(tick, TICK_MS);

function prune() { for (const p of [...players.values()]) if (!p.bot && !p.up && Date.now() - p.lostAt > GONE_MS) { remove(p); console.log(`  - ${p.name} (연결 끊김)`); } }
function toLobby() { prune(); world.kind = settings.kind; S.toLobby(world); if (!world.list.some((f) => f.dummy)) S.addDummies(world, DUMMIES); syncBots(); }
function backToLobby() { toLobby(); gone.clear(); pushAll(); }
function startMatch() {
  if (world.mode !== 'lobby' && world.mode !== 'over') return;
  if (world.mode === 'over') toLobby(); // 결과 화면에서 '한 판 더'
  if (players.size < 2) return pushAll();
  lastResult = null; gone.clear();
  world.kind = settings.kind; world.x2 = settings.x2; S.startMatch(world, Number(process.env.MATCH_SEC) || settings.time); // (MATCH_SEC: 시험할 때만 짧게)
  console.log(`  경기 시작: ${world.list.length}명, ${settings.time / 60}분`);
  pushAll();
}
function finishMatch() {
  const rows = world.rows.map((r) => { const p = byId(r.id); return { id: r.id, name: p ? p.name : '?', color: p ? p.color : '#888888', bot: !!(p && p.bot), score: r.score, steals: r.steals, best: r.best, lost: r.lost, blocks: r.blocks, rank: r.rank }; });
  const top = rows.filter((r) => r.rank === 1);
  lastResult = { winner: top.map((r) => r.name).join(' · '), color: top[0] ? top[0].color : '#ffffff', rows };
  overAt = Date.now() + OVER_MS;
  console.log(`  경기 끝: ${lastResult.winner} 우승 (${top[0] ? top[0].score : 0}점)`);
}
// 판에서 일어난 일을 모든 화면에 알림 (소리 · 연출은 화면마다 알아서). 태어난 자리는 그 폰에만
function events(list) {
  const all = [];
  for (const e of list) {
    if (e.k === 'spawn') { const p = byId(e.id); if (p && p.ws) send(p.ws, { t: 'spawn', s: e.s, x: r2(e.x), z: r2(e.z), y: r2(e.yaw) }); continue; }
    if (e.x !== undefined) { e.x = r2(e.x); e.z = r2(e.z); }
    all.push(e);
    if (e.k === 'over') { finishMatch(); pushAll(); } else if (e.k === 'go' || e.k === 'count') pushAll();
  }
  if (all.length) everyone(JSON.stringify({ t: 'ev', e: all }));
}
function everyone(s) { for (const ws of hosts) send(ws, s); for (const p of players.values()) if (p.ws) send(p.ws, s); }

// ---------- 화면에 보낼 것 ----------
const r2 = (v) => Math.round(v * 100) / 100, ST = { run: 0, fly: 2, down: 3, out: 4 };
// 한 명: [id, x, z, 방향, 상태, 비트(1 숨음 · 2 무적), 둥지에 건 정도(0~1), 점수, 뺏은 꼬리 주인 id들, 이 자리를 잰 지 몇 ms 됐는지, 태어난 번호]. 꼬리 줄 모양은 화면마다 자리를 따라 스스로 계산
// (잰 시각이 있어야 화면이 자리를 그 시각에 놓음 → 폰이 보내는 박자와 서버 박자가 어긋나거나 몇 개 빠져도 가다 서다 하지 않음)
const out = (f, T) => [f.id, r2(f.x), r2(f.z), r2(f.yaw), ST[f.st], (f.hid ? 1 : 0) | (f.safe > 0 ? 2 : 0), r2(f.hang / S.P.HANG), f.score, f.tail, T - Math.round(f.at), f.seq];
let frameAt = 0; // 다음에 보낼 시각
const netStep = () => { let n = 0; for (const p of players.values()) if (p.ws) n++; return NET_MS || NET_STEPS.find(([k]) => n <= k)[1]; };
function frames(now) { // 큰 화면은 매 틱(같은 컴퓨터라 부담 없음), 폰은 netStep마다 (틱에 맞추느라 조금 이르거나 늦어도 평균은 맞게)
  const net = netStep(), due = now >= frameAt - TICK_MS / 2; if (!hosts.size && !due) return;
  const T = Math.round(clock()), f = { t: 'f', T, m: world.mode, c: r2(world.t), left: r2(Math.max(0, world.dur - world.t)), k: S.lastK(world), net, f: world.list.map((q) => out(q, T)) }, s = JSON.stringify(f);
  if (hosts.size && world.mode !== 'lobby') { const h = JSON.stringify(Object.assign(f, { sl: world.list.map((q) => [q.steals, q.lost]) })); for (const ws of hosts) send(ws, h); } // (큰 화면 점수판: 뺏은 꼬리 · 뺏긴 횟수도)
  if (due) { frameAt += net; if (frameAt < now) frameAt = now + net; for (const p of players.values()) if (p.ws) fast(p.ws, s); }
}
function common() { return { t: 'state', mode: world.mode, kind: world.kind, map: world.map, last: lastResult, gone: [...gone], dummies: world.mode === 'lobby' ? DUMMIES.map((d) => ({ id: d.id, name: d.name, color: d.color })) : [], players: [...players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color, bot: !!p.bot, up: !!p.up })) }; }
function hostState() { return Object.assign(common(), { bots: settings.bots, level: settings.level, time: settings.time, x2: settings.x2, kindSet: settings.kind, max: MAX_PLAYERS, url: joinUrl() }); }
let pushTimer = null;
function pushAll() { // 참가자 · 단계가 바뀌었을 때 (모아서)
  if (pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; const s = JSON.stringify(hostState()), q = JSON.stringify(common()); for (const ws of hosts) send(ws, s); for (const p of players.values()) if (p.ws) send(p.ws, q); }, 30);
}
// ---------- 메시지 ----------
function onHost(ws, m) {
  if (m.t === 'start') return startMatch();
  if (m.t === 'stop') { if (world.mode !== 'lobby') { if (world.mode !== 'over') lastResult = null; backToLobby(); } return; }
  if (m.t === 'bots') { if (Number.isInteger(m.n) && m.n >= 0 && m.n < MAX_PLAYERS) { settings.bots = m.n; syncBots(); pushAll(); } return; }
  if (m.t === 'level') { if (LEVELS.includes(m.v)) { settings.level = m.v; for (const p of players.values()) if (p.bot) S.setBotLevel(S.get(world, p.id), m.v); pushAll(); } return; }
  if (m.t === 'time') { if (Number.isInteger(m.v) && m.v >= TIME.min && m.v <= TIME.max && m.v % TIME.step === 0) { settings.time = m.v; pushAll(); } return; }
  if (m.t === 'kind') { if (KINDS.includes(m.v)) { settings.kind = m.v; if (world.mode === 'lobby') { world.kind = m.v; for (const f of world.list) f.score = 0; } pushAll(); } return; }
  if (m.t === 'x2') { settings.x2 = !!m.v; pushAll(); return; }
  if (m.t === 'kick') { const p = byId(m.id); if (!p) return; if (p.bot) settings.bots = Math.max(0, settings.bots - 1); console.log(`  - ${p.name} (내보냄)`); dropPlayer(p); }
}
const nums = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite), seen = (v) => (Array.isArray(v) && v.length <= 32 && v.every(Number.isFinite) ? v : []);
function onPhone(ws, m) {
  if (m.t === 'auth' && HUB_URL) return hubWho(m.hub, (id) => { ws.acct = id || null; if (ws.player) ws.player.acct = ws.acct; send(ws, { t: 'acct', ok: !!id, id: id || null }); });
  if (m.t === 'hello') {
    const p = validKey(m.key) ? players.get(m.key) : null;
    if (p && !p.bot) attach(ws, p); else send(ws, { t: 'you', id: null, full: humans() >= MAX_PLAYERS });
    return;
  }
  if (m.t === 'join') {
    if (!validKey(m.key) || m.key.startsWith('bot')) return;
    const name = cleanName(m.name);
    if (!name) return send(ws, { t: 'error', code: 'bad_name' });
    let p = players.get(m.key);
    if (!p) {
      if (humans() >= MAX_PLAYERS) return send(ws, { t: 'error', code: 'full' });
      if (ws.acct) for (const q of players.values()) if (q.acct === ws.acct && q.up) return send(ws, { t: 'error', code: 'acct_in_use' });
      p = { key: m.key, id: nextId++, name, color: '', ws: null, up: false, acct: ws.acct || null, bot: false, lostAt: 0 };
      players.set(m.key, p); syncBots();   // 자리가 모자라면 봇이 빠짐
      p.color = freeColor();
      const f = S.add(world, p.id);     // 경기 중이어도 바로 끼어듦 (0점부터)
      f.safe = S.P.SAFE;
      console.log(`  + ${name}`);
    } else p.name = name;
    attach(ws, p); return;
  }
  const p = ws.player; if (!p) return;
  const f = S.get(world, p.id);
  if (!f) return;
  // 자리(p, 빠른 길): a = [태어난 번호, x, z, 방향, 잰 시각], 덮치는 중이면 d = 덮치기 시작 [시각, x, z, 방향], v = 상대마다 늦춰 그린 폭 [id, ms, …]. 자세한 것은 sim.js의 '폰이 알려 준 것'
  if (m.t === 'p') { if (nums(m.a, 5)) S.move(world, f, m.a[0], m.a[1], m.a[2], m.a[3], m.a[4], nums(m.d, 4) ? m.d : null, seen(m.v), clock()); return; }
  if ((m.t === 'dash' && !m.d && Number.isFinite(m.y)) || (m.t === 'land' && !m.a)) return oldPage(f, m);
  if (m.t === 'dash') { if (nums(m.d, 4)) S.dash(world, f, m.s, m.d, seen(m.v), clock()); return; }
  if (m.t === 'land') { if (nums(m.a, 4)) S.land(world, f, m.s, m.k, m.n, m.a, seen(m.v), clock()); return; }
  if (m.t === 'leave') { console.log(`  - ${p.name}`); dropPlayer(p); }
}
// 서버를 새로 켜기 전부터 열려 있던 폰 화면(새로고침하기 전까지)은 덮치기 · 착지에 자리와 시각을 안 적음 → 마지막으로 알려 준 자리로 채움. 안 그러면 그 폰만 덮치기가 아예 안 먹음
// (그 화면이 자리에 적는 시각은 '상대들이 보이던 시각'이라 더 되감지 않음: 모두 0)
function oldPage(f, m) {
  const v = world.list.flatMap((o) => [o.id, 0]);
  if (m.t === 'dash') S.dash(world, f, m.s, [f.at + 1, f.x, f.z, m.y], v, clock()); else if (f.fl) S.land(world, f, m.s, m.k, f.fl.n, [f.x, f.z, f.yaw, f.at], v, clock());
}
function attach(ws, p) {
  if (p.ws && p.ws !== ws) { p.ws.player = null; try { p.ws.close(4001); } catch { /* 무시 */ } }
  p.ws = ws; p.up = true; ws.player = p;
  if (ws.acct) p.acct = ws.acct;
  send(ws, { t: 'you', id: p.id, name: p.name, color: p.color });
  send(ws, common()); // (맵을 먼저 알아야 태어난 자리를 그릴 수 있음)
  const f = S.get(world, p.id); if (f) send(ws, { t: 'spawn', s: f.seq, x: r2(f.x), z: r2(f.z), y: r2(f.yaw) });
  pushAll();
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
// 글자 파일은 gzip으로 줄여 보내고(폰 한 대가 받는 양 0.8MB → 0.2MB), 폰은 받은 것을 갖고 있다가 다음에 열 때 '그대로인지'만 물어봄(ETag) → 경기 중에 누가 새로 열어도 와이파이를 덜 붙잡음
// no-cache = 늘 물어보고 쓰라는 뜻이라, 파일을 고치면 바로 새것이 나감
const zipped = new Map(); // 파일 → { tag, gz: 줄인 것(Promise) }
const ZIP = /^(text|application\/json)|svg/;
function sendFile(req, res, file) {
  const no = () => { res.writeHead(404); res.end(); };
  fs.stat(file, (e, st) => {
    if (e || !st.isFile()) return no();
    const type = TYPES[path.extname(file)] || 'application/octet-stream', tag = '"' + st.size.toString(36) + '-' + Math.round(st.mtimeMs).toString(36) + '"';
    const head = { 'Content-Type': type, 'Cache-Control': 'no-cache', ETag: tag, Vary: 'Accept-Encoding' };
    if (req.headers['if-none-match'] === tag) { res.writeHead(304, head); return res.end(); }
    const plain = () => fs.readFile(file, (err, buf) => { if (err) return no(); res.writeHead(200, head); res.end(buf); });
    if (!ZIP.test(type) || !/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return plain();
    let z = zipped.get(file); if (!z && zipped.size >= 100) zipped.clear(); // (대소문자를 안 가리는 컴퓨터에서 이름을 이리저리 바꿔 불러도 끝없이 쌓이지 않게)
    if (!z || z.tag !== tag) zipped.set(file, z = { tag, gz: new Promise((ok, bad) => fs.readFile(file, (err, buf) => (err ? bad(err) : zlib.gzip(buf, (er, gz) => (er ? bad(er) : ok(gz)))))) });
    z.gz.then((gz) => { res.writeHead(200, Object.assign({ 'Content-Encoding': 'gzip' }, head)); res.end(gz); }, () => { zipped.delete(file); plain(); });
  });
}
const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
  if (p.includes('\0')) { res.writeHead(400); return res.end(); }
  if (p === '/') return sendFile(req, res, path.join(PUBLIC_DIR, 'play.html'));
  if (p === '/host') {
    if (!isLocal(req.socket.remoteAddress)) { res.writeHead(302, { Location: '/' }); return res.end(); }
    return sendFile(req, res, path.join(PUBLIC_DIR, 'host.html'));
  }
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (p === '/hub.js') { // 허브 연결 스크립트 (허브 없이 켰으면 window.HUB = null)
    res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' });
    if (!HUB_URL) return res.end('window.HUB = null;');
    let boot = ''; try { boot = fs.readFileSync(path.join(HUB_DIR || '', 'public', 'hubboot.js'), 'utf8'); } catch { /* 허브 파일을 못 찾음 */ }
    return res.end('window.HUB_CFG = ' + JSON.stringify({ port: HUB_PORT, game: process.env.HUB_GAME || 'tail' }) + ';\n' + (boot || 'window.HUB = null;'));
  }
  if (p === '/qr.svg') {
    const qr = qrcode(0, 'M'); qr.addData(joinUrl()); qr.make();
    res.writeHead(200, { 'Content-Type': TYPES['.svg'], 'Cache-Control': 'no-store' });
    return res.end(qr.createSvgTag({ cellSize: 8, margin: 0, scalable: true }));
  }
  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  sendFile(req, res, file);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 });
wss.on('error', () => {});
wss.on('connection', (ws, req) => {
  if (LINK) LINK.attach(ws, req); // (빠른 길로 온 것도 아래 'message'로 똑같이 들어옴)
  ws.local = isLocal(req.socket.remoteAddress); ws.isAlive = true; ws.player = null; ws.role = null; ws.acct = null;
  try { req.socket.setNoDelay(true); } catch { /* 무시 */ }
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', () => {});
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(String(raw)); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'host') { if (!ws.local) return send(ws, { t: 'error', code: 'host_local_only' }); ws.role = 'host'; hosts.add(ws); send(ws, hostState()); return; }
    try { if (ws.role === 'host') onHost(ws, m); else onPhone(ws, m); } catch (e) { console.error('메시지 처리 오류:', e && e.message); } // 메시지 하나가 잘못돼도 서버는 계속
  });
  ws.on('close', () => {
    hosts.delete(ws);
    const p = ws.player;
    if (!p || p.ws !== ws) return;
    p.ws = null; p.up = false; p.lostAt = Date.now();
    // (캐릭터는 그 자리에 서 있음)
    setTimeout(() => { // 대기실에서 계속 끊겨 있으면 뺌 (경기 중이면 경기가 끝날 때)
      if (p.up || players.get(p.key) !== p || world.mode !== 'lobby') return;
      console.log(`  - ${p.name} (연결 끊김)`); dropPlayer(p);
    }, GONE_MS);
    pushAll();
  });
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; try { ws.ping(); } catch { /* 무시 */ } } }, 5000).unref();

// ---------- 시작 ----------
let tries = 0;
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && tries < 10) { tries++; port++; server.listen(port, '0.0.0.0'); }
  else { console.error('서버를 켤 수 없어요:', err.message); process.exit(1); }
});
server.on('listening', () => {
  const hostUrl = `http://localhost:${port}/host`;
  console.log('');
  console.log('  TAIL PARTY 서버가 켜졌어요');
  console.log('');
  console.log(`  메인 화면 (이 컴퓨터) : ${hostUrl}`);
  console.log(`  폰 접속 주소          : ${joinUrl()}`);
  if (!lanAddresses().length) console.log('  ! 와이파이 주소를 찾지 못했어요. 와이파이에 연결돼 있는지 확인해 주세요.');
  console.log('  끄려면 Ctrl + C');
  console.log('');
  if (process.platform === 'darwin' && !process.env.NO_OPEN) exec(`open "${hostUrl}"`);
});
server.listen(port, '0.0.0.0');
