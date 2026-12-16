/* =====================================================================
   Mahjong Game  (table state machine — no UI, no bot logic)
   ---------------------------------------------------------------------
   Layers:
     Rng       – seeded random numbers, so any hand can be replayed
     Wall      – dice, break point, front draws and back (replacement)
                 draws, physical position of every tile for animation
     Hand      – one hand of play: deal, flowers, draw, discard, claims
                 (win > pung/kong > chow), kongs incl. robbing, scoring
                 through MJ.score, settlement
     Match     – a run of hands: dealer rotation, streaks, round winds,
                 running scores
   Players are seats 0..3 counterclockwise (0 = you at the bottom,
   1 = right, 2 = top, 3 = left). Play moves 0 → 1 → 2 → 3.
   A seat is either a policy object (a bot: { turn(view, opts),
   claim(view, opts) }) or null (a human: the hand stops with
   `pending` until act() is called).
   Every change is pushed to `events` for the UI to animate.
   Exposes global `MJGame` (browser) or module.exports (node).
   ===================================================================== */
(function (root) {
  'use strict';
  const MJ = root.MJ || (typeof require === 'function' ? require('./engine.js') : null);
  const { Tiles } = MJ;
  const WINDS = ['E', 'S', 'W', 'N'];

  /* ------------------------------ Rng ------------------------------ */
  function Rng(seed) {
    let a = (seed >>> 0) || 1;
    const next = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    return { next, int: (n) => Math.floor(next() * n), seed };
  }
  function shuffle(arr, rng) { for (let i = arr.length - 1; i > 0; i--) { const j = rng.int(i + 1); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; }

  /* ----------------------------- Wall ------------------------------ */
  // Tiles sit in a 4-sided wall, 2 high. The wall in front of seat s is side s;
  // its stacks are numbered 0..perSide-1 from left to right as that player sees them.
  // `seq` is the clockwise order from the break: seq 2q = top of stack q, 2q+1 = bottom.
  // Front draws take the lowest free seq; back draws take the last stack, top first.
  function Wall(tiles, dealer, dice) {
    const total = tiles.length, stacks = total / 2, perSide = stacks / 4;
    const T = dice.reduce((s, d) => s + d, 0);
    const breakSide = (dealer + T - 1) % 4;               // count sides counterclockwise, dealer's = 1
    const breakStack = Math.max(1, perSide - (T % perSide || perSide)); // T stacks in from the right end
    const stackPos = [];                                    // clockwise from the break
    let side = breakSide, st = breakStack - 1;
    for (let q = 0; q < stacks; q++) {
      stackPos.push({ side, stack: st });
      st--; if (st < 0) { side = (side + 3) % 4; st = perSide - 1; }
    }
    const taken = new Array(total).fill(false);
    let front = 0;
    const w = {
      total, perSide, breakSide, breakStack, dice: dice.slice(), tiles,
      remaining: total,
      position(seq) { const q = seq >> 1; return Object.assign({ level: seq & 1 ? 0 : 1, seq }, stackPos[q]); }, // level 1 = top
      drawFront() {
        while (front < total && taken[front]) front++;
        if (front >= total) return null;
        taken[front] = true; w.remaining--; const seq = front++;
        return { tile: tiles[seq], seq, from: 'front' };
      },
      drawBack() {
        for (let q = stacks - 1; q >= 0; q--) for (const seq of [2 * q, 2 * q + 1]) {
          if (!taken[seq]) { taken[seq] = true; w.remaining--; return { tile: tiles[seq], seq, from: 'back' }; }
        }
        return null;
      },
      isTaken: (seq) => taken[seq]
    };
    return w;
  }

  /* ---------------------------- helpers ---------------------------- */
  const removeTiles = (hand, tiles) => { for (const t of tiles) { const i = hand.indexOf(t); if (i < 0) throw new Error('missing ' + t); hand.splice(i, 1); } };
  const count = (arr, t) => arr.reduce((n, x) => n + (x === t), 0);
  function chowOptions(hand, tile) {
    if (!Tiles.isSuited(tile)) return [];
    const out = [], n = Tiles.num(tile), s = Tiles.suit(tile);
    for (const start of [n - 2, n - 1, n]) {
      if (start < 1 || start + 2 > 9) continue;
      const set = [start, start + 1, start + 2].map(k => k + s);
      const need = set.slice(); need.splice(need.indexOf(tile), 1);
      if (need.every((t, i) => count(hand, t) >= (need[0] === need[1] && i ? 2 : 1))) out.push(set);
    }
    return out;
  }

  const DEFAULT_OPTS = {
    multipleWin: 'headBump',   // 'headBump': only the first winner after the discarder; 'all': everyone who calls wins
    reserve: 0,                // tiles left in the wall when the hand is declared a draw
    dealerStaysOnDraw: true,   // dealer keeps the deal after a drawn hand
    length: 'full',            // 'east' (one round), 'full' (four rounds), or a number of hands
    earthlyOnFirstDiscard: true
  };

  /* ----------------------------- Hand ------------------------------ */
  class Hand {
    /** cfg: { rules, opts, seats:[policy|null ×4], dealer, roundWind, seed, handNo, streak } */
    constructor(cfg) {
      this.rules = MJ.Rules.normalize(cfg.rules);
      this.opts = Object.assign({}, DEFAULT_OPTS, cfg.opts || {});
      this.style = MJ.STYLES[this.rules.styleId];
      this.seats = cfg.seats;
      this.dealer = cfg.dealer || 0;
      this.roundWind = cfg.roundWind || 'E';
      this.handNo = cfg.handNo || 1;
      this.streak = cfg.streak || 0;
      this.rng = Rng(cfg.seed != null ? cfg.seed : (Math.random() * 2 ** 32) >>> 0);
      this.seatWinds = [0, 1, 2, 3].map(i => WINDS[(i - this.dealer + 4) % 4]);
      this.players = [0, 1, 2, 3].map(i => ({ seat: i, wind: this.seatWinds[i], hand: [], melds: [], flowers: [], discards: [], lastDraw: null, turns: 0 }));
      this.events = [];
      this.pending = null;
      this.phase = 'new';
      this.turn = this.dealer;
      this.callsMade = false;      // any chow/pung/kong yet (ends heavenly/earthly chances)
      this.result = null;
    }

    emit(e) { e.id = this.events.length; this.events.push(e); return e; }
    get wallLeft() { return this.wall ? this.wall.remaining - this.opts.reserve : 0; }

    /* ---- setup ---- */
    start() {
      const set = Tiles.buildSet(this.style.tiles);
      const tiles = shuffle(this.rules.bonusTiles ? set.wall.slice() : set.wall.filter(t => !Tiles.isBonus(t)), this.rng);
      const dice = [1 + this.rng.int(6), 1 + this.rng.int(6), 1 + this.rng.int(6)];
      this.wall = Wall(tiles, this.dealer, dice);
      this.emit({ t: 'handStart', handNo: this.handNo, dealer: this.dealer, streak: this.streak, roundWind: this.roundWind,
        seatWinds: this.seatWinds.slice(), dice, breakSide: this.wall.breakSide, breakStack: this.wall.breakStack, wallSize: this.wall.total });
      // Deal: three rounds of 4 tiles, then 1 each, then the dealer's 14th.
      const order = [0, 1, 2, 3].map(k => (this.dealer + k) % 4);
      for (let r = 0; r < 3; r++) for (const p of order) this.dealTo(p, 4);
      for (const p of order) this.dealTo(p, 1);
      this.dealTo(this.dealer, 1);
      // Flowers out, dealer first, until nobody holds one.
      let again = true;
      while (again) { again = false; for (const p of order) if (this.replaceFlowers(p)) again = true; }
      if (this.result) return this;           // (only if the wall ran out, practically impossible)
      this.players[this.dealer].lastDraw = this.players[this.dealer].hand[this.players[this.dealer].hand.length - 1];
      this.phase = 'turn';
      this.turn = this.dealer;
      this.drawKind = 'deal';
      return this;
    }
    dealTo(p, n) {
      const got = [];
      for (let i = 0; i < n; i++) { const d = this.wall.drawFront(); got.push(d); this.players[p].hand.push(d.tile); }
      this.emit({ t: 'deal', p, tiles: got.map(d => d.tile), seqs: got.map(d => d.seq) });
    }
    /** Move every flower in p's hand to the flower row and draw replacements. True if any moved. */
    replaceFlowers(p) {
      const pl = this.players[p];
      let moved = false;
      for (;;) {
        const f = pl.hand.find(Tiles.isBonus);
        if (!f) return moved;
        removeTiles(pl.hand, [f]); pl.flowers.push(f); moved = true;
        this.emit({ t: 'flower', p, tile: f });
        if (this.wallLeft <= 0) { this.drawGame(); return moved; }
        const d = this.wall.drawBack();
        pl.hand.push(d.tile); pl.lastDraw = d.tile;
        this.emit({ t: 'draw', p, tile: d.tile, seq: d.seq, from: 'back', reason: 'flower' });
      }
    }

    /* ---- views (what a seat may see) ---- */
    view(p) {
      const me = this.players[p];
      return {
        seat: p, rules: this.rules, roundWind: this.roundWind, seatWinds: this.seatWinds.slice(), dealer: this.dealer,
        hand: Tiles.sort(me.hand), lastDraw: me.lastDraw, melds: me.melds.map(m => Object.assign({}, m, { tiles: m.tiles.slice() })),
        flowers: me.flowers.slice(),
        others: this.players.filter(o => o.seat !== p).map(o => ({
          seat: o.seat, wind: o.wind, handCount: o.hand.length, flowers: o.flowers.slice(),
          melds: o.melds.map(m => m.concealed && m.type === 'kong' ? { type: 'kong', concealed: true, tiles: m.tiles.slice() } : Object.assign({}, m, { tiles: m.tiles.slice() })),
          discards: o.discards.map(d => Object.assign({}, d))
        })),
        discards: me.discards.map(d => Object.assign({}, d)),
        allDiscards: this.players.map(o => o.discards.map(d => Object.assign({}, d))),
        wallLeft: this.wallLeft, wallTotal: this.wall ? this.wall.total : 0, phase: this.phase, turn: this.turn,
        lastDiscard: this.lastDiscard ? Object.assign({}, this.lastDiscard) : null,
        callsMade: this.callsMade
      };
    }

    /* ---- scoring ---- */
    scoreFor(p, winTile, winType, extra) {
      const pl = this.players[p];
      const concealed = winType === 'self' ? pl.hand.slice() : pl.hand.concat([winTile]);
      const ctx = {
        concealed, melds: pl.melds.map(m => ({ type: m.type, tiles: m.tiles.slice(), concealed: !!m.concealed })),
        flowers: pl.flowers.slice(), winTile, winType, seatWind: pl.wind, roundWind: this.roundWind,
        discarder: extra && extra.from != null ? this.seatWinds[extra.from] : undefined,
        flags: Object.assign({}, extra && extra.flags)
      };
      const res = MJ.score(ctx, this.rules);
      return res.valid && res.meetsMin ? res : null;
    }
    selfFlags(p) {
      const pl = this.players[p];
      return {
        lastTile: this.wallLeft <= 0 && this.drawKind === 'front',
        kongReplacement: this.drawKind === 'kong',
        heavenly: p === this.dealer && this.drawKind === 'deal',
        earthly: p !== this.dealer && !this.callsMade && pl.turns === 0 && this.drawKind !== 'kong'
      };
    }

    /* ---- legal actions ---- */
    turnOptions(p) {
      const pl = this.players[p];
      const o = { kind: 'turn', seat: p, discard: Array.from(new Set(pl.hand)), drawn: pl.lastDraw, win: null, kongs: [] };
      if (this.drawKind !== 'claim') o.win = this.scoreFor(p, pl.lastDraw, 'self', { flags: this.selfFlags(p) });
      if (this.wallLeft > 0) {
        for (const t of new Set(pl.hand)) if (count(pl.hand, t) === 4) o.kongs.push({ type: 'concealed', tile: t });
        for (const m of pl.melds) if (m.type === 'pung' && pl.hand.includes(m.tiles[0])) o.kongs.push({ type: 'add', tile: m.tiles[0] });
      }
      return o;
    }
    claimOptions(p, tile, from, robbing) {
      const pl = this.players[p];
      const o = { kind: robbing ? 'rob' : 'claim', seat: p, tile, from, win: null, pung: false, kong: false, chows: [] };
      const lastDiscard = !robbing && this.wallLeft <= 0;
      const flags = { robbingKong: !!robbing, lastTile: lastDiscard,
        earthly: this.opts.earthlyOnFirstDiscard && !robbing && from === this.dealer && !this.callsMade && this.players[from].discards.length === 1 && pl.turns === 0 };
      o.win = this.scoreFor(p, tile, 'discard', { from, flags });
      if (!robbing && this.wallLeft > 0) {
        const n = count(pl.hand, tile);
        o.pung = n >= 2;
        o.kong = n >= 3;
        if ((from + 1) % 4 === p) o.chows = chowOptions(pl.hand, tile);
      }
      o.any = !!(o.win || o.pung || o.kong || o.chows.length);
      return o;
    }

    /* ---- the loop ---- */
    /** Do one atomic step. Returns { waiting } if a human must act, { ended } when over. */
    step() {
      if (this.phase === 'new') this.start();
      if (this.result) return { ended: true };
      if (this.pending) return { waiting: this.pending };
      if (this.phase === 'draw') return this.doDraw();
      if (this.phase === 'turn') {
        const opts = this.turnOptions(this.turn);
        const bot = this.seats[this.turn];
        if (!bot) { this.pending = opts; return { waiting: opts }; }
        this.applyTurn(this.turn, bot.turn(this.view(this.turn), opts));
        return {};
      }
      if (this.phase === 'claim' || this.phase === 'rob') return this.openClaims() || (this.result ? { ended: true } : {});
      throw new Error('bad phase ' + this.phase);
    }
    /** Run until a human must act or the hand ends. */
    run(maxSteps = 5000) { for (let i = 0; i < maxSteps; i++) { const r = this.step(); if (r.waiting || r.ended) return r; } throw new Error('hand did not finish'); }

    doDraw() {
      const p = this.turn, pl = this.players[p];
      if (this.wallLeft <= 0) { this.drawGame(); return { ended: true }; }
      const fromBack = this.drawKind === 'kong';
      const d = fromBack ? this.wall.drawBack() : this.wall.drawFront();
      pl.hand.push(d.tile); pl.lastDraw = d.tile;
      this.emit({ t: 'draw', p, tile: d.tile, seq: d.seq, from: d.from, reason: fromBack ? 'kong' : 'turn' });
      if (Tiles.isBonus(d.tile)) {
        this.replaceFlowers(p);
        if (this.result) return { ended: true };
        // A win on a flower replacement counts like a kong replacement only if the draw itself was one.
        if (!fromBack) this.drawKind = 'front';
      } else this.drawKind = fromBack ? 'kong' : 'front';
      this.phase = 'turn';
      return {};
    }

    /** Apply a turn action: {type:'win'} | {type:'kong', tile} | {type:'discard', tile} */
    applyTurn(p, a) {
      const pl = this.players[p];
      const opts = this.turnOptions(p);
      if (a.type === 'win' && opts.win) return this.declareWin([{ p, res: opts.win, tile: pl.lastDraw, winType: 'self' }]);
      if (a.type === 'kong') {
        const k = opts.kongs.find(k => k.tile === a.tile);
        if (k) {
          this.callsMade = true;
          if (k.type === 'concealed') {
            removeTiles(pl.hand, [k.tile, k.tile, k.tile, k.tile]);
            pl.melds.push({ type: 'kong', tiles: [k.tile, k.tile, k.tile, k.tile], concealed: true, from: null });
            this.emit({ t: 'kong', p, kind: 'concealed', tile: k.tile });
            this.drawKind = 'kong'; this.phase = 'draw';
            return;
          }
          // Adding to a pung: others may rob it first.
          removeTiles(pl.hand, [k.tile]);
          this.robTile = { tile: k.tile, from: p };
          this.emit({ t: 'kongAttempt', p, tile: k.tile });
          this.phase = 'rob'; this.claimBids = null;
          return;
        }
      }
      // discard (also the fallback for an illegal action)
      const tile = pl.hand.includes(a.tile) ? a.tile : (pl.lastDraw && pl.hand.includes(pl.lastDraw) ? pl.lastDraw : pl.hand[pl.hand.length - 1]);
      const tsumogiri = tile === pl.lastDraw && this.drawKind !== 'claim';
      removeTiles(pl.hand, [tile]);
      pl.discards.push({ tile, claimed: false });
      pl.turns++; pl.lastDraw = null;
      this.lastDiscard = { tile, from: p };
      this.emit({ t: 'discard', p, tile, tsumogiri });
      this.phase = 'claim'; this.claimBids = null;
    }

    /** Ask everyone who can claim; resolve once all bids are in. */
    openClaims() {
      const robbing = this.phase === 'rob';
      const { tile, from } = robbing ? this.robTile : this.lastDiscard;
      if (!this.claimBids) {
        this.claimBids = {};
        this.claimOpts = {};
        for (let k = 1; k < 4; k++) {
          const p = (from + k) % 4;
          const o = this.claimOptions(p, tile, from, robbing);
          if (robbing && !o.win) continue;
          if (!o.any) continue;
          this.claimOpts[p] = o;
          const bot = this.seats[p];
          if (bot) this.claimBids[p] = sanitizeBid(bot.claim(this.view(p), o), o);
        }
      }
      for (const p in this.claimOpts) if (!(p in this.claimBids)) { this.pending = this.claimOpts[p]; return { waiting: this.pending }; }
      return this.resolveClaims(robbing, tile, from);
    }

    resolveClaims(robbing, tile, from) {
      const bids = this.claimBids; this.claimBids = null; this.claimOpts = null;
      const order = [1, 2, 3].map(k => (from + k) % 4);
      const winners = order.filter(p => bids[p] && bids[p].type === 'win');
      if (winners.length) {
        const list = this.opts.multipleWin === 'all' ? winners : winners.slice(0, 1);
        if (!robbing) this.players[from].discards[this.players[from].discards.length - 1].claimed = true;
        const flagsFor = (p) => this.claimOptions(p, tile, from, robbing).win;
        return this.declareWin(list.map(p => ({ p, res: flagsFor(p), tile, winType: 'discard', from, robbing })));
      }
      if (robbing) {                                   // nobody robbed: finish the added kong
        const pl = this.players[from];
        const m = pl.melds.find(m => m.type === 'pung' && m.tiles[0] === tile);
        m.type = 'kong'; m.tiles.push(tile);
        this.emit({ t: 'kong', p: from, kind: 'add', tile });
        this.robTile = null; this.turn = from; this.drawKind = 'kong'; this.phase = 'draw';
        return {};
      }
      const pk = order.find(p => bids[p] && (bids[p].type === 'pung' || bids[p].type === 'kong'));
      const ch = order.find(p => bids[p] && bids[p].type === 'chow');
      const taker = pk != null ? pk : ch;
      if (taker == null) {
        this.turn = (from + 1) % 4; this.drawKind = 'front'; this.phase = 'draw';
        return {};
      }
      const bid = bids[taker], pl = this.players[taker];
      this.players[from].discards[this.players[from].discards.length - 1].claimed = true;
      this.callsMade = true;
      let meld;
      if (bid.type === 'chow') {
        const need = bid.tiles.slice(); need.splice(need.indexOf(tile), 1);
        removeTiles(pl.hand, need);
        meld = { type: 'chow', tiles: bid.tiles.slice(), concealed: false, from, claimed: tile };
      } else {
        const n = bid.type === 'kong' ? 3 : 2;
        removeTiles(pl.hand, Array(n).fill(tile));
        meld = { type: bid.type, tiles: Array(n + 1).fill(tile), concealed: false, from, claimed: tile };
      }
      pl.melds.push(meld);
      this.emit({ t: 'claim', p: taker, type: bid.type, tile, from, meld: Object.assign({}, meld, { tiles: meld.tiles.slice() }) });
      this.turn = taker;
      if (bid.type === 'kong') { this.drawKind = 'kong'; this.phase = 'draw'; }
      else { this.drawKind = 'claim'; this.phase = 'turn'; pl.lastDraw = null; }
      return {};
    }

    /** Human input. a: turn → {type:'discard'|'kong'|'win', tile}; claim → {type:'pass'|'win'|'pung'|'kong'|'chow', tiles} */
    act(p, a) {
      const pend = this.pending;
      if (!pend || pend.seat !== p) throw new Error('not waiting for seat ' + p);
      this.pending = null;
      if (pend.kind === 'turn') this.applyTurn(p, a);
      else this.claimBids[p] = sanitizeBid(a, pend);
      return this;
    }

    declareWin(list) {
      const deltas = [0, 0, 0, 0];
      const winners = list.map(w => {
        const pl = this.players[w.p];
        const pays = w.res.payout.payments.map(x => ({ p: this.seatWinds.indexOf(x.seat), amount: x.amount, role: x.role }));
        for (const x of pays) { deltas[x.p] -= x.amount; deltas[w.p] += x.amount; }
        if (w.winType === 'discard') pl.hand.push(w.tile);
        return { p: w.p, tile: w.tile, winType: w.winType, from: w.from != null ? w.from : null, robbing: !!w.robbing,
          faan: w.res.best.faan, special: w.res.best.special || null, hits: w.res.best.hits, result: w.res, payments: pays,
          hand: Tiles.sort(pl.hand), melds: pl.melds.map(m => Object.assign({}, m, { tiles: m.tiles.slice() })), flowers: pl.flowers.slice() };
      });
      for (const w of winners) this.emit({ t: 'win', p: w.p, tile: w.tile, winType: w.winType, from: w.from, robbing: w.robbing, faan: w.faan, special: w.special, hand: w.hand });
      this.finish({ type: 'win', winners, deltas: deltas.map(d => Math.round(d * 100) / 100) });
      return { ended: true };
    }
    drawGame() { this.emit({ t: 'drawGame' }); this.finish({ type: 'draw', winners: [], deltas: [0, 0, 0, 0] }); }
    finish(result) {
      result.dealer = this.dealer; result.handNo = this.handNo; result.roundWind = this.roundWind;
      result.hands = this.players.map(pl => ({ hand: Tiles.sort(pl.hand), melds: pl.melds, flowers: pl.flowers }));
      this.result = result; this.phase = 'ended'; this.pending = null;
      this.emit({ t: 'handEnd', result: { type: result.type, deltas: result.deltas, winners: result.winners.map(w => w.p) } });
    }
  }

  function sanitizeBid(a, o) {
    if (!a || !a.type) return { type: 'pass' };
    if (a.type === 'win' && o.win) return { type: 'win' };
    if (o.kind === 'rob') return { type: 'pass' };
    if (a.type === 'pung' && o.pung) return { type: 'pung' };
    if (a.type === 'kong' && o.kong) return { type: 'kong' };
    if (a.type === 'chow' && o.chows.length) {
      const pick = a.tiles && o.chows.find(c => c.join() === Tiles.sort(a.tiles).join());
      return { type: 'chow', tiles: pick || o.chows[0] };
    }
    return { type: 'pass' };
  }

  /* ----------------------------- Match ----------------------------- */
  class Match {
    /** cfg: { rules, opts, seats:[policy|null ×4], names, seed, firstDealer, startScore } */
    constructor(cfg) {
      this.rules = MJ.Rules.normalize(cfg.rules);
      this.opts = Object.assign({}, DEFAULT_OPTS, cfg.opts || {});
      this.seats = cfg.seats;
      this.names = cfg.names || ['You', 'Bot 1', 'Bot 2', 'Bot 3'];
      this.rng = Rng(cfg.seed != null ? cfg.seed : (Math.random() * 2 ** 32) >>> 0);
      this.firstDealer = cfg.firstDealer != null ? cfg.firstDealer : this.rng.int(4);
      this.dealer = this.firstDealer;
      this.roundIndex = 0;
      this.streak = 0;
      this.handNo = 0;
      this.scores = [0, 0, 0, 0].map(() => +cfg.startScore || 0);
      this.history = [];
      this.hand = null;
      this.over = false;
    }
    get roundWind() { return WINDS[this.roundIndex % 4]; }
    nextHand() {
      if (this.over) return null;
      this.handNo++;
      this.hand = new Hand({ rules: this.rules, opts: this.opts, seats: this.seats, dealer: this.dealer, roundWind: this.roundWind,
        seed: this.rng.int(2 ** 32), handNo: this.handNo, streak: this.streak });
      return this.hand;
    }
    /** Call after hand.result is set: applies scores and moves the deal. */
    finishHand() {
      const r = this.hand && this.hand.result;
      if (!r || r.applied) return;
      r.applied = true;
      for (let i = 0; i < 4; i++) this.scores[i] = Math.round((this.scores[i] + r.deltas[i]) * 100) / 100;
      const dealerWon = r.winners.some(w => w.p === this.dealer);
      const stays = dealerWon || (r.type === 'draw' && this.opts.dealerStaysOnDraw);
      this.history.push({ handNo: r.handNo, roundWind: r.roundWind, dealer: r.dealer, streak: this.streak, type: r.type,
        winners: r.winners.map(w => ({ p: w.p, faan: w.faan, special: w.special && w.special.id, winType: w.winType, from: w.from })),
        deltas: r.deltas.slice(), scores: this.scores.slice() });
      if (stays) this.streak++;
      else {
        this.streak = 0;
        this.dealer = (this.dealer + 1) % 4;
        if (this.dealer === this.firstDealer) this.roundIndex++;
      }
      const L = this.opts.length;
      if (typeof L === 'number') this.over = this.handNo >= L;
      else this.over = this.roundIndex >= (L === 'east' ? 1 : 4);
    }
  }

  const MJGame = { Rng, Wall, Hand, Match, chowOptions, DEFAULT_OPTS, WINDS, version: '0.1.0' };
  if (typeof module !== 'undefined' && module.exports) module.exports = MJGame;
  else root.MJGame = MJGame;
})(typeof globalThis !== 'undefined' ? globalThis : this);
