// 큰 화면: 대기실(QR · 모드 · 봇 · 자리) → 경기(점수판 + 중계) → 결과. 모양은 페인트볼 파티 큰 화면과 같은 짜임.
// 3D 그림과 카메라는 cast.js. 3D가 안 되거나 느린 컴퓨터에서는 지도만 보여 줌.
import { makeCast } from './cast.js';
import { sfx } from './sfx.js';
const DELAY = 4000;  // 경기 중에는 큰 화면을 이만큼(ms) 늦게 보여 줌 → 화면을 보고 남의 자리를 엿볼 수 없고, 카메라는 곧 일어날 일을 미리 앎

const $ = (id) => document.getElementById(id), all = (q) => [...document.querySelectorAll(q)];
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* 무시 */ } } };
if (window.HUB) document.body.classList.add('hub'); // 왼쪽 위 '게임 고르기' 버튼 자리를 비워 둠
let state = null, F = null;          // state: 참가자 · 단계, F: 지금 화면에 보이는 판 모습
const people = new Map(), colors = new Map(); // id → { name, color, bot } · id → 색 (나간 사람 꼬리도 그려야 해서 따로 둠)
const colorOf = (id) => colors.get(id) || '#999999';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const tag = (id) => `<b style="color:${colorOf(id)}">${esc((people.get(id) || {}).name || '?')}</b>`;
const clockText = (sec) => Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');

// ---------- 소리 ----------
if (store.get('tail_mute') === '1') sfx.mute(true);
const muteLabel = () => { $('mute').textContent = sfx.muted() ? '🔇 소리 꺼짐' : '🔊 소리 켜짐'; };
$('mute').onclick = () => { sfx.on(); sfx.mute(!sfx.muted()); store.set('tail_mute', sfx.muted() ? '1' : '0'); muteLabel(); }; muteLabel();
addEventListener('pointerdown', sfx.on); addEventListener('keydown', sfx.on);

