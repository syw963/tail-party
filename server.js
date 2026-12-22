// TAIL PARTY 서버: 등 뒤로 덮쳐 꼬리를 뺏고, 가운데 둥지에 걸어 점수를 내는 게임. 컴퓨터는 큰 화면(서버 · 판정), 폰은 조작기.
// - 메인 화면(이 컴퓨터): http://localhost:PORT/host
// - 폰: http://<컴퓨터 주소>:PORT/
// - 판정은 전부 서버가 함. 폰은 스틱 방향과 버튼(누름 · 뗌)만 보냄. 규칙 · 숫자는 sim.js에 모여 있어요.
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exec } = require('child_process');
const { WebSocketServer } = require('ws');
const qrcode = require('qrcode-generator');
const S = require('./sim.js');

const PUBLIC_DIR = path.join(__dirname, 'public');
let port = Number(process.env.PORT) || 3006;
const MAX_PLAYERS = 8;
const TICK_MS = 1000 / 60;
const OVER_MS = 20000;      // 결과 화면. 그 뒤 대기실로
const GONE_MS = 30000;      // 끊긴 폰을 이만큼 기다렸다가 뺌
const LEVELS = ['easy', 'normal', 'hard'], TIMES = [120, 180, 300];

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

// ---------- 네트워크 주소 ----------
const isV4 = (a) => a.family === 'IPv4' || a.family === 4;
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces() || {})) for (const a of list || []) if (isV4(a) && !a.internal && !a.address.startsWith('169.254.')) out.push({ name, address: a.address });
  const rank = (n) => (n === 'en0' ? 0 : /^en\d+$/.test(n) ? 1 : /^(eth|wl)/.test(n) ? 2 : 3);
  return out.sort((a, b) => rank(a.name) - rank(b.name));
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
// 사람도 봇도 참가자 목록에 똑같이 들어가요 (봇은 연결만 없음). 참가자 id = 판 위의 여우 id.
const players = new Map(); // key(폰이 만든 비밀 값) → { key, id, name, color, ws, up, acct, bot, lostAt }
const world = S.createWorld();
const settings = { bots: 0, level: 'normal', time: 180 };
const hosts = new Set();
let nextId = 1, botSeq = 0;
let lastResult = null;      // 직전 경기 결과 (결과 화면 · 대기실에서 보여 줌)
let overAt = 0;             // 결과 화면이 끝나는 시각
const gone = new Map();     // 나간 사람의 색 (그 사람 꼬리를 아직 달고 다닐 수 있어서)
const byId = (id) => { for (const p of players.values()) if (p.id === id) return p; return null; };
const cleanName = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
const validKey = (k) => typeof k === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(k);
const humans = () => { let n = 0; for (const p of players.values()) if (!p.bot) n++; return n; };
function freeColor() { const used = new Set([...players.values()].map((p) => p.color)); return COLORS.find((c) => !used.has(c)) || COLORS[nextId % COLORS.length]; }
function send(ws, m) { if (ws && ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); }

function remove(p) { players.delete(p.key); gone.set(p.id, p.color); S.removeFox(world, p.id); }
// 봇 수 맞추기. 대기실에서는 고른 수대로, 경기 중에는 사람이 들어와 자리가 모자랄 때 빼기만 함
function syncBots() {
  const bots = [...players.values()].filter((p) => p.bot), lobby = world.mode === 'lobby';
  const want = Math.max(0, Math.min(settings.bots, MAX_PLAYERS - humans()));
  while (bots.length > (lobby ? want : MAX_PLAYERS - humans())) remove(bots.pop());
  while (lobby && bots.length < want) {
    const id = nextId++; botSeq++;
    const b = { key: 'bot:' + id, id, name: '봇 ' + botSeq, color: freeColor(), ws: null, up: true, acct: null, bot: true, lostAt: 0 };
    players.set(b.key, b); bots.push(b);
    S.addFox(world, id, { bot: settings.level });
  }
  if (!bots.length) botSeq = 0;
}
function dropPlayer(p) {
  remove(p);
  if (p.ws) { p.ws.player = null; send(p.ws, { t: 'you', id: null }); }
  if (world.mode !== 'lobby' && !humans()) return backToLobby(); // 사람이 다 나가면 대기실로
  syncBots(); pushAll();
}

// ---------- 진행 ----------
let lastReal = Date.now(), acc = 0;
function tick() {
  const now = Date.now();
  acc += Math.min(0.1, (now - lastReal) / 1000); lastReal = now;
  while (acc >= S.P.H) { acc -= S.P.H; S.step(world); }
  if (world.ev.length) { const l = world.ev; world.ev = []; events(l); }
  if (world.mode === 'over' && now >= overAt) backToLobby();
  hostFrame();
  for (const p of players.values()) if (p.ws) phoneState(p);
}
setInterval(tick, TICK_MS);

