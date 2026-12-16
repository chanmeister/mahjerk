/* =====================================================================
   Mahjong Sound Effects  (Web Audio, synthesised — no audio files)
   ---------------------------------------------------------------------
   MJSfx.play(name)   – names below; unknown names are ignored
   MJSfx.setVolume(0..1), MJSfx.setMuted(bool), MJSfx.unlock()
   Audio starts on the first tap/click/key (browsers require a gesture).
   A new sound pack = replace this one file; play.js only calls play().
   Sounds:
     tile clatter : shuffle, deal, draw, discard, slam, select
     table        : dice, turn (your turn), prompt (you can claim),
                    button
     calls        : chow, pung, kong, flower, win, self, rob, drawGame
     results      : youWin, youLose
   ===================================================================== */
(function (root) {
  'use strict';
  let ctx = null, master = null, noiseBuf = null;
  let volume = 0.7, muted = false;

  function ensure() {
    if (ctx) return ctx;
    const AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain(); master.gain.value = muted ? 0 : volume; master.connect(ctx.destination);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    } catch (e) { ctx = null; }
    return ctx;
  }
  function unlock() { const c = ensure(); if (c && c.state === 'suspended') c.resume().catch(() => {}); }
  if (root.addEventListener) for (const ev of ['pointerdown', 'keydown', 'touchstart'])
    root.addEventListener(ev, unlock, { capture: true, passive: true });

  const rnd = (a, b) => a + Math.random() * (b - a);

  /* ---------------------------- voices ---------------------------- */
  // A tile hitting the table: a filtered noise crack plus a short body knock.
  function clack(t, o = {}) {
    const pitch = (o.pitch || 1) * rnd(0.92, 1.08), gain = o.gain || 0.5;
    const n = ctx.createBufferSource(); n.buffer = noiseBuf; n.playbackRate.value = rnd(0.8, 1.2);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2600 * pitch; bp.Q.value = 1.4;
    const ng = ctx.createGain(); ng.gain.setValueAtTime(gain, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.05 * (o.len || 1));
    n.connect(bp).connect(ng).connect(master); n.start(t, rnd(0, 0.3)); n.stop(t + 0.08);
    const os = ctx.createOscillator(); os.type = 'triangle';
    os.frequency.setValueAtTime(900 * pitch, t); os.frequency.exponentialRampToValueAtTime(380 * pitch, t + 0.04);
    const og = ctx.createGain(); og.gain.setValueAtTime(gain * 0.55, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.06 * (o.len || 1));
    os.connect(og).connect(master); os.start(t); os.stop(t + 0.1);
    if (o.thump) {
      const th = ctx.createOscillator(); th.type = 'sine';
      th.frequency.setValueAtTime(160, t); th.frequency.exponentialRampToValueAtTime(60, t + 0.12);
      const tg = ctx.createGain(); tg.gain.setValueAtTime(o.thump, t); tg.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      th.connect(tg).connect(master); th.start(t); th.stop(t + 0.2);
    }
  }
  // A bell / chime partial stack.
  function bell(t, f, o = {}) {
    const g = ctx.createGain(); const len = o.len || 1.2, gain = o.gain || 0.18;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    g.connect(master);
    for (const [mult, amp] of o.partials || [[1, 1], [2.76, 0.35], [5.4, 0.12]]) {
      const os = ctx.createOscillator(); os.type = 'sine'; os.frequency.value = f * mult;
      const pg = ctx.createGain(); pg.gain.value = amp; os.connect(pg).connect(g); os.start(t); os.stop(t + len + 0.05);
    }
  }
  // A gong: low inharmonic partials with a slow swell and long tail.
  function gong(t, o = {}) {
    const f = o.f || 110, len = o.len || 2.4, gain = o.gain || 0.32;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len); g.connect(master);
    for (const [m, a] of [[1, 1], [1.48, 0.6], [2.03, 0.45], [2.74, 0.3], [3.9, 0.18], [5.1, 0.1]]) {
      const os = ctx.createOscillator(); os.type = 'sine';
      os.frequency.setValueAtTime(f * m * 0.985, t); os.frequency.linearRampToValueAtTime(f * m, t + 0.4);
      const pg = ctx.createGain(); pg.gain.value = a; os.connect(pg).connect(g); os.start(t); os.stop(t + len + 0.05);
    }
    const n = ctx.createBufferSource(); n.buffer = noiseBuf;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1200;
    const ng = ctx.createGain(); ng.gain.setValueAtTime(gain * 0.5, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    n.connect(lp).connect(ng).connect(master); n.start(t); n.stop(t + 0.2);
  }
  // A wood block knock (for chow/pung calls).
  function block(t, f, gain = 0.35) {
    const os = ctx.createOscillator(); os.type = 'sine'; os.frequency.setValueAtTime(f * 1.6, t); os.frequency.exponentialRampToValueAtTime(f, t + 0.02);
    const g = ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    os.connect(g).connect(master); os.start(t); os.stop(t + 0.15);
    clack(t, { pitch: f / 600, gain: gain * 0.5, len: 0.6 });
  }
  function tone(t, f, len, gain = 0.15, type = 'triangle') {
    const os = ctx.createOscillator(); os.type = type; os.frequency.value = f;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    os.connect(g).connect(master); os.start(t); os.stop(t + len + 0.05);
  }

  /* ---------------------------- sounds ---------------------------- */
  // Pentatonic (G major) for chimes and fanfares.
  const N = (semi) => 392 * Math.pow(2, semi / 12);
  const SOUNDS = {
    shuffle(t) { for (let i = 0; i < 26; i++) clack(t + i * rnd(0.025, 0.05), { gain: rnd(0.12, 0.3), pitch: rnd(0.7, 1.2) }); },
    deal(t) { for (let i = 0; i < 4; i++) clack(t + i * 0.045, { gain: 0.22, pitch: 1.1 }); },
    draw(t) { clack(t, { gain: 0.22, pitch: 1.15, len: 0.7 }); },
    select(t) { clack(t, { gain: 0.12, pitch: 1.5, len: 0.5 }); },
    discard(t) { clack(t, { gain: 0.5, thump: 0.12 }); },
    slam(t) { clack(t, { gain: 0.7, thump: 0.3, pitch: 0.85 }); clack(t + 0.03, { gain: 0.25, pitch: 1.2 }); },
    dice(t) { let x = 0; for (let i = 0; i < 9; i++) { x += rnd(0.04, 0.09) * (1 + i * 0.12); clack(t + x, { gain: 0.35 * (1 - i / 11), pitch: rnd(1.3, 1.7), len: 0.6 }); } },
    turn(t) { bell(t, N(7), { gain: 0.1, len: 0.6 }); bell(t + 0.11, N(12), { gain: 0.1, len: 0.8 }); },
    prompt(t) { bell(t, N(9), { gain: 0.12, len: 0.5 }); bell(t + 0.08, N(9), { gain: 0.08, len: 0.5 }); },
    button(t) { clack(t, { gain: 0.08, pitch: 1.8, len: 0.4 }); },
    chow(t) { block(t, 520); block(t + 0.1, 640); },
    pung(t) { block(t, 440, 0.45); block(t + 0.09, 440, 0.4); block(t + 0.18, 560, 0.45); },
    kong(t) { block(t, 400, 0.45); gong(t + 0.05, { f: 140, len: 1.4, gain: 0.22 }); },
    flower(t) { [12, 16, 19, 24].forEach((s, i) => bell(t + i * 0.06, N(s), { gain: 0.06, len: 0.7 })); },
    win(t) { gong(t, { f: 98, len: 3, gain: 0.38 }); [0, 4, 7, 12, 16].forEach((s, i) => bell(t + 0.25 + i * 0.09, N(s), { gain: 0.09, len: 1.2 })); },
    self(t) { SOUNDS.win(t); },
    rob(t) { block(t, 700, 0.4); SOUNDS.win(t + 0.12); },
    drawGame(t) { tone(t, N(-5), 0.5, 0.12); tone(t + 0.28, N(-10), 0.9, 0.12); },
    youWin(t) { [0, 4, 7, 12, 7, 12, 16].forEach((s, i) => bell(t + i * 0.1, N(s), { gain: 0.1, len: i === 6 ? 1.6 : 0.6 })); },
    youLose(t) { tone(t, N(-3), 0.35, 0.1, 'sine'); tone(t + 0.2, N(-8), 0.7, 0.1, 'sine'); }
  };

  const MJSfx = {
    play(name, delay = 0) {
      if (muted || !SOUNDS[name]) return;
      const c = ensure(); if (!c || c.state !== 'running') return;
      try { SOUNDS[name](c.currentTime + 0.005 + delay / 1000); } catch (e) { /* never break the game for a sound */ }
    },
    setVolume(v) { volume = Math.max(0, Math.min(1, +v)); if (master) master.gain.value = muted ? 0 : volume; },
    setMuted(m) { muted = !!m; if (master) master.gain.value = muted ? 0 : volume; },
    get muted() { return muted; },
    unlock,
    names: Object.keys(SOUNDS)
  };
  root.MJSfx = MJSfx;
})(typeof globalThis !== 'undefined' ? globalThis : this);