// ---------- 대기실 ----------
const HOW3 = {
  hunt: '<svg viewBox="0 0 50 50"><circle cx="10" cy="33" r="6.5" fill="#ff3d5a"/><circle cx="21" cy="27" r="6.5" fill="#37c95a"/><circle cx="32" cy="21" r="6.5" fill="#a45cff"/><circle cx="42" cy="15" r="5" fill="#fff"/></svg><span>뺏은 만큼<br><b>바로 점수</b></span>',
  nest: '<svg viewBox="0 0 50 50"><ellipse cx="25" cy="36" rx="19" ry="8" fill="none" stroke="#c98a4b" stroke-width="6"/><path d="M25 36V8" stroke="#8a5d37" stroke-width="4"/><circle cx="25" cy="13" r="5.5" fill="#ff3d5a"/><circle cx="25" cy="23" r="5.5" fill="#37c95a"/></svg><span><b>둥지</b>에 걸면<br>점수</span>',
};
const seen = new Set();
function paintLobby() {
  const s = state, n = s.players.length, bots = s.players.filter((p) => p.bot).length, min = s.time / 60;
  const u = s.url.replace(/^http:\/\//, '').replace(/\/$/, ''); if ($('url').textContent !== u) { $('url').textContent = u; $('qr').src = '/qr.svg?u=' + encodeURIComponent(u); }
  $('n').textContent = n; $('max').textContent = s.max;
  for (const b of all('.modes [data-kind]')) b.classList.toggle('on', b.dataset.kind === s.kindSet);
  $('modehint').textContent = s.kindSet === 'nest' ? `뺏은 꼬리를 가운데 둥지에 걸어야 점수 · 한꺼번에 많이 걸수록 크게 (1 · 3 · 6 · 10점) · ${min}분` : `${min}분 동안 꼬리를 가장 많이 뺏은 사람이 우승 · 뺏겨도 바로 다시 시작`;
  if ($('how3').dataset.k !== s.kindSet) { $('how3').dataset.k = s.kindSet; $('how3').innerHTML = HOW3[s.kindSet]; }
  $('time-v').textContent = min + '분'; $('time-minus').disabled = s.time <= 60; $('time-plus').disabled = s.time >= 600; $('x2').classList.toggle('on', s.x2);
  $('bot-n').textContent = bots; for (const b of all('.botbar .lv')) b.classList.toggle('on', b.dataset.lv === s.level);
  const box = $('slots'); box.textContent = '';
  for (let i = 0; i < s.max; i++) {
    const p = s.players[i], el = document.createElement('div'); el.className = 'slot'; box.appendChild(el);
    if (!p) { el.innerHTML = '<div class="blob"></div>빈 자리'; continue; }
    el.className = 'slot on' + (p.up ? '' : ' off'); if (seen.has(p.id)) el.style.animation = 'none'; seen.add(p.id);
    el.innerHTML = `<div class="blob" style="background:${p.color}"></div><div class="nm">${esc(p.name)}</div>${p.bot ? '<span class="aitag">AI</span>' : p.up ? '' : '<span class="st">연결 끊김</span>'}<button class="kick" title="내보내기" aria-label="${esc(p.name)} 내보내기">×</button>`;
    el.lastChild.onclick = () => send({ t: 'kick', id: p.id });
  }
  $('start').disabled = n < 2; $('start').textContent = n < 1 ? '플레이어를 기다리는 중' : n < 2 ? '한 명 더 필요해요 (봇도 괜찮아요)' : `${n}명으로 시작하기`;
  more();
}
function more() { const sc = $('rscroll'); sc.classList.toggle('more', sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2); }
$('rscroll').addEventListener('scroll', more); addEventListener('resize', more);
for (const b of all('.modes [data-kind]')) b.onclick = () => send({ t: 'kind', v: b.dataset.kind });
for (const b of all('.botbar .lv')) b.onclick = () => send({ t: 'level', v: b.dataset.lv });
$('gear').onclick = () => { const on = !$('settings').classList.contains('on'); $('settings').classList.toggle('on', on); $('gear').classList.toggle('on', on); more(); };
$('time-minus').onclick = () => state && send({ t: 'time', v: state.time - 60 }); $('time-plus').onclick = () => state && send({ t: 'time', v: state.time + 60 });
$('x2').onclick = () => state && send({ t: 'x2', v: !state.x2 });
$('bot-minus').onclick = () => state && send({ t: 'bots', n: Math.max(0, state.players.filter((p) => p.bot).length - 1) });
$('bot-plus').onclick = () => state && send({ t: 'bots', n: Math.min(state.max - 1, state.players.filter((p) => p.bot).length + 1) });
$('start').onclick = $('again').onclick = () => send({ t: 'start' });
$('back').onclick = $('back2').onclick = () => send({ t: 'stop' });

// ---------- 중계 (3D가 안 되면 지도만) ----------
let cast = null, view3d = store.get('tail_cast') !== '0';
function note(t) { $('castnote').textContent = t; $('castnote').classList.toggle('on', !!t); if (t) setTimeout(() => $('castnote').classList.remove('on'), 8000); }
function lost(why) { view3d = false; paintView(); note(why); $('castmode').style.display = 'none'; }
try { cast = makeCast($('cv')); $('cv').addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost('3D 중계를 그릴 수 없어서 지도로 보여 드려요'); }); } catch (e) { console.warn('3D 중계를 켤 수 없음:', e); }
const flat = $('map').getContext('2d');
function paintView() { $('box').classList.toggle('cast3d', view3d && !!cast); $('castmode').textContent = view3d ? '지도로 보기' : '중계로 보기'; }
$('castmode').onclick = () => { view3d = !view3d; store.set('tail_cast', view3d ? '1' : '0'); slow = 0; paintView(); };
if (!cast) { view3d = false; $('castmode').style.display = 'none'; } paintView();