function prune() { for (const p of [...players.values()]) if (!p.bot && !p.up && Date.now() - p.lostAt > GONE_MS) { remove(p); console.log(`  - ${p.name} (연결 끊김)`); } }
function backToLobby() { prune(); S.toLobby(world); syncBots(); gone.clear(); pushAll(); }
function startMatch() {
  if (world.mode !== 'lobby' && world.mode !== 'over') return;
  if (world.mode === 'over') { prune(); S.toLobby(world); syncBots(); } // 결과 화면에서 '한 판 더'
  if (world.foxes.length < 2) return pushAll();
  lastResult = null; gone.clear();
  S.startMatch(world, settings.time);
  console.log(`  경기 시작: ${world.foxes.length}명, ${settings.time / 60}분`);
  pushAll();
}
function finishMatch() {
  const rows = world.rows.map((r) => { const p = byId(r.id); return { id: r.id, name: p ? p.name : '?', color: p ? p.color : '#888888', bot: !!(p && p.bot), score: r.score, steals: r.steals, best: r.best, lost: r.lost, rank: r.rank }; });
  const top = rows.filter((r) => r.rank === 1);
  lastResult = { winner: top.map((r) => r.name).join(' · '), color: top[0] ? top[0].color : '#ffffff', rows };
  overAt = Date.now() + OVER_MS;
  console.log(`  경기 끝: ${lastResult.winner} 우승 (${top[0] ? top[0].score : 0}점)`);
}
// 판에서 일어난 일을 큰 화면(연출 · 소리)과 해당 폰(번쩍임)에 알림
function events(list) {
  for (const e of list) {
    const p = e.id !== undefined ? byId(e.id) : null, w = p && p.ws;
    if (e.k === 'steal') {
      const q = byId(e.by);
      if (w) send(w, { t: 'fx', k: 'lost', by: q ? q.name : '?', color: q ? q.color : '#fff', sec: S.P.RESPAWN });
      if (q && q.ws) send(q.ws, { t: 'fx', k: 'got', n: e.n, who: p ? p.name : '?' });
    } else if (e.k === 'hang') { if (w) send(w, { t: 'fx', k: 'hang', pts: e.pts, x2: e.x2 }); }
    else if (e.k === 'miss' || e.k === 'block' || e.k === 'clash') { if (w) send(w, { t: 'fx', k: e.k, sec: S.P.DOWN }); }
    else if (e.k === 'last') { for (const o of players.values()) if (o.ws) send(o.ws, { t: 'fx', k: 'last' }); }
    else if (e.k === 'over') { finishMatch(); pushAll(); }
    else if (e.k === 'go') pushAll();
  }
  if (hosts.size) { const s = JSON.stringify({ t: 'ev', e: list }); for (const ws of hosts) send(ws, s); }
}

// ---------- 화면에 보낼 것 ----------
const r2 = (v) => Math.round(v * 100) / 100, ST = { run: 0, aim: 1, fly: 2, down: 3, out: 4 };
// 여우 하나: [id, x, z, 방향, 상태, 비트(1 숨음 · 2 무적), 노린 거리(m), 둥지에 건 정도(0~1), 점수, 뺏은 꼬리 주인 id들, 꼬리 마디 자리 x, z, x, z …]
function foxOut(f) {
  const nodes = []; for (let j = 0; j < S.nodeCount(f); j++) nodes.push(r2(f.tx[j]), r2(f.tz[j]));
  return [f.id, r2(f.x), r2(f.z), r2(f.yaw), ST[f.st], (f.hid ? 1 : 0) | (f.safe > 0 ? 2 : 0), f.st === 'aim' ? r2(S.reach(f)) : 0, r2(f.hang / S.P.HANG), f.score, f.tail, nodes];
}
function hostFrame() { // 매 틱 (큰 화면은 같은 컴퓨터라 부담 없음)
  if (!hosts.size) return;
  const s = JSON.stringify({ t: 'f', m: world.mode, T: r2(world.t), left: r2(Math.max(0, world.dur - world.t)), k: S.lastK(world), ms: world.map.s, f: world.foxes.map(foxOut) });
  for (const ws of hosts) send(ws, s);
}
function hostState() {
  return { t: 'state', mode: world.mode, bots: settings.bots, level: settings.level, time: settings.time, max: MAX_PLAYERS, url: joinUrl(), last: lastResult, map: world.map,
    gone: [...gone], players: [...players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color, bot: !!p.bot, up: !!p.up })) };
}
let pushTimer = null;
function pushAll() { // 참가자 · 단계가 바뀌었을 때 (모아서)
  if (pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; const s = JSON.stringify(hostState()); for (const ws of hosts) send(ws, s); }, 30);
}
// 폰: 바뀐 게 있을 때만 보냄 (남은 시간은 1초에 한 번)
let rankT = 0, ranks = [];
function phoneState(p) {
  const f = S.getFox(world, p.id); if (!f) return;
  if (rankT !== world.t) { rankT = world.t; ranks = S.table(world); }
  const me = ranks.find((r) => r.id === p.id), win = world.mode === 'over' && lastResult ? lastResult : null;
  const s = JSON.stringify({ t: 'me', mode: world.mode, st: f.st, hid: f.hid, safe: f.safe > 0, n: f.tail.length, w: S.worth(world, f), sc: f.score, rk: me ? me.rank : 0, tot: world.foxes.length,
    left: world.mode === 'play' ? Math.ceil(world.dur - world.t) : world.mode === 'count' ? Math.ceil(-world.t) : 0, x2: S.lastK(world) > 1, hang: f.hang > 0, steals: f.steals, best: f.best,
    winner: win ? win.winner : null, won: !!(win && me && me.rank === 1) });
  if (s !== p.lastSent) { p.lastSent = s; send(p.ws, s); }
}

