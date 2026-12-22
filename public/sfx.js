// 소리: 파일 없이 웹 오디오로 만듦. 브라우저 규칙 때문에 화면을 한 번 눌러야 켜짐 (폰 · 큰 화면이 같이 씀)
export const sfx = (() => {
  let ac = null, master = null, noiseBuf = null, K = 1, pan = 0, muted = false; // K · pan: 지금 내는 소리의 크기(0~1) · 왼오른쪽(-1~1)
  function out(g) { if (pan && ac.createStereoPanner) { const p = ac.createStereoPanner(); p.pan.value = pan; g.connect(p); p.connect(master); } else g.connect(master); }
  function on() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ac = new AC(); master = ac.createGain(); master.gain.value = muted ? 0 : 0.55; master.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  function tone(freq, dur, type, vol, at, slide) {
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + (at || 0);
    o.type = type; o.frequency.setValueAtTime(freq, t); if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol * K), t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); out(g); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol, type, freq, at) {
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(), t = ac.currentTime + (at || 0);
    s.buffer = noiseBuf; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(Math.max(0.0002, vol * K), t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); out(g); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }
  const play = (fn) => (...a) => { if (ac && ac.state === 'running') fn(...a); };
  return {
    on, muted: () => muted, mute(v) { muted = v; if (master) master.gain.value = v ? 0 : 0.55; },
    // 멀리서 난 소리: sfx.from(크기, 왼오른쪽).steal(2)
    from(k, p) { K = k; pan = p || 0; const me = this; return new Proxy(me, { get: (o, n) => (...a) => { try { o[n](...a); } finally { K = 1; pan = 0; } } }); },
    pounce: play(() => { noise(0.2, 0.16, 'bandpass', 1700); tone(300, 0.18, 'triangle', 0.1, 0, 760); }),
    steal: play((n) => { noise(0.12, 0.4, 'lowpass', 1400); tone(240, 0.16, 'square', 0.12, 0, 520); for (let i = 0; i < Math.min(5, n); i++) tone(520 + i * 110, 0.12, 'triangle', 0.18, 0.07 + i * 0.06); }),
    bonk: play(() => { tone(170, 0.2, 'triangle', 0.4, 0, 60); noise(0.08, 0.25, 'lowpass', 900); }),
    miss: play(() => { tone(330, 0.3, 'sine', 0.13, 0, 120); }),
    hang: play((n) => { const k = Math.min(8, 2 + n); for (let i = 0; i < k; i++) tone([523, 587, 659, 784, 880, 1047, 1175, 1319][i], 0.2, 'triangle', 0.2, i * 0.07); }),
    beep: play((hi) => tone(hi ? 1040 : 660, hi ? 0.5 : 0.14, 'square', 0.1)),
    lead: play(() => { tone(784, 0.12, 'square', 0.07); tone(1047, 0.2, 'square', 0.07, 0.1); }),
    last: play(() => { for (let i = 0; i < 3; i++) { tone(880, 0.16, 'square', 0.13, i * 0.22); tone(660, 0.16, 'square', 0.1, i * 0.22); } }),
    lock: play(() => { tone(1180, 0.05, 'square', 0.05); }), // 조준점이 노래지는 순간
    ok: play(() => { tone(660, 0.1, 'triangle', 0.2); tone(990, 0.18, 'triangle', 0.2, 0.09); }), // 연습 한 단계 끝
    danger: play(() => { tone(74, 0.13, 'sine', 0.5, 0, 52); tone(74, 0.13, 'sine', 0.38, 0.16, 50); }),
    step: play(() => noise(0.045, 0.11, 'lowpass', 620)),
    guard: play(() => { tone(620, 0.1, 'square', 0.12, 0, 900); tone(170, 0.2, 'triangle', 0.35, 0, 70); noise(0.09, 0.3, 'lowpass', 1200); }),
    lost: play(() => { [660, 520, 390, 262].forEach((f, i) => tone(f, 0.18, 'square', 0.1, i * 0.09)); }),
    spin: play(() => noise(0.14, 0.12, 'bandpass', 2400)),
    tick: play(() => tone(900, 0.06, 'square', 0.08)),
    end: play(() => { [523, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, i === 6 ? 0.9 : 0.2, 'triangle', 0.26, i * 0.16)); }),
  };
})();