// ---------- 경기 중 글자 ----------
let bigT = 0; function big(html, ms, color) { const b = $('big'); b.innerHTML = html; b.style.color = color || '#fff'; b.classList.add('on'); clearTimeout(bigT); if (ms) bigT = setTimeout(() => b.classList.remove('on'), ms); }
function feed(html) { const d = document.createElement('div'); d.innerHTML = html; $('feed').appendChild(d); while ($('feed').children.length > 3) $('feed').firstChild.remove(); }
const pops = []; function pop3(x, y, z, html, color, size) { const d = document.createElement('div'); d.className = 'pop3'; d.innerHTML = html; d.style.color = color; d.style.fontSize = size + 'px'; $('pops').appendChild(d); pops.push({ d, x, y, z, t: 0 }); }
const rows = new Map(); let order = '', timeKey = '';
function clearGame() { F = null; rows.clear(); order = timeKey = ''; for (const id of ['board', 'feed', 'pops']) $(id).textContent = ''; pops.length = 0; $('timer').textContent = clockText(state.time); $('timer').classList.remove('end'); $('who').classList.remove('on'); whoKey = ''; paintBoard(state.players.map((p) => [p.id, 0, 0, 0, 0, 0, 0, 0, []]), []); }
function paintBoard(list, sl) {
  const L = list.map((f, i) => ({ id: f[0], out: f[4] === 4, pts: f[7], n: f[8].length, sl: sl[i] || [0, 0] })).filter((q) => people.has(q.id)).sort((a, b) => b.pts - a.pts || a.sl[1] - b.sl[1] || a.id - b.id);
  for (const [id, r] of rows) if (!L.some((q) => q.id === id)) { r.el.remove(); rows.delete(id); order = ''; }
  L.forEach((q, i) => {
    const p = people.get(q.id); let r = rows.get(q.id);
    if (!r) { const el = document.createElement('div'); el.className = 'brow'; el.innerHTML = `<span class="rk"></span><i class="blob" style="background:${p.color}"></i><span class="nm"><span></span><small class="kd"></small></span><span class="pt"></span>`; $('board').appendChild(el); r = { el, k: '', pts: 0 }; rows.set(q.id, r); order = ''; }
    const k = [i, p.name, q.pts, q.n, q.sl, q.out].join(); if (k === r.k) return; r.k = k; const c = r.el.children;
    c[0].textContent = i + 1; c[2].firstChild.textContent = p.name; c[2].lastChild.textContent = q.n ? `꼬리 ${q.n}개 달고 있음` : `뺏은 꼬리 ${q.sl[0]} · 뺏김 ${q.sl[1]}`; c[2].lastChild.classList.toggle('hot', q.n > 0); c[3].textContent = q.pts + '점'; r.el.classList.toggle('off', q.out);
    if (q.pts > r.pts) { r.el.classList.add('up'); setTimeout(() => r.el.classList.remove('up'), 60); } r.pts = q.pts;
  });
  const o = L.map((q) => q.id).join(); if (o !== order) { order = o; for (const q of L) $('board').appendChild(rows.get(q.id).el); }
}
let whoKey = '', countN = 0;
function paintGame() {
  const last = F.k > 1, sec = Math.ceil(F.left), k = sec + '|' + last;
  if (k !== timeKey) { timeKey = k; $('timer').innerHTML = clockText(sec) + (last ? '<small>점수 두 배!</small>' : ''); $('timer').classList.toggle('end', F.m === 'play' && sec <= 30); if (F.m === 'play' && sec <= 5 && sec > 0) sfx.tick(); }
  paintBoard(F.f, F.sl || []);
  if (F.m === 'count') { const n = Math.ceil(-F.c); if (n !== countN && n > 0) { countN = n; big(String(n), 900); sfx.beep(false); } } else countN = 0;
  const f = cast && cast.subject !== null && F.m === 'play' ? F.f.find((q) => q[0] === cast.subject) : null, p = f && people.get(f[0]), w = p ? [p.name, f[7], f[8].length].join() : '';
  if (w !== whoKey) { whoKey = w; $('who').classList.toggle('on', !!p); if (p) { $('who').style.setProperty('--c', p.color); $('who').innerHTML = `<b>${esc(p.name)}</b><span>${f[7]}점${f[8].length ? ` · <em>꼬리 ${f[8].length}개</em> 달고 있음` : ''}</span>`; } }
}
function paintResult() {
  const on = state.mode === 'over' && !!state.last, was = $('result').classList.contains('on'); $('result').classList.toggle('on', on); if (!on) { $('confetti').textContent = ''; return; } if (was) return;
  const L = state.last, R = L.rows, top = R[0], by = (k) => R.reduce((a, b) => (b[k] > a[k] ? b : a), R[0]), nm = (r) => `<b style="color:${r.color}">${esc(r.name)}</b>`, fun = [], b = by('best'), c = by('lost'), g = by('blocks');
  $('mvpname').textContent = L.winner; $('mvpname').style.color = L.color; $('mvpstat').textContent = `${top.score}점 · 뺏은 꼬리 ${top.steals}개 · 뺏긴 횟수 ${top.lost}번`;
  $('final').classList.remove('two'); $('final').innerHTML = R.map((r) => `<div class="brow"><span class="rk">${r.rank}</span><i class="blob" style="background:${r.color}"></i><span class="nm"><span>${esc(r.name)}</span></span><small class="kd">꼬리 ${r.steals} · 뺏김 ${r.lost}</small><span class="pt">${r.score}점</span></div>`).join('');
  if (b.best > 1) fun.push(`가장 긴 꼬리 ${nm(b)} ${b.best}개`); if (g.blocks) fun.push(`철벽 방어 ${nm(g)} ${g.blocks}번`); if (c.lost) fun.push(`가장 많이 뺏긴 사람 ${nm(c)} ${c.lost}번`); $('fun').innerHTML = fun.map((t) => `<div>${t}</div>`).join('');
  if ($('final').scrollHeight > $('final').clientHeight + 1 || $('result').scrollHeight > $('result').clientHeight + 1) $('final').classList.add('two');
  const cols = ['#ff7a1a', '#2f8bff', '#3ddc5b', '#ffc21a', '#9b5cff', '#ff3d8b']; $('confetti').innerHTML = Array.from({ length: 60 }, (_, i) => `<i style="left:${Math.random() * 100}%;background:${cols[i % 6]};animation-duration:${(3 + Math.random() * 3).toFixed(2)}s;animation-delay:${(-Math.random() * 5).toFixed(2)}s"></i>`).join('');
}
function onEvents(list) {
  const nest = state && state.kind === 'nest';
  for (const e of list) {
    const o = e.id && cast ? e : null, puff = (c, n, v) => { if (o && e.x !== undefined) cast.puff(e.x, e.z, c, n, v); };
    if (e.k === 'pounce') sfx.from(0.5).pounce();
    else if (e.k === 'steal') { sfx.steal(e.n); puff(colorOf(e.id), 14 + e.n * 3, 5); pop3(e.x, 1.7, e.z, nest ? `꼬리 ${e.n}개!` : `+${e.pts}`, colorOf(e.by), 34 + Math.min(6, e.n) * 7); feed(`${tag(e.by)} → ${tag(e.id)} ${nest ? `꼬리 ${e.n}개` : `<b style="color:var(--gold)">+${e.pts}</b>`}`); if (e.n >= 5) big(`꼬리 ${e.n}개를 한 번에!<small>${tag(e.by)}</small>`, 1500); }
    else if (e.k === 'hang') { sfx.hang(e.n); if (cast && cast.world) for (const c of e.tail) cast.world.hang(colorOf(c)); pop3(0, 3.4, 0, `+${e.pts}점`, colorOf(e.id), 40 + Math.min(10, e.n) * 5); if (cast) cast.puff(0, 0, '#ffd23a', 6 + e.n * 2, 3); feed(`${tag(e.id)} 둥지에 ${e.n}개 <b style="color:var(--gold)">+${e.pts}</b>`); }
    else if (e.k === 'miss' || e.k === 'wall') { sfx.from(0.4).miss(); puff('#cdb27a', 5, 2.4); }
    else if (e.k === 'block' || e.k === 'clash') { sfx.from(0.7).bonk(); puff('#ffe27a', 7, 4); pop3(e.x, 2.3, e.z, e.k === 'block' ? '막힘!' : '쿵!', '#fff', 26); }
    else if (e.k === 'lead') { sfx.lead(); feed(`새 1등 ${tag(e.id)}`); }
    else if (e.k === 'go') { big('출발!', 800); sfx.beep(true); }
    else if (e.k === 'last') { big(state.x2 ? '마지막 30초!<small>점수가 두 배</small>' : '마지막 30초!', 2200, '#ffd23a'); sfx.last(); }
    else if (e.k === 'over') { $('big').classList.remove('on'); sfx.end(); }
  }
}