// ---------- 메시지 ----------
function onHost(ws, m) {
  if (m.t === 'start') return startMatch();
  if (m.t === 'stop') { if (world.mode !== 'lobby') { if (world.mode !== 'over') lastResult = null; backToLobby(); } return; }
  if (m.t === 'bots') { if (Number.isInteger(m.n) && m.n >= 0 && m.n < MAX_PLAYERS) { settings.bots = m.n; syncBots(); pushAll(); } return; }
  if (m.t === 'level') { if (LEVELS.includes(m.v)) { settings.level = m.v; for (const p of players.values()) if (p.bot) S.setBotLevel(S.getFox(world, p.id), m.v); pushAll(); } return; }
  if (m.t === 'time') { if (TIMES.includes(m.v)) { settings.time = m.v; pushAll(); } return; }
  if (m.t === 'kick') { const p = byId(m.id); if (p && !p.bot && !p.up) dropPlayer(p); }
}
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
      const f = S.addFox(world, p.id);     // 경기 중이어도 바로 끼어듦 (0점부터)
      f.safe = S.P.SAFE;
      console.log(`  + ${name}`);
    } else p.name = name;
    attach(ws, p); return;
  }
  const p = ws.player; if (!p) return;
  const f = S.getFox(world, p.id);
  if (m.t === 'in') { if (f) { const x = Number(m.x), z = Number(m.z); f.ix = isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0; f.iz = isFinite(z) ? Math.max(-1, Math.min(1, z)) : 0; } return; }
  if (m.t === 'btn') { // 버튼 누름 · 뗌 (뗄 때는 그 순간의 스틱 방향을 같이 받음)
    if (!f) return;
    if (m.x !== undefined) { const x = Number(m.x), z = Number(m.z); if (isFinite(x) && isFinite(z)) { f.ix = Math.max(-1, Math.min(1, x)); f.iz = Math.max(-1, Math.min(1, z)); } }
    if (m.on) S.press(world, f); else S.release(world, f);
    return;
  }
  if (m.t === 'leave') { console.log(`  - ${p.name}`); dropPlayer(p); }
}
function attach(ws, p) {
  if (p.ws && p.ws !== ws) { p.ws.player = null; try { p.ws.close(); } catch { /* 무시 */ } }
  p.ws = ws; p.up = true; p.lastSent = ''; ws.player = p;
  if (ws.acct) p.acct = ws.acct;
  send(ws, { t: 'you', id: p.id, name: p.name, color: p.color, aim: S.P.AIM_T, cd: S.P.CD });
  pushAll();
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
function sendFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}
const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
  if (p.includes('\0')) { res.writeHead(400); return res.end(); }
  if (p === '/') return sendFile(res, path.join(PUBLIC_DIR, 'play.html'));
  if (p === '/host') {
    if (!isLocal(req.socket.remoteAddress)) { res.writeHead(302, { Location: '/' }); return res.end(); }
    return sendFile(res, path.join(PUBLIC_DIR, 'host.html'));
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
  sendFile(res, file);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 });
wss.on('error', () => {});
wss.on('connection', (ws, req) => {
  ws.local = isLocal(req.socket.remoteAddress); ws.isAlive = true; ws.player = null; ws.role = null; ws.acct = null;
  try { req.socket.setNoDelay(true); } catch { /* 무시 */ }
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', () => {});
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(String(raw)); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'host') { if (!ws.local) return send(ws, { t: 'error', code: 'host_local_only' }); ws.role = 'host'; hosts.add(ws); send(ws, hostState()); return; }
    if (ws.role === 'host') return onHost(ws, m);
    onPhone(ws, m);
  });
  ws.on('close', () => {
    hosts.delete(ws);
    const p = ws.player;
    if (!p || p.ws !== ws) return;
    p.ws = null; p.up = false; p.lostAt = Date.now();
    const f = S.getFox(world, p.id); if (f) { f.ix = f.iz = 0; f.held = false; if (f.st === 'aim') f.st = 'run'; } // (여우는 그 자리에 서 있음)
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
