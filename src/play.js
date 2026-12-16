/* =====================================================================
   Play tab — the animated table: you (seat 0) vs 3 bots.
   ---------------------------------------------------------------------
   Talks to the game only through the public MJGame / MJBots API:
     match.nextHand() · hand.step() · hand.act() · hand.view(0) ·
     hand.events[] · hand.wall.position(seq) · match.finishHand()
   and to tiles only through MJTileArt (sprites) and MJApp.tileHTML
   (result screens). Layers inside this file:
     Settings / Persist – options (localStorage mj.play) and the saved
                          match: config + seed + list of your actions,
                          replayed deterministically on load
     Model              – where every physical tile (wall seq) is now,
                          updated by apply(event)
     Layout             – geometry for the table size → a placement
                          {x,y,w,h,rot,face,z} for every tile
     Sprites            – one DOM element per tile; moving a tile is a
                          CSS transition to its new placement
     Driver             – pump(): animate new events in order, step the
                          hand, stop when you must act or the hand ends
     UI                 – top bar, action bar, prompts, hint, end screen,
                          standings, options
   ===================================================================== */
(function () {
  'use strict';
  const { Tiles } = MJ;
  const App = () => window.MJApp;
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ZH = { E: '東', S: '南', W: '西', N: '北' };
  const WN = { E: 'East', S: 'South', W: 'West', N: 'North' };
  const KEY = 'mj.play';
  const STYLE_LABEL = { balanced: 'Balanced — a steady all-rounder', speed: 'Quick wins — goes for fast, small hands', bigHands: 'Big hands — chases high-scoring hands' };
  const TEMPER_LABEL = { aggressive: 'Bold — claims a lot, rarely backs off', normal: 'Normal', conservative: 'Careful — keeps the hand closed, defends early' };
  const CALL = {
    chow: ['上', 'Chow'], pung: ['碰', 'Pung'], kong: ['槓', 'Kong'], win: ['食糊', 'Win'], self: ['自摸', 'Self-drawn'],
    rob: ['搶槓', 'Robbed the kong'], flower: ['花', 'Flower'], draw: ['流局', 'Drawn hand']
  };

  /* ============================ Settings ============================ */
  const DEFAULTS = () => ({
    you: 'You',
    bots: [
      { name: 'Ah Wing', style: 'balanced', temperament: 'normal' },
      { name: 'Mei Ling', style: 'bigHands', temperament: 'aggressive' },
      { name: 'Uncle Lam', style: 'speed', temperament: 'conservative' }
    ],
    length: 'east', hands: 8, multipleWin: 'headBump', dealerStaysOnDraw: true, speed: 'normal', theme: 'auto', sound: true, volume: 70
  });
  function loadStore() { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } }
  function saveStore() { if (window.__mjFrozen) return; try { localStorage.setItem(KEY, JSON.stringify({ settings: S.settings, match: S.desc })); } catch (e) { /* storage unavailable */ } }
  function normSettings(s) {
    const d = DEFAULTS(); s = Object.assign(d, s || {});
    s.bots = [0, 1, 2].map(i => Object.assign({}, d.bots[i], (s.bots || [])[i] || {}));
    return s;
  }

  /* ============================== Sound ============================== */
  // play.js only names sounds; MJSfx (sfx.js) owns how they sound.
  const sfx = (n, delay) => { try { if (globalThis.MJSfx) globalThis.MJSfx.play(n, delay); } catch (e) {} };
  function applySound() {
    const X = globalThis.MJSfx; if (!X) return;
    X.setMuted(!S.settings.sound); X.setVolume((+S.settings.volume || 0) / 100);
  }
  const CALL_SFX = { flower: 'flower', chow: 'chow', pung: 'pung', kong: 'kong', rob: 'rob', self: 'self', win: 'win', draw: 'drawGame' };

  /* ============================== State ============================== */
  const S = {
    settings: normSettings(loadStore().settings),
    desc: null,          // saved match: { v, seed, rules, names, bots, opts, actions[], handsStarted }
    match: null, hand: null, hintBot: null,
    gen: 0, cursor: 0, pumping: false,
    M: null,             // table model (see apply)
    spr: {},             // seq → sprite
    geo: null,
    waiting: null, selected: null, hint: null, prefSeq: null,
    visible: false, visWaiters: [], instant: false, endView: null
  };
  let el = {};           // DOM roots

  /* ============================== Timing ============================= */
  const T = { build: 650, dice: 1100, brk: 520, deal: 230, dealGap: 45, sort: 280, flower: 420, draw: 260, think: [420, 900],
    discard: 300, claimPause: 260, callout: 780, claimMove: 380, kong: 420, reveal: 650, endPause: 900 };
  const reduced = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const factor = () => (S.settings.speed === 'fast' ? 0.42 : 1) * (reduced() ? 0.5 : 1);
  const D = (ms) => Math.round(ms * factor());
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const think = () => D(T.think[0] + Math.random() * (T.think[1] - T.think[0]));
  const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  function whenVisible() { return S.visible ? Promise.resolve() : new Promise(r => S.visWaiters.push(r)); }

  /* ============================== Match ============================== */
  const unit = () => (MJ.STYLES[rules().styleId] || {}).unit || 'faan';
  const rules = () => (S.desc ? S.desc.rules : App().getRules());
  const name = (p) => (S.desc ? S.desc.names[p] : [S.settings.you, ...S.settings.bots.map(b => b.name)][p]) || ['You', 'Right', 'Across', 'Left'][p];
  const amt = (n) => App().fmtAmount(n, rules());
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '±') + App().fmtAmount(Math.abs(n), rules());
  const poss = (p) => (p === 0 ? 'your' : esc(name(p)) + '’s');
  const inProgress = () => !!(S.match && !S.match.over && S.hand);

  function buildMatch(desc) {
    const seats = [null].concat(desc.bots.map((b, i) => MJBots.create({ name: b.name, style: b.style, temperament: b.temperament, seed: (desc.seed ^ Math.imul(0x9E3779B1, i + 1)) >>> 0 })));
    S.hintBot = MJBots.create({ name: 'Hint', style: 'balanced', temperament: 'normal', seed: 12345 });
    return new MJGame.Match({ rules: desc.rules, seats, names: desc.names, seed: desc.seed, opts: desc.opts });
  }
  function newMatch() {
    const st = S.settings;
    const length = st.length === 'hands' ? clamp(Math.round(+st.hands || 8), 1, 99) : st.length;
    S.desc = {
      v: 1, seed: (Math.random() * 2 ** 32) >>> 0, rules: App().getRules(),
      names: [st.you || 'You'].concat(st.bots.map((b, i) => b.name || ['Right', 'Across', 'Left'][i])),
      bots: st.bots.map(b => ({ style: b.style, temperament: b.temperament, name: b.name })),
      opts: { length, multipleWin: st.multipleWin, dealerStaysOnDraw: !!st.dealerStaysOnDraw },
      actions: [], handsStarted: 0
    };
    S.match = buildMatch(S.desc);
    startHand();
  }
  function startHand() {
    S.gen++; S.pumping = false;
    S.hand = S.match.nextHand();
    S.desc.handsStarted = S.match.handNo;
    S.cursor = 0; S.waiting = null; S.selected = null; S.hint = null; S.endView = null;
    saveStore();
    closeOverlay(); renderBar(); setAction('');
    pump();
  }
  /** Rebuild the saved match by replaying your recorded actions (the game is fully seeded). */
  function restore(desc) {
    const m = buildMatch(desc), acts = desc.actions || [];
    let ai = 0, h = m.nextHand();
    for (let guard = 0; guard < 400000; guard++) {
      const r = h.step();
      if (r.waiting) { if (r.waiting.seat !== 0) throw new Error('replay: bot waiting'); if (ai < acts.length) { h.act(0, acts[ai++]); continue; } break; }
      if (r.ended) {
        m.finishHand();
        if (m.handNo < desc.handsStarted && !m.over) { h = m.nextHand(); continue; }
        break;
      }
    }
    if (ai !== acts.length) throw new Error('replay: actions left over');
    S.desc = desc; S.match = m; S.hand = h;
    S.gen++; S.pumping = false; S.cursor = 0; S.waiting = null; S.selected = null; S.hint = null;
    // Lay the table out instantly from the hand's events so far.
    S.instant = true;
    while (S.cursor < h.events.length) apply(h.events[S.cursor++]);
    S.instant = false;
    layoutNow();
    renderBar();
    pump();
  }
  function quitMatch() {
    S.gen++; S.pumping = false; S.desc = null; S.match = null; S.hand = null; S.M = null; S.waiting = null;
    clearSprites(); saveStore(); renderBar(); setAction(''); renderStatic(); showStart();
  }

  /* ============================== Model ============================== */
  // M.seats[p] = { hand:[seq] (concealed, excluding drawn), drawn:seq|null, melds:[{type,seqs,side,concealed,added}],
  //               flowers:[seq], river:[seq], revealed }
  const sp = (seq) => S.spr[seq];
  const codeOf = (seq) => S.spr[seq].code;
  const isDealEvent = (e) => e && (e.t === 'deal' || e.t === 'flower' || (e.t === 'draw' && e.reason === 'flower'));
  function take(p, code, pref) {
    const s = S.M.seats[p];
    const ok = (q) => q != null && codeOf(q) === code;
    let pick = null;
    if (p === 0 && ok(S.prefSeq) && (S.prefSeq === s.drawn || s.hand.includes(S.prefSeq))) pick = S.prefSeq;
    else if (pref === 'drawn' && ok(s.drawn)) pick = s.drawn;
    else {
      const cand = s.hand.filter(ok);
      if (cand.length) pick = p === 0 ? cand[cand.length - 1] : cand[Math.floor(Math.random() * cand.length)];
      else if (ok(s.drawn)) pick = s.drawn;
    }
    if (pick == null) throw new Error('table lost track of ' + code + ' for seat ' + p);
    if (pick === s.drawn) s.drawn = null; else s.hand.splice(s.hand.indexOf(pick), 1);
    return pick;
  }
  function mergeDrawn(p) {
    const s = S.M.seats[p];
    if (s.drawn == null) return;
    if (p === 0) s.hand.push(s.drawn);
    else s.hand.splice(Math.floor(Math.random() * (s.hand.length + 1)), 0, s.drawn);   // bots tuck it in anywhere
    s.drawn = null;
  }
  function apply(e) {
    const M = S.M;
    switch (e.t) {
      case 'handStart': {
        clearSprites();
        S.M = {
          info: e, seats: [0, 1, 2, 3].map(() => ({ hand: [], drawn: null, melds: [], flowers: [], river: [], revealed: false })),
          wall: new Set(), dealing: true, sorted: false, breakOpen: false, lastDiscard: null, pendingAdd: null, winSeq: null,
          turn: e.dealer, total: e.wallSize, claimable: null, ended: false
        };
        for (let q = 0; q < e.wallSize; q++) { S.M.wall.add(q); makeSprite(q); }
        if (S.instant) S.M.breakOpen = true;
        renderStatic();
        return;
      }
      case 'deal':
        e.seqs.forEach((q, i) => { sp(q).code = e.tiles[i]; M.wall.delete(q); M.seats[e.p].hand.push(q); });
        break;
      case 'draw': {
        sp(e.seq).code = e.tile; M.wall.delete(e.seq);
        const s = M.seats[e.p];
        if (M.dealing) s.hand.push(e.seq);
        else { mergeDrawn(e.p); s.drawn = e.seq; }
        M.turn = e.p;
        break;
      }
      case 'flower': M.seats[e.p].flowers.push(take(e.p, e.tile, 'drawn')); break;
      case 'discard': {
        const q = take(e.p, e.tile, e.tsumogiri ? 'drawn' : 'hand');
        mergeDrawn(e.p);
        M.seats[e.p].river.push(q); M.lastDiscard = q; M.turn = e.p;
        S.prefSeq = null;
        break;
      }
      case 'claim': {
        const rq = M.seats[e.from].river.pop();
        const s = M.seats[e.p];
        mergeDrawn(e.p);
        let used = false;
        const seqs = e.meld.tiles.map(t => { if (!used && t === e.tile) { used = true; return rq; } return take(e.p, t, 'hand'); });
        // The claimed tile lies sideways: left end if from your left, middle if from across, right end if from your right.
        const rel = (e.from - e.p + 4) % 4, others = seqs.filter(q => q !== rq);
        const order = rel === 3 ? [rq].concat(others) : rel === 2 ? [others[0], rq].concat(others.slice(1)) : others.concat([rq]);
        s.melds.push({ type: e.type, seqs: order, side: rq, concealed: false, added: null });
        M.lastDiscard = null; M.turn = e.p;
        break;
      }
      case 'kongAttempt': {
        const q = take(e.p, e.tile, 'drawn');
        mergeDrawn(e.p);
        const m = M.seats[e.p].melds.find(x => x.type === 'pung' && codeOf(x.seqs[0]) === e.tile);
        if (m) m.added = q;
        M.pendingAdd = { p: e.p, seq: q, meld: m };
        break;
      }
      case 'kong': {
        const s = M.seats[e.p];
        if (e.kind === 'concealed') {
          const seqs = [0, 1, 2, 3].map(() => take(e.p, e.tile, 'hand'));
          mergeDrawn(e.p);
          s.melds.push({ type: 'kong', seqs, side: null, concealed: true, added: null });
        } else {
          const m = s.melds.find(x => x.type === 'pung' && codeOf(x.seqs[0]) === e.tile);
          if (m) { m.type = 'kong'; if (m.added == null && M.pendingAdd) m.added = M.pendingAdd.seq; }
          M.pendingAdd = null;
        }
        M.turn = e.p;
        break;
      }
      case 'win': {
        const s = M.seats[e.p];
        let q = null;
        if (e.winType === 'self') {
          if (s.drawn != null && codeOf(s.drawn) === e.tile) q = s.drawn;
          else { q = take(e.p, e.tile, 'hand'); mergeDrawn(e.p); s.drawn = q; }
        } else if (M.winSeq == null) {
          if (e.robbing && M.pendingAdd) { q = M.pendingAdd.seq; if (M.pendingAdd.meld) M.pendingAdd.meld.added = null; M.pendingAdd = null; }
          else q = M.seats[e.from].river.pop();
          mergeDrawn(e.p); s.drawn = q;
        }
        if (q != null) M.winSeq = q;
        s.revealed = true; M.turn = e.p; M.lastDiscard = null;
        break;
      }
      case 'drawGame': M.seats.forEach(s => { s.revealed = true; }); break;
      case 'handEnd': M.ended = true; break;
    }
    // End of the deal: everyone arranges their tiles.
    if (M && M.dealing && e.t !== 'handStart') {
      const next = S.hand.events[e.id + 1];
      if (!isDealEvent(next)) { M.dealing = false; M.sorted = true; M.breakOpen = true; }
    }
  }

  /* ============================== Layout ============================= */
  // Seat frames: ax = the player's right, ay = outward (towards the player). rot = tile rotation for that seat.
  const FR = [
    { r: 0, ax: [1, 0], ay: [0, 1] }, { r: -90, ax: [0, -1], ay: [1, 0] },
    { r: 180, ax: [-1, 0], ay: [0, -1] }, { r: 90, ax: [0, 1], ay: [-1, 0] }
  ];
  const at = (o, s, a, b) => [o[0] + a * FR[s].ax[0] + b * FR[s].ay[0], o[1] + a * FR[s].ax[1] + b * FR[s].ay[1]];

  const riverMax = () => (S.M ? Math.max(0, ...S.M.seats.map(st => st.river.length)) : 0);
  function computeGeo() {
    const W = el.table.clientWidth, H = el.table.clientHeight;
    if (!W || !H) return null;
    const pad = clamp(Math.round(W * 0.012), 8, 14);
    const tw = clamp((W - 2 * pad) / 14.9, 22, 52), th = tw * 1.34;          // your hand
    const mt = clamp(tw * 0.74, 16, 34), mh = mt * 1.34;                      // your melds
    const bm = clamp(Math.min(W, H) / 27, 12, 25), bmh = bm * 1.34;           // bots' melds / revealed hands
    const bw = bm * 1.05, bt = Math.max(6, bm * 0.5);                         // bots' standing tiles
    const g = 6;
    const topD = bt + 3 + bmh, sideD = bt + 3 + bmh, botD = th + 4 + mh;
    const cx0 = pad + sideD + g, cx1 = W - pad - sideD - g, cy0 = pad + topD + g, cy1 = H - pad - botD - g - 4;
    const Wc = cx1 - cx0, Hc = cy1 - cy0;
    const chipW = clamp(W * 0.24, 84, 150), chipH = 34;
    let Wr, Hr;
    if (Wc <= Hc * 1.05) { Wr = Wc; Hr = Math.min(Hc - 2 * (chipH + 6), Wc * 1.25); }
    else { Hr = Hc; Wr = Math.min(Wc - 2 * (chipW + 10), Hc * 1.6); }
    Wr = Math.max(Wr, 200); Hr = Math.max(Hr, 200);
    const cx = (cx0 + cx1) / 2, cy = (cy0 + cy1) / 2;
    // Narrow (phone) tables use a slightly thinner wall so the rivers get the room.
    const narrow = Math.min(Wr, Hr) < 420, dk = narrow ? 1.46 : 1.62, dp = narrow ? 2 : 4;
    let wt = Math.min(Wr, Hr) / 20, d = 0;
    for (let i = 0; i < 4; i++) { d = wt * dk + dp; wt = Math.min((Wr - d) / 18, (Hr - d) / 18) * 0.95; }
    const lift = wt * (narrow ? 0.18 : 0.26);
    const spH = (Wr - d) / 18, spV = (Hr - d) / 18;
    const iW = Wr - 2 * d - 8, iH = Hr - 2 * d - 8;
    // Plan the rivers for at least 18 discards each; when a river outgrows the plan,
    // placements() calls computeGeo() again and the rivers tighten (never over the wall).
    const cap = Math.max(18, Math.ceil(riverMax() / 3) * 3);
    let best = null;
    for (let Lt = 5; Lt <= 12; Lt++) for (let Ls = 5; Ls <= 14; Ls++) {
      const Rt = Math.ceil(cap / Lt), Rs = Math.ceil(cap / Ls);
      const rw = Math.min(iW / (Lt + 2 * Rs * 1.36), iH / (Ls + 2 * Rt * 1.36));
      if (!best || rw > best.rw + 0.4) best = { Lt, Ls, rw };
    }
    const rw = Math.min(best.rw, mt * 1.05), rh = rw * 1.36;
    return {
      W, H, pad, tw, th, mt, mh, bm, bmh, bw, bt, cx0, cx1, cy0, cy1, cx, cy, Wr, Hr, wt, d, lift, spH, spV, chipW, chipH,
      cap, Lt: best.Lt, Ls: best.Ls, rw, rh, boxW: best.Lt * rw, boxH: best.Ls * rw,
      O: [[W / 2, H - pad], [W - pad, cy], [W / 2, pad], [pad, cy]],
      L: [W - 2 * pad, Hc + 2 * g, W - 2 * pad, Hc + 2 * g]
    };
  }

  function wallPlace(q) {
    const G = S.geo, pos = S.hand.wall.position(q), s = pos.side;
    const half = (s % 2 === 0 ? G.Hr : G.Wr) / 2 - G.d / 2, spc = s % 2 === 0 ? G.spH : G.spV;
    let [x, y] = at([G.cx, G.cy], s, -G.d / 2 + (pos.stack - 8.5) * spc, half);
    // The break: the replacement end of the wall is pushed a little apart.
    const stacks = S.M.total / 2;
    if (S.M.breakOpen && (q >> 1) >= stacks - 4) [x, y] = at([x, y], s, G.wt * 0.5, 0);
    if (pos.level === 1) y -= G.lift;
    return { x, y, w: G.wt, h: G.wt * 1.3, r: FR[s].r, face: 'back', z: 10 + pos.level };
  }

  function placements() {
    let G = S.geo; const M = S.M, out = {};
    if (!G || !M) return out;
    if (riverMax() > G.cap) { G = S.geo = computeGeo(); renderStatic(); }
    for (const q of M.wall) out[q] = wallPlace(q);
    // rivers, growing outward from the centre box
    for (let s = 0; s < 4; s++) {
      const L = s % 2 === 0 ? G.Lt : G.Ls, edge = (s % 2 === 0 ? G.boxH : G.boxW) / 2;
      M.seats[s].river.forEach((q, i) => {
        const line = Math.floor(i / L), col = i % L;
        const [x, y] = at([G.cx, G.cy], s, -L * G.rw / 2 + (col + 0.5) * G.rw, edge + 2 + (line + 0.5) * G.rh);
        out[q] = { x, y, w: G.rw * 0.95, h: G.rw * 1.27, r: FR[s].r, face: 'up', z: 20 + line,
          cls: 'river' + (q === M.lastDiscard ? ' last' : '') + (q === M.claimable ? ' claimable' : '') };
      });
    }
    for (let s = 0; s < 4; s++) placeSeat(s, out);
    return out;
  }

  function sortSeqs(seqs) { return seqs.slice().sort((a, b) => Tiles.order(codeOf(a)) - Tiles.order(codeOf(b)) || a - b); }

  function placeSeat(s, out) {
    const G = S.geo, M = S.M, st = M.seats[s], O = G.O[s], L = G.L[s], r = FR[s].r;
    const me = s === 0, open = me || st.revealed;
    // hand row
    const tw = me ? G.tw : open ? G.bm : G.bw, thk = me ? G.th : open ? G.bmh : G.bt;
    const list = (me && M.sorted) || (open && !me) ? sortSeqs(st.hand) : st.hand.slice();
    const gap = st.drawn != null ? tw * (me ? 0.4 : 0.5) : 0;
    const total = list.length * tw + (st.drawn != null ? tw + gap : 0);
    const handZ = me ? 60 : 40;
    const myTurn = me && S.waiting && S.waiting.kind === 'turn';
    const put = (q, a, i) => {
      let b = -thk / 2;
      const sel = me && q === S.selected;
      if (sel) b -= G.tw * 0.3;
      const [x, y] = at(O, s, a, b);
      out[q] = { x, y, w: tw, h: open ? tw * 1.34 : thk, r, face: open ? 'up' : 'stand', z: handZ + i,
        cls: (me ? 'mine' : '') + (sel ? ' sel' : '') + (S.hint && S.hint.seq === q ? ' hint' : '') + (q === M.winSeq ? ' win' : '') + (myTurn ? ' live' : '') };
      if (!open) out[q].h = thk;
    };
    list.forEach((q, i) => put(q, -total / 2 + (i + 0.5) * tw, i));
    if (st.drawn != null) put(st.drawn, total / 2 - tw / 2, list.length + 1);
    // meld row: melds from the player's right end, flowers from the left end
    const mt = me ? G.mt : G.bm, mh = mt * 1.34;
    const bRow = -(thk + (me ? 4 : 3) + mh / 2);
    // melds grow leftwards from the right end of a full hand; flowers rightwards from its left end
    const anchor = Math.min(L / 2, 14.6 * (me ? G.tw : G.bw) / 2 + mt * 0.5);
    let cur = anchor;
    for (const m of st.melds) {
      const foot = m.seqs.map(q => (q === m.side ? mh : mt));
      const width = foot.reduce((a, b) => a + b, 0) + (m.seqs.length - 1) * 1;
      let a = cur - width;
      m.seqs.forEach((q, i) => {
        const side = q === m.side, f = foot[i];
        const b = side ? bRow + (mh - mt) / 2 : bRow;
        const [x, y] = at(O, s, a + f / 2, b);
        const down = m.concealed && (i === 0 || i === 3);
        out[q] = { x, y, w: mt, h: mh, r: side ? r + 90 : r, face: down ? 'back' : 'up', z: 30, cls: q === M.winSeq ? 'win' : '' };
        if (side && m.added != null) {
          const [x2, y2] = at(O, s, a + f / 2, b - mt);
          out[m.added] = { x: x2, y: y2, w: mt, h: mh, r: r + 90, face: 'up', z: 31, cls: M.pendingAdd && M.pendingAdd.seq === m.added ? 'claimable' : '' };
        }
        a += f + 1;
      });
      cur -= width + mt * 0.35;
    }
    const fw = mt * 0.8, fh = fw * 1.34;
    let f0 = -anchor;
    if (f0 + st.flowers.length * (fw + 1) > cur + mt * 0.35 - 4) f0 = -L / 2;
    st.flowers.forEach((q, i) => {
      const [x, y] = at(O, s, f0 + (i + 0.5) * (fw + 1), bRow + (mh - fh) / 2);
      out[q] = { x, y, w: fw, h: fh, r, face: 'up', z: 30 };
    });
  }

  /* ============================== Sprites ============================ */
  function clearSprites() { for (const k in S.spr) S.spr[k].el.remove(); S.spr = {}; }
  function makeSprite(q) {
    const d = document.createElement('div');
    d.className = 'spr pre';
    d.dataset.seq = q;
    d.innerHTML = '<div class="in"></div>';
    el.table.appendChild(d);
    S.spr[q] = { seq: q, code: null, el: d, face: null, key: '', timer: 0 };
  }
  function faceHTML(face, code) { return face === 'up' ? MJTileArt.svg(code) : face === 'back' ? MJTileArt.back() : ''; }
  function setFace(o, face, animate) {
    const inner = o.el.firstChild;
    const swap = () => { inner.className = 'in ' + face; inner.innerHTML = faceHTML(face, o.code); };
    const visibleChange = (o.face === 'up') !== (face === 'up') && o.face != null;
    o.face = face;
    if (animate && visibleChange) {
      inner.classList.remove('flip'); void inner.offsetWidth; inner.classList.add('flip');
      inner.style.animationDuration = Math.max(120, Math.min(animate, 320)) + 'ms';
      setTimeout(swap, Math.max(60, Math.min(animate, 320) / 2));
    } else swap();
  }
  /** Move every tile to its placement. dur: ms (0 = instant); stagger: ms between moving tiles. */
  function render(dur = 0, stagger = 0) {
    if (!S.geo) return;
    const P = placements();
    let n = 0;
    for (const q in P) {
      const o = S.spr[q]; if (!o) continue;
      const p = P[q];
      const key = [p.x, p.y, p.w, p.h, p.r].map(v => Math.round(v * 10)).join(',');
      const moving = key !== o.key;
      const st = o.el.style;
      if (moving) {
        const delay = dur && stagger ? (n++) * stagger : 0;
        st.transitionDuration = dur ? dur + 'ms' : '0ms';
        st.transitionDelay = delay + 'ms';
        st.width = p.w + 'px'; st.height = p.h + 'px'; st.fontSize = (Math.min(p.w, p.h * 0.75) / 7.5) + 'px';
        st.transform = `translate3d(${p.x - p.w / 2}px,${p.y - p.h / 2}px,0) rotate(${p.r}deg)`;
        o.key = key;
        clearTimeout(o.timer); o.timer = 0;
        if (dur) {
          st.zIndex = 300 + n;
          o.timer = setTimeout(() => { o.timer = 0; st.zIndex = o.z; }, dur + delay);
        } else st.zIndex = p.z;
      } else if (!o.timer) st.zIndex = p.z;
      o.z = p.z;
      const live = !!(p.cls && p.cls.includes('live'));
      if (o.el.tabIndex !== (live ? 0 : -1)) o.el.tabIndex = live ? 0 : -1;
      if (o.face !== p.face) setFace(o, p.face, dur);
      const cls = 'spr ' + (p.cls || '') + (p.face === 'stand' ? ' standing' : '');
      if (o.el.className !== cls) o.el.className = cls;
    }
    renderStatic();
  }
  function layoutNow() {
    S.geo = computeGeo();
    if (!S.geo) return;
    for (const k in S.spr) S.spr[k].key = '';
    render(0);
  }

  /* ========================= Static table parts ====================== */
  function renderStatic() {
    const G = S.geo, M = S.M;
    if (!G) return;
    // chips (name, dealer, score) in the corners of the centre area
    const corner = [[G.cx0, G.cy1, 1, -1], [G.cx1, G.cy1, -1, -1], [G.cx1, G.cy0, -1, 1], [G.cx0, G.cy0, 1, 1]];
    for (let p = 0; p < 4; p++) {
      let c = el.table.querySelector(`.chip[data-p="${p}"]`);
      if (!c) { c = document.createElement('div'); c.className = 'chip'; c.dataset.p = p; el.table.appendChild(c); }
      const [x, y, sx, sy] = corner[p];
      c.style.left = (x + sx * (G.chipW / 2 + 2)) + 'px'; c.style.top = (y + sy * (G.chipH / 2 + 2)) + 'px'; c.style.width = G.chipW + 'px';
      const info = M && M.info, wind = info ? info.seatWinds[p] : null, dealer = info && info.dealer === p;
      const score = S.match ? S.match.scores[p] : 0;
      c.innerHTML = `<span class="nm">${wind ? `<b class="wd${dealer ? ' dl' : ''}" title="${WN[wind]}${dealer ? ' (dealer)' : ''}">${ZH[wind]}</b>` : ''}${esc(name(p))}</span>` +
        `<span class="sc ${score < 0 ? 'neg' : ''}">${S.match ? amt(score) : ''}</span>`;
      c.classList.toggle('on', !!(M && !M.ended && M.turn === p && !M.dealing));
      c.classList.toggle('hidden', !S.match);
    }
    // centre box: compass of seat winds, round wind, wall count
    let box = el.table.querySelector('.cbox');
    if (!box) { box = document.createElement('div'); box.className = 'cbox'; el.table.appendChild(box); }
    box.classList.toggle('hidden', !M);
    if (!M) return;
    Object.assign(box.style, { left: (G.cx - G.boxW / 2) + 'px', top: (G.cy - G.boxH / 2) + 'px', width: G.boxW + 'px', height: G.boxH + 'px' });
    const info = M.info;
    const fs = clamp(G.rw * 0.62, 10, 15);
    box.style.fontSize = fs + 'px';
    box.innerHTML = [0, 1, 2, 3].map(s => {
      const w = info.seatWinds[s];
      return `<span class="cw s${s}${M.turn === s && !M.ended && !M.dealing ? ' on' : ''}${info.dealer === s ? ' dl' : ''}">${ZH[w]}</span>`;
    }).join('') +
      `<div class="cmid"><div class="rw">${ZH[info.roundWind]}<small>${WN[info.roundWind]} round</small></div>` +
      `<div class="wl"><b>${M.wall.size}</b> left</div>` +
      `<div class="hn">Hand ${info.handNo}${info.streak ? ` · 連${info.streak}` : ''}</div></div>`;
  }

  /* ============================ Animations =========================== */
  function callout(p, kind, big = true) {
    const G = S.geo; if (!G) return Promise.resolve();
    const [zh, en] = CALL[kind];
    if (CALL_SFX[kind]) sfx(CALL_SFX[kind]);
    const c = document.createElement('div');
    c.className = 'callout' + (big ? '' : ' small') + ' k-' + kind;
    c.innerHTML = `<b lang="zh-Hant">${zh}</b><span>${en}</span>`;
    let x = G.cx, y = G.cy;
    if (p != null) { const O = G.O[p]; x = G.cx + (O[0] - G.cx) * 0.62; y = G.cy + (O[1] - G.cy) * 0.62; }
    c.style.left = x + 'px'; c.style.top = y + 'px';
    const ms = D(big ? T.callout : T.flower);
    c.style.animationDuration = Math.max(ms, 300) + 'ms';
    el.table.appendChild(c);
    setTimeout(() => c.remove(), Math.max(ms, 300) + 50);
    return sleep(ms * 0.45);
  }
  async function rollDice(dice) {
    const G = S.geo; sfx('dice');
    const box = document.createElement('div');
    box.className = 'dice';
    box.style.left = G.cx + 'px'; box.style.top = G.cy + 'px';
    const pips = (n) => { const on = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] }[n];
      return [...Array(9)].map((_, i) => `<i class="${on.includes(i) ? 'on' : ''}${n === 1 || n === 4 ? ' red' : ''}"></i>`).join(''); };
    box.innerHTML = dice.map(() => `<div class="die rolling"></div>`).join('') + `<div class="dt"></div>`;
    el.table.appendChild(box);
    el.table.classList.add('rolling');
    const dies = [...box.querySelectorAll('.die')];
    const total = D(T.dice);
    const t0 = performance.now();
    while (performance.now() - t0 < total * 0.75) {
      dies.forEach(d => { d.innerHTML = pips(1 + Math.floor(Math.random() * 6)); });
      await sleep(70);
    }
    dies.forEach((d, i) => { d.classList.remove('rolling'); d.innerHTML = pips(dice[i]); });
    const sum = dice.reduce((a, b) => a + b, 0);
    const side = S.M.info.seatWinds[S.hand.wall.breakSide];
    box.querySelector('.dt').textContent = `${dice.join(' + ')} = ${sum} · break ${S.hand.wall.breakSide === 0 ? 'your' : esc(name(S.hand.wall.breakSide)) + '’s'} wall`;
    await sleep(Math.max(250, total * 0.25) + D(500));
    return () => { box.remove(); el.table.classList.remove('rolling'); };
  }
  function breakMarker() {
    const G = S.geo, stacks = S.M.total / 2;
    const a = wallPlace(0), b = wallPlace((stacks - 1) * 2);
    const m = document.createElement('div');
    m.className = 'brk';
    m.style.left = (a.x + b.x) / 2 + 'px'; m.style.top = (a.y + b.y) / 2 + G.lift / 2 + 'px';
    m.style.animationDuration = Math.max(400, D(T.brk * 2)) + 'ms';
    el.table.appendChild(m);
    setTimeout(() => m.remove(), Math.max(400, D(T.brk * 2)));
  }

  async function animate(e, g) {
    const live = () => g === S.gen;
    const wasDealing = !!(S.M && S.M.dealing);
    const sortIfDealt = async () => { if (wasDealing && S.M && !S.M.dealing) { render(D(T.sort)); await sleep(D(T.sort)); } };
    switch (e.t) {
      case 'handStart': {
        apply(e);
        S.geo = computeGeo();
        // the four walls slide in from the edges
        const P = placements();
        for (const q in P) {
          const p = P[q], s = S.hand.wall.position(+q).side, o = S.spr[q];
          const [x, y] = at([p.x, p.y], s, 0, S.geo.H * 0.25);
          Object.assign(o.el.style, { width: p.w + 'px', height: p.h + 'px', transitionDuration: '0ms', transitionDelay: '0ms',
            transform: `translate3d(${x - p.w / 2}px,${y - p.h / 2}px,0) rotate(${p.r}deg)`, fontSize: (p.w / 7.5) + 'px' });
          o.key = 'pre';
        }
        renderBar(); setAction(`<span class="msg">Hand ${e.handNo} · ${e.dealer === 0 ? 'you deal' : esc(name(e.dealer)) + ' deals'}${e.streak ? ` (dealer streak ${e.streak})` : ''}</span>`);
        await frame(); if (!live()) return;
        render(D(T.build), 0.6); sfx('shuffle');
        await sleep(D(T.build) + 100); if (!live()) return;
        const done = await rollDice(e.dice); if (!live()) return done();
        breakMarker();
        S.M.breakOpen = true; render(D(T.brk));
        await sleep(D(T.brk)); done();
        return;
      }
      case 'deal':
        apply(e); render(D(T.deal), D(28)); sfx('deal', D(T.deal) * 0.6);
        await sleep(D(T.deal) + D(28) * 3 + D(T.dealGap));
        await sortIfDealt();
        return;
      case 'flower':
        await callout(e.p, 'flower', false); if (!live()) return;
        apply(e); render(D(T.flower)); await sleep(D(T.flower));
        return;
      case 'draw':
        apply(e); render(D(T.draw)); sfx('draw', D(T.draw) * 0.7); await sleep(D(T.draw));
        await sortIfDealt();
        return;
      case 'discard':
        if (e.p !== 0) { setStatus(e.p); await sleep(think()); if (!live()) return; }
        apply(e); render(D(T.discard)); sfx('discard', D(T.discard) * 0.8); await sleep(D(T.discard));
        return;
      case 'claim':
        await sleep(D(T.claimPause)); if (!live()) return;
        await callout(e.p, e.type); if (!live()) return;
        apply(e); render(D(T.claimMove)); sfx('slam', D(T.claimMove) * 0.8); await sleep(D(T.claimMove) + D(200));
        return;
      case 'kongAttempt':
        if (e.p !== 0) { setStatus(e.p); await sleep(think()); if (!live()) return; }
        await callout(e.p, 'kong'); if (!live()) return;
        apply(e); render(D(T.kong)); sfx('slam', D(T.kong) * 0.8); await sleep(D(T.kong));
        return;
      case 'kong':
        if (e.kind === 'concealed') {
          if (e.p !== 0) { setStatus(e.p); await sleep(think()); if (!live()) return; }
          await callout(e.p, 'kong'); if (!live()) return;
        }
        apply(e); render(D(T.kong)); await sleep(D(T.kong));
        return;
      case 'win':
        await sleep(D(T.claimPause)); if (!live()) return;
        await callout(e.p, e.robbing ? 'rob' : e.winType === 'self' ? 'self' : 'win'); if (!live()) return;
        apply(e); render(D(T.claimMove)); await sleep(D(T.claimMove));
        render(D(T.reveal), D(40)); await sleep(D(T.reveal) + D(400));
        return;
      case 'drawGame':
        await callout(null, 'draw'); if (!live()) return;
        apply(e); render(D(T.reveal), D(20)); await sleep(D(T.reveal) + D(400));
        return;
      case 'handEnd':
        apply(e); renderStatic();
        if (e.result && e.result.deltas) sfx(e.result.deltas[0] > 0 ? 'youWin' : e.result.deltas[0] < 0 ? 'youLose' : 'button', 250);
        await sleep(D(T.endPause));
        return;
      default: apply(e); render(D(T.draw));
    }
  }

  /* ============================== Driver ============================= */
  async function pump() {
    if (S.pumping || !S.hand) return;
    S.pumping = true;
    const g = S.gen;
    try {
      for (;;) {
        await whenVisible(); if (g !== S.gen) return;
        const h = S.hand;
        if (S.cursor < h.events.length) {
          const e = h.events[S.cursor++];
          if (!S.geo && e.t !== 'handStart') S.geo = computeGeo();
          await animate(e, g); if (g !== S.gen) return;
          continue;
        }
        if (h.result) {
          if (!h.result.applied) S.match.finishHand();
          saveStore(); renderStatic(); renderBar();
          showEnd();
          return;
        }
        if (h.pending && h.pending.seat === 0) { showPrompt(h.pending); return; }
        h.step();
      }
    } catch (err) {
      console.error(err);
      setAction(`<span class="msg err">Something went wrong at the table: ${esc(err.message)}</span>`);
    } finally { if (g === S.gen) S.pumping = false; }
  }
  function act(a) {
    const h = S.hand;
    if (!h || !h.pending || h.pending.seat !== 0) return;
    const rec = { type: a.type }; if (a.tile) rec.tile = a.tile; if (a.tiles) rec.tiles = a.tiles.slice();
    S.desc.actions.push(rec);
    h.act(0, rec);
    saveStore();
    S.waiting = null; S.selected = null; S.hint = null;
    if (S.M) S.M.claimable = null;
    setAction('');
    pump();
  }

  /* ============================ Prompts ============================== */
  const miniTiles = (tiles) => `<span class="mini">${tiles.map(t => App().tileHTML(t, 'xs')).join('')}</span>`;
  const faanLabel = (w) => w.best.special ? '★ Special' : `${w.best.faan} ${unit()}`;
  function setAction(html) { el.act.innerHTML = html; }
  function setStatus(p) { setAction(`<span class="msg">${esc(name(p))} is thinking…</span>`); }

  function showPrompt(o) {
    S.waiting = o; S.hint = null; sfx(o.kind === 'turn' ? 'turn' : 'prompt');
    const btn = (k, label, cls = '') => `<button class="pbtn ${cls}" data-k="${esc(k)}">${label}</button>`;
    let msg = '', b = [];
    if (o.kind === 'turn') {
      S.M.turn = 0;
      msg = o.win ? 'You can win! Or tap a tile to discard.' : 'Your turn — tap a tile to pick it, tap again to discard.';
      if (o.win) b.push(btn('win', `<b lang="zh-Hant">自摸</b> Win · ${faanLabel(o.win)}`, 'win'));
      for (const k of o.kongs) b.push(btn('kong:' + k.tile, `<b lang="zh-Hant">槓</b> Kong ${miniTiles([k.tile])}`, 'call'));
      b.push(btn('discard', 'Discard', 'go' + (S.selected == null ? ' dis' : '')));
    } else {
      const who = esc(name(o.from)), tn = esc(Tiles.englishName(o.tile));
      if (o.kind === 'rob') { msg = `${who} is adding a kong with ${tn} — rob it?`; S.M.claimable = S.M.pendingAdd ? S.M.pendingAdd.seq : null; }
      else { msg = `${who} discarded ${tn}.`; S.M.claimable = S.M.lastDiscard; }
      if (o.win) b.push(btn('win', `<b lang="zh-Hant">食糊</b> Win · ${faanLabel(o.win)}`, 'win'));
      if (o.kong) b.push(btn('kong', `<b lang="zh-Hant">槓</b> Kong`, 'call'));
      if (o.pung) b.push(btn('pung', `<b lang="zh-Hant">碰</b> Pung`, 'call'));
      for (const c of o.chows) b.push(btn('chow:' + c.join(','), `<b lang="zh-Hant">上</b> ${miniTiles(c)}`, 'call'));
      b.push(btn('pass', 'Pass'));
    }
    b.unshift(btn('hint', '💡 Hint', 'ghost'));
    setAction(`<span class="msg">${msg}</span><span class="pbtns">${b.join('')}</span>`);
    render(D(140));
  }
  function updateDiscardBtn() {
    const d = el.act.querySelector('[data-k="discard"]');
    if (d) d.classList.toggle('dis', S.selected == null);
  }
  function onAction(k) {
    const o = S.waiting; if (!o) return;
    if (k === 'hint') return showHint();
    if (k === 'win') return act({ type: 'win' });
    if (k === 'pass') return act({ type: 'pass' });
    if (k === 'pung') return act({ type: 'pung' });
    if (k === 'kong') return act({ type: 'kong' });
    if (k.startsWith('kong:')) return act({ type: 'kong', tile: k.slice(5) });
    if (k.startsWith('chow:')) return act({ type: 'chow', tiles: k.slice(5).split(',') });
    if (k === 'discard') {
      if (S.selected == null) { App().toast('Tap a tile in your hand first'); return; }
      return discardSeq(S.selected);
    }
  }
  function discardSeq(q) { S.prefSeq = q; act({ type: 'discard', tile: codeOf(q) }); }
  function tapTile(q) {
    const o = S.waiting;
    if (!o || o.kind !== 'turn') return;
    const st = S.M.seats[0];
    if (!(st.hand.includes(q) || st.drawn === q)) return;
    if (S.selected === q) return discardSeq(q);
    S.selected = q; sfx('select'); render(D(120)); updateDiscardBtn();
  }
  function showHint() {
    const o = S.waiting; if (!o) return;
    const a = S.hintBot.hint(S.hand.view(0), o);
    el.act.querySelectorAll('.hinted').forEach(x => x.classList.remove('hinted'));
    let key = a.type, text = '';
    if (a.type === 'discard') {
      const st = S.M.seats[0];
      const q = st.drawn != null && codeOf(st.drawn) === a.tile ? st.drawn : st.hand.find(x => codeOf(x) === a.tile);
      S.hint = { seq: q }; S.selected = q; updateDiscardBtn();
      text = `Suggestion: discard ${Tiles.englishName(a.tile)}.`;
      key = 'discard';
      render(D(140));
    } else if (a.type === 'kong' && o.kind === 'turn') { key = 'kong:' + a.tile; text = 'Suggestion: declare the kong.'; }
    else if (a.type === 'chow') { key = 'chow:' + Tiles.sort(a.tiles).join(','); text = 'Suggestion: chow.'; }
    else text = { win: 'Suggestion: take the win!', pung: 'Suggestion: pung it.', kong: 'Suggestion: kong it.', pass: 'Suggestion: pass.' }[a.type] || '';
    const b = el.act.querySelector(`[data-k="${CSS.escape(key)}"]`);
    if (b) b.classList.add('hinted');
    const m = el.act.querySelector('.msg'); if (m && text) m.textContent = text;
  }

  /* ============================ Top bar ============================== */
  function renderBar() {
    const r = rules(), h = S.hand, m = S.match;
    const info = h && S.M && S.M.info;
    let mid = '';
    if (m && info) {
      const len = m.opts.length;
      const lenTxt = typeof len === 'number' ? ` of ${len}` : len === 'east' ? ' · East round only' : '';
      mid = ` · <span class="pi">${WN[info.roundWind]} round · Hand ${info.handNo}${lenTxt}${info.streak ? ` · Dealer streak ${info.streak}` : ''}</span>`;
    }
    el.bar.innerHTML = `<span class="ptxt"><span class="pt" title="House rules in use">${esc(r.rulesetName || 'House rules')}</span>${mid}</span>` +
      `${m ? `<button class="pbtn ghost sm" data-k="standings" title="Scores">Scores</button>` : ''}` +
      `<button class="pbtn ghost sm" data-k="mute" aria-label="${S.settings.sound ? 'Mute sound' : 'Turn sound on'}" title="${S.settings.sound ? 'Mute sound' : 'Turn sound on'}">${S.settings.sound ? '🔊' : '🔇'}</button>` +
      `<button class="pbtn ghost sm" data-k="options" aria-label="Options">⚙ Options</button>`;
  }

  /* ============================ Overlays ============================= */
  function overlay(html, cls = '') {
    closeOverlay();
    const o = document.createElement('div');
    o.className = 'pover ' + cls;
    o.innerHTML = `<div class="pcard">${html}</div>`;
    el.table.appendChild(o);
    return o;
  }
  function closeOverlay() { el.table.querySelectorAll('.pover,.peek').forEach(x => x.remove()); }

  function showStart() {
    const r = App().getRules(), st = S.settings;
    overlay(`<h2 class="ph">麻雀 <span>Mahjerk</span></h2>
      <p class="muted">You against three bots, with your house rules: <b>${esc(r.rulesetName || 'House rules')}</b> (${r.minFaan}–${r.limitFaan} ${esc((MJ.STYLES[r.styleId] || {}).unit || 'faan')}).</p>
      <ul class="who">${st.bots.map((b, i) => `<li><b>${esc(b.name)}</b> <span class="muted">${['right', 'across', 'left'][i]} · ${esc(STYLE_LABEL[b.style].split(' — ')[0])} · ${esc(TEMPER_LABEL[b.temperament].split(' — ')[0])}</span></li>`).join('')}</ul>
      <p class="muted">${esc(lengthText(st))}. Change players and options with ⚙.</p>
      <div class="btnrow end"><button class="pbtn ghost" data-k="options">⚙ Options</button><button class="pbtn go" data-k="start">Start match</button></div>`, 'start');
  }
  function lengthText(st) {
    return st.length === 'east' ? 'East round only (at least 4 hands)' : st.length === 'full' ? 'Full game (four rounds, at least 16 hands)' : `${clamp(+st.hands || 8, 1, 99)} hands`;
  }

  function handTilesHTML(hand, melds, flowers, winTile) {
    const T = App().tileHTML;
    const tag = { chow: 'Chow', pung: 'Pung', kong: 'Kong' };
    let marked = false;
    const conc = hand.map(t => { const w = !marked && t === winTile; if (w) marked = true; return T(t, 'sm' + (w ? ' win' : '')); }).join('');
    const ms = melds.map(m => `<div class="meld ${m.concealed ? 'c' : ''}"><span class="tag">${m.concealed ? 'Concealed ' : ''}${tag[m.type]}</span><span class="tiles">${m.tiles.map(t => T(t, 'sm')).join('')}</span></div>`).join('');
    const fl = flowers.length ? `<div class="fl"><span class="tag">Flowers</span><span class="tiles">${Tiles.sort(flowers).map(t => T(t, 'sm')).join('')}</span></div>` : '';
    return `<div class="handshow">${ms}<span class="tiles">${conc}</span>${fl}</div>`;
  }
  function scoreTable(deltas) {
    const m = S.match, order = [0, 1, 2, 3].sort((a, b) => m.scores[b] - m.scores[a]);
    return `<table class="lines sc"><tr><th></th><th>This hand</th><th>Total</th></tr>${order.map(p => `<tr><td>${esc(name(p))}${p === 0 ? '' : ''}</td>
      <td class="f ${deltas[p] > 0 ? 'pos' : deltas[p] < 0 ? 'neg' : ''}">${deltas ? signed(deltas[p]) : ''}</td><td class="f">${amt(m.scores[p])}</td></tr>`).join('')}</table>`;
  }
  function showEnd() {
    const r = S.hand.result, m = S.match, u = unit();
    let html = '';
    if (r.type === 'draw') {
      html += `<h2 class="ph">流局 <span>Drawn hand</span></h2><p class="muted">The wall ran out with no winner.${m.opts.dealerStaysOnDraw ? ' The dealer keeps the deal.' : ''}</p>`;
      html += r.hands.map((x, p) => `<h3>${esc(name(p))}</h3>${handTilesHTML(x.hand, x.melds, x.flowers)}`).join('');
    } else {
      for (const w of r.winners) {
        const how = w.robbing ? `搶槓 Robbed ${poss(w.from)} kong` : w.winType === 'self' ? '自摸 Self-drawn' : `食糊 Won on ${poss(w.from)} discard`;
        const best = w.result.best;
        html += `<div class="winsec"><h2 class="ph">${w.p === 0 ? 'You win!' : esc(name(w.p)) + ' wins'} <span>${how}</span></h2>
          <div class="total"><span class="big">${best.special ? '★' : best.faan + ' ' + esc(u)}</span>${best.isLimit ? '<span class="badge lim">Limit hand</span>' : ''}${best.special ? `<span class="badge sp">★ Special pay · ${esc(best.special.name || '')}</span>` : ''}</div>
          ${handTilesHTML(w.hand, w.melds, w.flowers, w.tile)}
          ${App().hitsTableHTML(best, m.rules)}
          <h3>Who pays</h3><table class="lines">${w.payments.map(x => `<tr><td>${esc(name(x.p))} <span class="muted">${esc((x.p === 0 ? String(x.role || '').replace(/^pays\b/, 'pay') : x.role) || '')}</span></td><td class="f">${amt(x.amount)} → ${esc(name(w.p))}</td></tr>`).join('')}</table></div>`;
      }
    }
    html += `<h3>Scores</h3>${scoreTable(r.deltas)}`;
    html += `<div class="btnrow end"><button class="pbtn ghost" data-k="peek">View table</button>${m.over ? `<button class="pbtn go" data-k="final">Final standings</button>` : `<button class="pbtn go" data-k="next">Next hand</button>`}</div>`;
    S.endView = 'end';
    const o = overlay(html, 'end');
    o.querySelector('.pcard').scrollTop = 0;
    setAction(`<span class="msg">${r.type === 'draw' ? 'Drawn hand.' : r.winners.map(w => (w.p === 0 ? 'You' : esc(name(w.p))) + ' won').join(', ') + '.'}</span><span class="pbtns"><button class="pbtn" data-k="results">Results</button>${m.over ? `<button class="pbtn go" data-k="final">Final standings</button>` : `<button class="pbtn go" data-k="next">Next hand</button>`}</span>`);
  }
  function showStandings(final) {
    const m = S.match; if (!m) return;
    const order = [0, 1, 2, 3].sort((a, b) => m.scores[b] - m.scores[a]);
    const wins = [0, 0, 0, 0]; for (const h of m.history) for (const w of h.winners) wins[w.p]++;
    const medal = ['🥇', '🥈', '🥉', ''];
    const html = `<h2 class="ph">${final ? '終局 <span>Final standings</span>' : '分數 <span>Scores</span>'}</h2>
      <table class="lines sc"><tr><th></th><th></th><th>Hands won</th><th>Score</th></tr>${order.map((p, i) => `<tr><td>${medal[i]}</td><td><b>${esc(name(p))}</b></td><td class="f">${wins[p]}</td><td class="f ${m.scores[p] < 0 ? 'neg' : ''}">${amt(m.scores[p])}</td></tr>`).join('')}</table>
      <p class="muted">${m.history.length} hand${m.history.length === 1 ? '' : 's'} played · ${esc(m.rules.rulesetName || 'House rules')}</p>
      ${m.history.length ? `<details><summary>Hand by hand</summary><table class="lines hist">${m.history.map(h => `<tr><td>${ZH[h.roundWind]}${h.handNo}</td><td>${h.type === 'draw' ? '<span class="muted">Drawn</span>' : h.winners.map(w => `${esc(name(w.p))} ${w.special ? '★' : w.faan + ' ' + esc(unit())}${w.winType === 'self' ? ' 自摸' : ''}`).join(', ')}</td><td class="f">${h.deltas.map(signed).join(' ')}</td></tr>`).join('')}</table></details>` : ''}
      <div class="btnrow end">${final ? `<button class="pbtn go" data-k="newmatch">New match</button>` : `<button class="pbtn go" data-k="close">Back to the table</button>`}</div>`;
    overlay(html, 'stand');
  }

  /* ============================= Options ============================= */
  function optionsHTML(st) {
    const opt = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
    const seg = (nm, v, list) => `<div class="seg">${list.map(([k, l]) => `<button type="button" data-seg="${nm}" data-v="${k}" class="${String(v) === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
    return `<h3>Options</h3>
      <label class="f">Your name<input data-o="you" maxlength="16" value="${esc(st.you)}"></label>
      ${st.bots.map((b, i) => `<fieldset class="bot"><legend>${['Right', 'Across', 'Left'][i]} player</legend>
        <label class="f">Name<input data-o="bot.${i}.name" maxlength="16" value="${esc(b.name)}"></label>
        <label class="f">Play style<select data-o="bot.${i}.style">${opt(STYLE_LABEL, b.style)}</select></label>
        <label class="f">Temperament<select data-o="bot.${i}.temperament">${opt(TEMPER_LABEL, b.temperament)}</select></label></fieldset>`).join('')}
      <div class="f fld"><span>Match length</span>${seg('length', st.length, [['east', 'East round'], ['full', 'Full game'], ['hands', 'Set number of hands']])}
        <label class="f ${st.length === 'hands' ? '' : 'hidden'}" id="handsWrap">Number of hands<input type="number" min="1" max="99" data-o="hands" value="${esc(st.hands)}"></label></div>
      <div class="f fld"><span>Two or more players win on the same discard</span>${seg('multipleWin', st.multipleWin, [['headBump', 'Head bump (next in turn wins)'], ['all', 'All of them win']])}</div>
      <label class="chk"><input type="checkbox" data-o="dealerStaysOnDraw" ${st.dealerStaysOnDraw ? 'checked' : ''}>Dealer keeps the deal after a drawn hand</label>
      <div class="f fld"><span>Animation speed</span>${seg('speed', st.speed, [['normal', 'Normal'], ['fast', 'Fast']])}</div>
      <div class="f fld"><span>Sound effects</span>${seg('sound', st.sound ? 'on' : 'off', [['on', 'On'], ['off', 'Off']])}
        <label class="f">Volume<input type="range" min="0" max="100" step="5" data-o="volume" value="${esc(st.volume)}"></label></div>
      <div class="f fld"><span>Table colours</span>${seg('theme', st.theme, [['auto', 'Match device'], ['light', 'Light'], ['dark', 'Dark']])}</div>
      <p class="muted">Names, speed, sound and colours change straight away. Players, match length and win options start with the next new match. Scoring uses your House rules tab.</p>
      <div class="btnrow"><button class="btn danger sm" data-a="reset" type="button">Reset options</button><button class="btn sm" data-a="backup" type="button">Backup / transfer…</button><span style="flex:1"></span>
        ${inProgress() ? `<button class="btn danger sm" data-a="quit" type="button">Quit match</button>` : ''}
        <button class="btn sm" data-a="newmatch" type="button">${S.match ? 'New match' : 'Start match'}</button></div>
      <div class="btnrow" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-a="cancel" type="button">Cancel</button><button class="btn primary" data-a="save" type="button">Save</button></div>`;
  }
  function openOptions() {
    let st = JSON.parse(JSON.stringify(S.settings));
    const m = document.createElement('div');
    m.className = 'modal popts';
    const draw = () => { m.innerHTML = `<div class="box">${optionsHTML(st)}</div>`; };
    draw();
    const read = () => {
      m.querySelectorAll('[data-o]').forEach(i => {
        const k = i.dataset.o, v = i.type === 'checkbox' ? i.checked : i.value;
        if (k.startsWith('bot.')) { const [, n, f] = k.split('.'); st.bots[+n][f] = f === 'name' ? (v.trim() || st.bots[+n][f]) : v; }
        else if (k === 'you') st.you = v.trim() || 'You';
        else if (k === 'volume') st.volume = clamp(Math.round(+v), 0, 100);
        else if (k === 'hands') st.hands = clamp(Math.round(+v || 8), 1, 99);
        else st[k] = v;
      });
    };
    const close = () => m.remove();
    const applySettings = () => {
      S.settings = normSettings(st);
      if (S.desc) { S.desc.names = [S.settings.you].concat(S.settings.bots.map(b => b.name)); }
      applyTheme(); applySound(); saveStore(); renderBar(); renderStatic();
      if (!S.match) showStart();
    };
    m.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-seg],[data-a]');
      if (e.target === m) { close(); return; }
      if (!t) return;
      if (t.dataset.seg) { read(); st[t.dataset.seg] = t.dataset.seg === 'sound' ? t.dataset.v === 'on' : t.dataset.v; draw(); return; }
      const a = t.dataset.a;
      if (a === 'cancel') return close();
      if (a === 'backup') { close(); window.MJBackup && window.MJBackup.open(); return; }
      if (a === 'save') { read(); applySettings(); close(); App().toast('Options saved'); return; }
      if (a === 'reset') {
        if (await App().confirmBox('Reset options?', 'Bot names, styles, match length and the other table options go back to their defaults. Your current match and house rules are not changed.', 'Reset')) {
          st = DEFAULTS(); draw();
        }
        return;
      }
      if (a === 'newmatch') {
        read();
        if (inProgress() && !(await App().confirmBox('Start a new match?', 'The match in progress will be abandoned and its scores lost.', 'New match'))) return;
        applySettings(); close(); newMatch(); return;
      }
      if (a === 'quit') {
        if (!(await App().confirmBox('Quit this match?', 'The match in progress will be abandoned and its scores lost.', 'Quit match'))) return;
        read(); applySettings(); close(); quitMatch(); return;
      }
    });
    document.body.appendChild(m);
  }
  function applyTheme() {
    const t = S.settings.theme;
    const dark = t === 'dark' || (t === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    el.root.dataset.theme = dark ? 'dark' : 'light';
    document.body.dataset.ptheme = dark ? 'dark' : 'light';
  }

  /* ============================== Wiring ============================= */
  function sizeTable() {
    const hdr = $('header.app');
    const avail = window.innerHeight - (hdr ? hdr.offsetHeight : 0) - Math.max(38, el.bar.offsetHeight) - 74 - 14;
    const W = el.table.clientWidth || 360;
    const h = clamp(avail, 470, W < 640 ? W * 1.8 : Math.max(560, W * 0.72));
    el.table.style.height = Math.round(h) + 'px';
  }
  function onVisible() {
    S.visible = App().tab === 'play';
    if (!S.visible) return;
    applyTheme(); sizeTable(); layoutNow();
    const w = S.visWaiters; S.visWaiters = []; w.forEach(f => f());
  }
  async function onClick(e) {
    const b = e.target.closest('[data-k]');
    if (b) {
      const k = b.dataset.k;
      if (k === 'options') return openOptions();
      if (k === 'mute') { S.settings.sound = !S.settings.sound; applySound(); saveStore(); renderBar(); if (S.settings.sound) sfx('button'); return; }
      if (k === 'start') { closeOverlay(); return newMatch(); }
      if (k === 'next') { if (S.match && !S.match.over) startHand(); return; }
      if (k === 'final') return showStandings(true);
      if (k === 'standings') return showStandings(!!(S.match && S.match.over));
      if (k === 'newmatch') {
        if (inProgress() && !(await App().confirmBox('Start a new match?', 'The match in progress will be abandoned and its scores lost.', 'New match'))) return;
        closeOverlay(); return newMatch();
      }
      if (k === 'close') { closeOverlay(); if (S.hand && S.hand.result) showEnd(); return; }
      if (k === 'peek') {
        closeOverlay();
        const p = document.createElement('button'); p.className = 'pbtn go peek'; p.dataset.k = 'results'; p.textContent = 'Results';
        el.table.appendChild(p); return;
      }
      if (k === 'results') { if (S.hand && S.hand.result) showEnd(); return; }
      return onAction(k);
    }
    const s = e.target.closest('.spr.mine');
    if (s) return tapTile(+s.dataset.seq);
    if (e.target.closest('.cbox') || e.target.closest('.spr.river')) showRivers();
  }

  /* Big view of every discard, for small screens: tap a river or the centre box. */
  function showRivers() {
    const M = S.M; if (!M || !M.info || M.dealing) return;
    const order = [0, 1, 2, 3];
    const rows = order.map(p => {
      const st = M.seats[p], w = M.info.seatWinds[p];
      const tiles = st.river.map(q => App().tileHTML(codeOf(q), q === M.lastDiscard ? 'last' : '')).join('');
      return `<div class="rz"><div class="rzh"><b class="wd${M.info.dealer === p ? ' dl' : ''}">${ZH[w]}</b> ${esc(name(p))}
        <span class="muted">${st.river.length} discard${st.river.length === 1 ? '' : 's'}</span></div>
        <div class="rzt">${tiles || '<span class="muted">None yet</span>'}</div></div>`;
    }).join('');
    overlay(`<h2 class="ph">打出 <span>Discards</span></h2>${rows}
      <p class="muted sm">In order of play. The latest discard is outlined. Claimed tiles are shown with the player's melds.</p>
      <div class="btnrow end"><button class="pbtn go" data-k="close">Back to the table</button></div>`, 'rivz');
  }
  function init() {
    el = { root: $('#play'), bar: $('#pbar'), table: $('#ptable'), act: $('#pact') };
    if (!el.root) return;
    el.root.style.setProperty('--tback', MJTileArt.BACK.color);
    el.root.style.setProperty('--tbackDark', MJTileArt.BACK.dark);
    el.root.addEventListener('click', onClick);
    el.table.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('mine')) { e.preventDefault(); tapTile(+e.target.dataset.seq); }
    });
    document.addEventListener('mj:tab', onVisible);
    let rt = 0;
    window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (S.visible) { sizeTable(); layoutNow(); if (S.endView === 'end' && S.hand && S.hand.result) { /* keep overlay */ } } }, 120); });
    if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
    applyTheme(); applySound();
    renderBar();
    S.visible = App().tab === 'play';
    sizeTable();
    const saved = loadStore().match;
    if (saved && saved.v === 1 && saved.rules) {
      overlay('<p class="muted" style="text-align:center;margin:0">Restoring your match…</p>', 'start');
      setTimeout(() => {
        try { closeOverlay(); restore(saved); App().toast(`Welcome back — hand ${S.match.handNo} resumed`); }
        catch (err) {
          console.warn('Could not restore match', err);
          S.desc = null; S.match = null; S.hand = null; clearSprites(); saveStore();
          showStart(); App().toast('Your saved match could not be restored, so it was cleared.');
        }
      }, 30);
    } else showStart();
  }
  document.addEventListener('DOMContentLoaded', init);

  // For tests and the console: a read-only peek at the table state.
  window.MJPlay = { get state() { return S; }, newMatch, act: (a) => act(a), _apply: (e) => apply(e) };
})();