// ---------- 서버 ----------
let ws = null, retry = 0;
function send(m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }
const queue = []; let late = 0, live = 'lobby', mapKey = '';
function connect() {
  ws = new WebSocket('ws://' + location.host + '/ws');
  ws.onopen = () => { retry = 0; $('net').classList.remove('on'); send({ t: 'host' }); };
  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.t === 'state') { // 경기가 시작되면 그때부터 4초씩 늦게, 대기실로 돌아오면 바로
      const start = m.mode !== 'lobby' && (!late || (m.mode === 'count' && live !== 'count')); live = m.mode;
      if (m.mode === 'lobby') { late = 0; queue.length = 0; F = null; return handle(m); }
      if (start) { late = DELAY; queue.length = 0; handle(m); clearGame(); if (cast) cast.reset(); if (m.mode !== 'over') big('폰을 보세요!<small>이 화면은 4초 늦게 중계해요</small>', DELAY - 200); return; }
    }
    if (late) queue.push([performance.now() + late, m]); else if (m.t === 'state') handle(m);
  };
  ws.onclose = () => { $('net').classList.add('on'); retry = Math.min(retry + 1, 6); setTimeout(connect, 500 * retry); };
  ws.onerror = () => { try { ws.close(); } catch { /* 무시 */ } };
}
function handle(m) {
  if (m.t === 'f') { F = m; return; }
  if (m.t === 'ev') return onEvents(m.e);
  if (m.t !== 'state') return;
  state = m; people.clear(); for (const [id, c] of m.gone) colors.set(id, c); for (const p of m.players) { people.set(p.id, p); colors.set(p.id, p.color); }
  const lobby = m.mode === 'lobby'; $('lobby').style.display = lobby ? '' : 'none'; $('game').classList.toggle('on', !lobby); if (lobby) $('big').classList.remove('on');
  if (cast) { cast.check(people); const k = JSON.stringify(m.map); if (!lobby && k !== mapKey) { mapKey = k; cast.setMap(m.map); } }
  if (lobby) paintLobby(); paintResult();
}
connect();

