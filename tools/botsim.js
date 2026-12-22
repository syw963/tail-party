// 봇끼리만 붙여 보는 시험 (화면 없이 계산만). 얼마나 자주 잡히는지, 늦게까지 승부가 나는지 숫자로 봐요.
//   node tools/botsim.js                → 8명 보통 봇으로 60판
//   node tools/botsim.js 4 100          → 4명으로 100판
//   node tools/botsim.js 8 60 hard      → 모두 어려움 봇 (easy · normal · hard)
//   node tools/botsim.js 6 60 mix       → 쉬움 · 보통 · 어려움을 섞어서 (난이도별 우승 수가 나옴)
//   node tools/botsim.js 8 60 normal x nest → 둥지전으로 (기본은 꼬리 사냥)
//   node tools/botsim.js 8 60 normal greed nest → 봇마다 꼬리를 1~8개 모아 걸게 해서 몇 개가 유리한지 봄
//   node tools/botsim.js 8 60 normal late  → 한 명은 마지막 30초만 뜀 (앞부분이 의미 있는지)
'use strict';
const S = require('../sim.js');
const n = Math.max(2, Math.min(8, Number(process.argv[2]) || 8)), games = Number(process.argv[3]) || 60, mode = process.argv[4] || 'normal', test = process.argv[5] || '', kind = process.argv.includes('nest') ? 'nest' : 'hunt'; // (끝에 nest를 붙이면 둥지전)
const ORDER = ['easy', 'normal', 'hard'], NAME = { easy: '쉬움', normal: '보통', hard: '어려움' };
const levelOf = (i) => (mode === 'mix' ? ORDER[i % 3] : S.BOT_LEVELS[mode] ? mode : 'normal');
const c = { steal: 0, pounce: 0, miss: 0, block: 0, clash: 0, wall: 0, hang: 0, pts: 0, hangN: 0, lead: 0, last: 0, got: 0 };
const wins = new Array(n).fill(0), at = { 60: 0, 120: 0, 150: 0 }, byLevel = {}, best = []; let ties = 0, top = 0, zero = 0, low = 0, hid = 0, steps = 0;
for (let g = 0; g < games; g++) {
  const w = S.createWorld(); w.kind = kind;
  for (let i = 0; i < n; i++) { const f = S.add(w, i + 1, { bot: levelOf(i) }); if (test === 'greed') f.bot.greed = i + 1; }
  S.startMatch(w, 180);
  const who = {}; let longest = 0;
  while (w.mode !== 'over') {
    if (test === 'late' && w.dur - w.t > 30) { const f = w.list[0]; f.bot.t = 1; f.ix = f.iz = 0; f.safe = 1; } // 첫 봇은 막판까지 구경만
    S.step(w); steps++;
    for (const f of w.list) { if (f.hid) hid++; if (f.tail.length > longest) longest = f.tail.length; }
    for (const e of w.ev) { if (c[e.k] !== undefined && e.k !== 'last') c[e.k]++; if (e.k === 'hang') { c.pts += e.pts; c.hangN += e.n; if (e.x2) c.last += e.pts; } if (e.k === 'steal') { c.got += e.n; c.pts += e.pts; if (e.x2) c.last += e.pts; } }
    w.ev.length = 0;
    for (const k in at) if (who[k] === undefined && w.t >= +k) who[k] = w.leader;
  }
  const win = w.rows.filter((r) => r.rank === 1).map((r) => r.id); if (win.length > 1) ties++;
  for (const id of win) wins[id - 1] += 1 / win.length;
  for (const k in at) if (win.includes(who[k])) at[k]++;
  w.list.forEach((f, i) => { const L = (byLevel[levelOf(i)] = byLevel[levelOf(i)] || [0, 0, 0]); L[0] += win.includes(f.id) ? 1 / win.length : 0; L[1]++; L[2] += f.score; });
  top += w.rows[0].score; zero += w.rows.filter((r) => !r.score).length; low += w.rows[n - 1].score; best.push(longest);
}
const min = games * 3, pct = (v) => Math.round(v * 100) + '%';
console.log(`${n}명 × ${games}판 (${mode === 'mix' ? '난이도 섞음' : NAME[levelOf(0)] + ' 봇'}, 3분)`);
console.log(`뺏기 1분에 ${(c.steal / min).toFixed(1)}번 → 한 명이 평균 ${(60 * n * min / c.steal).toFixed(1)}초마다 뺏김`);
console.log(`덮치기 1분에 ${(c.pounce / min).toFixed(1)}번: 성공 ${pct(c.steal / c.pounce)}, 빗나감 ${pct((c.miss + c.wall) / c.pounce)}, 앞모습에 막힘 ${pct((c.block + c.clash) / c.pounce)}`);
console.log(`${kind === 'nest' ? `둥지에 걸기 한 판에 ${(c.hang / games).toFixed(1)}번, 한 번에 평균 ${(c.hangN / c.hang).toFixed(1)}개` : `한 번 뺏을 때 평균 ${(c.got / c.steal).toFixed(1)}점`}. 우승 점수 평균 ${Math.round(top / games)}점, 마지막 30초 점수가 ${pct(c.last / c.pts)}, 꼴찌 평균 ${Math.round(low / games)}점, 0점으로 끝난 사람 한 판에 ${(zero / games).toFixed(1)}명`);
console.log(`가장 긴 꼬리 (한 판, 가운데값) ${best.sort((a, b) => a - b)[games >> 1]}개, 숨어 있는 시간 ${pct(hid / steps / n)}`);
console.log(`1등이 바뀜 한 판에 ${(c.lead / games).toFixed(1)}번. 1분에 1등이 우승 ${pct(at[60] / games)}, 2분 ${pct(at[120] / games)}, 2분 30초 ${pct(at[150] / games)}. 공동 우승 ${ties}판`);
if (mode === 'mix') for (const k of ORDER) { const L = byLevel[k]; if (L) console.log(`${NAME[k]}: 봇 한 명당 우승 ${pct(L[0] / L[1])}, 평균 ${Math.round(L[2] / L[1])}점`); }
else console.log((test === 'greed' ? '1개 · 2개 · … 모아 거는 봇의 우승 수: ' : test === 'late' ? '첫 봇이 마지막 30초만 뛴 경우 우승 수: ' : '자리별 우승 수: ') + wins.map((v) => Math.round(v * 10) / 10).join(' '));