// ---------- 매 화면 ----------
let lastT = performance.now(), slow = 0, slowN = 0, wait = 0;
// 느리면 선명도 → 그림자 → 지도 순으로 가볍게
function tune(ms, now) {
  if (ms > 250 || document.hidden) { slow = slowN = 0; wait = now + 1500; return; } if (now < wait || !view3d) return; slow += ms; slowN++; if (slow < 2500) return; const a = slow / slowN; slow = slowN = 0;
  if (a > 30 && !window.__pin) { wait = now + 1200; if (!cast.lower() && a > 60) lost('컴퓨터가 버거워해서 지도로 바꿨어요'); }
}
function draw(now) {
  const ms = now - lastT, dt = Math.min(0.05, ms / 1000), T = now / 1000; lastT = now;
  while (queue.length && queue[0][0] <= now) { const [at, m] = queue.shift(); if (m.t !== 'ev' || now - at < 1000) handle(m); } // (다른 탭을 보다 돌아왔으면 지나간 소리 · 글자는 한꺼번에 내지 않고 버림)
  if (!state || state.mode === 'lobby') return;
  const soon = []; for (const [at, m] of queue) if (m.t === 'ev') for (const e of m.e) if (e.k === 'steal') soon.push({ in: (at - now) / 1000, by: e.by, id: e.id, n: e.n });
  if (cast) {
    const on = view3d, big3 = !on, box = $('box'), w = box.clientWidth, h = box.clientHeight; tune(ms, now);
    try {
      cast.move(dt, T, F, people, colorOf, soon); if (on) { cast.size(w, h); cast.draw(dt, T, F, state.kind); }
      const m = $('map'), r = Math.min(2, devicePixelRatio || 1), mw = Math.round(m.clientWidth * r), mh = Math.round(m.clientHeight * r); if (m.width !== mw || m.height !== mh) { m.width = mw; m.height = mh; } flat.setTransform(r, 0, 0, r, 0, 0); cast.map(flat, mw / r, mh / r, big3, state.kind, colorOf);
    } catch (e) { console.error(e); if (on) lost('3D 중계에 문제가 생겨서 지도로 보여 드려요'); }
  }
  if (F) paintGame();
  for (let i = pops.length - 1; i >= 0; i--) { const p = pops[i]; p.t += dt; if (p.t > 1.1 || !view3d || !cast) { p.d.remove(); pops.splice(i, 1); continue; } const q = cast.project(p.x, p.y + p.t * 1.2, p.z); p.d.style.transform = `translate(${q.x}px,${q.y}px) translate(-50%,-50%) scale(${p.t < 0.12 ? 0.6 + p.t * 4 : 1})`; p.d.style.opacity = !q.on ? 0 : p.t > 0.7 ? (1.1 - p.t) / 0.4 : 1; }
}
function frame(now) { requestAnimationFrame(frame); if (!window.__hold) draw(now); }
requestAnimationFrame(frame);
window.__tail = { draw, cast, send, get F() { return F; }, get state() { return state; }, queue }; // (화면 시험용)
