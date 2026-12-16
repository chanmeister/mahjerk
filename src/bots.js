/* =====================================================================
   Mahjong Bots  (decision policies — see only what a player can see)
   ---------------------------------------------------------------------
   MJBots.create({ name, style, temperament, seed }) returns a policy
   { turn(view, options) → action, claim(view, options) → bid }
   for MJGame. A bot never reads the wall or other hands.
     style       – 'balanced' | 'speed' (fast cheap hands) | 'bigHands'
                   (chases one-suit, all-pungs, honours)
     temperament – 'aggressive' (claims freely, rarely folds) |
                   'normal' | 'conservative' (keeps concealed, defends)
   How it thinks:
     Shanten  – tiles away from ready, per hand form (4 sets + pair,
                seven pairs, thirteen orphans), memoised per suit
     Plans    – any / one suit (×3) / all pungs / seven pairs / orphans,
                each with an estimated faan from the active house rules,
                so bots aim for hands that reach the minimum
     Waits    – once ready, real faan of every wait through MJ.score
     Defence  – danger per tile against threatening opponents
   Exposes global `MJBots` (browser) or module.exports (node).
   ===================================================================== */
(function (root) {
  'use strict';
  const MJ = root.MJ || (typeof require === 'function' ? require('./engine.js') : null);
  const { Tiles } = MJ;

  /* ---------------------------- Tiles34 ---------------------------- */
  const KINDS = [];
  for (const s of 'mps') for (let n = 1; n <= 9; n++) KINDS.push(n + s);
  KINDS.push('E', 'S', 'W', 'N', 'C', 'F', 'P');
  const IDX = Object.fromEntries(KINDS.map((k, i) => [k, i]));
  const ORPHANS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
  const counts34 = (tiles) => { const c = new Array(34).fill(0); for (const t of tiles) if (t in IDX) c[IDX[t]]++; return c; };

  /* ---------------------------- Shanten ---------------------------- */
  // Per block (a suit of 9, or honours of 7 without runs): best[pair][m] = most partial sets (t).
  const memo = new Map();
  function blockTable(c, off, len, runs) {
    let key = runs ? 's' : 'h';
    for (let i = 0; i < len; i++) key += c[off + i];
    const hit = memo.get(key); if (hit) return hit;
    const best = [new Array(6).fill(-1), new Array(6).fill(-1)];
    const a = c.slice(off, off + len);
    (function dfs(i, m, t, p) {
      while (i < len && !a[i]) i++;
      if (i >= len) { if (m <= 5 && t > best[p][m]) best[p][m] = t; return; }
      if (a[i] >= 3) { a[i] -= 3; dfs(i, m + 1, t, p); a[i] += 3; }
      if (runs && i + 2 < len && a[i + 1] && a[i + 2]) { a[i]--; a[i + 1]--; a[i + 2]--; dfs(i, m + 1, t, p); a[i]++; a[i + 1]++; a[i + 2]++; }
      if (a[i] >= 2) { a[i] -= 2; if (!p) dfs(i, m, t, 1); dfs(i, m, t + 1, p); a[i] += 2; }
      if (runs && i + 1 < len && a[i + 1]) { a[i]--; a[i + 1]--; dfs(i, m, t + 1, p); a[i]++; a[i + 1]++; }
      if (runs && i + 2 < len && a[i + 2]) { a[i]--; a[i + 2]--; dfs(i, m, t + 1, p); a[i]++; a[i + 2]++; }
      a[i]--; dfs(i, m, t, p); a[i]++;
    })(0, 0, 0, 0);
    // make monotone: having fewer sets is always possible with the same partials
    for (const p of [0, 1]) for (let m = 4; m >= 0; m--) best[p][m] = Math.max(best[p][m], best[p][m + 1] >= 0 ? best[p][m + 1] + 1 : -1);
    memo.set(key, best);
    return best;
  }
  /** Standard-form shanten with N sets still needed. -1 = complete. */
  function stdShanten(c, N) {
    const blocks = [blockTable(c, 0, 9, true), blockTable(c, 9, 9, true), blockTable(c, 18, 9, true), blockTable(c, 27, 7, false)];
    // combine: state[pair][m] = max t
    let st = [[0, -1, -1, -1, -1, -1], [-1, -1, -1, -1, -1, -1]];
    for (const b of blocks) {
      const nx = [new Array(6).fill(-1), new Array(6).fill(-1)];
      for (let p1 = 0; p1 < 2; p1++) for (let m1 = 0; m1 < 6; m1++) { if (st[p1][m1] < 0) continue;
        for (let p2 = 0; p2 < 2 - p1; p2++) for (let m2 = 0; m1 + m2 < 6; m2++) { if (b[p2][m2] < 0) continue;
          const v = st[p1][m1] + b[p2][m2]; if (v > nx[p1 + p2][m1 + m2]) nx[p1 + p2][m1 + m2] = v; } }
      st = nx;
    }
    let best = 99;
    for (let p = 0; p < 2; p++) for (let m = 0; m <= N; m++) { if (st[p][m] < 0) continue;
      const s = 2 * N - 2 * m - Math.min(st[p][m], N - m) - p; if (s < best) best = s; }
    return best;
  }
  function sevenShanten(c) { let pairs = 0, kinds = 0; for (const n of c) { if (n) kinds++; if (n >= 2) pairs++; } return 6 - pairs + Math.max(0, 7 - kinds); }
  function orphanShanten(c) { let u = 0, pr = 0; for (const i of ORPHANS) { if (c[i]) u++; if (c[i] >= 2) pr = 1; } return 13 - u - pr; }
  /** Pungs-only shanten (for the all-pungs plan). */
  function pungShanten(c, N) {
    let m = 0, pairs = 0;
    for (const n of c) { if (n >= 3) m++; else if (n === 2) pairs++; }
    m = Math.min(m, N);
    const hasPair = pairs > 0 ? 1 : 0;
    const t = Math.min(pairs - hasPair, N - m);
    return 2 * N - 2 * m - Math.max(0, t) - hasPair;
  }

  /* ----------------------------- Plans ----------------------------- */
  function patternFaan(rules, id) {
    const p = MJ.STYLES[rules.styleId].patterns.find(p => p.id === id);
    if (!p) return 0;
    const conf = MJ.Rules.patternConf(rules, p);
    if (!conf.enabled) return 0;
    if (conf.special) return rules.limitFaan + 1;
    return conf.limit ? rules.limitFaan : conf.faan;
  }
  /** Faan you hold whatever the shape: flowers, valuable honour pungs/pairs. */
  function baseFaan(v, c) {
    const r = v.rules; let f = 0;
    if (r.bonusTiles) {
      if (!v.flowers.length) f += patternFaan(r, 'noFlowers');
      const seatNo = ['E', 'S', 'W', 'N'].indexOf(v.seatWinds[v.seat]) + 1;
      f += v.flowers.filter(t => +t.slice(-1) === seatNo).length * patternFaan(r, 'seatFlower');
      for (const pre of ['fl', 'se']) if ([1, 2, 3, 4].every(n => v.flowers.includes(pre + n))) f += patternFaan(r, 'flowerSet');
    }
    const meldKinds = v.melds.filter(m => m.type !== 'chow').map(m => m.tiles[0]);
    const val = (t, faan) => { const have = meldKinds.includes(t) || c[IDX[t]] >= 3 ? 1 : c[IDX[t]] === 2 ? 0.45 : 0; return have * faan; };
    for (const d of ['C', 'F', 'P']) f += val(d, patternFaan(r, 'dragonPung'));
    f += val(v.seatWinds[v.seat], patternFaan(r, 'seatWind'));
    f += val(v.roundWind, patternFaan(r, 'roundWind'));
    if (v.melds.every(m => m.concealed)) f += patternFaan(r, 'concealedHand') + 0.5 * patternFaan(r, 'selfDrawn');
    else f += 0.35 * patternFaan(r, 'selfDrawn');
    return f;
  }
  function plans(v, c, N) {
    const out = [];
    const base = baseFaan(v, c);
    const melds = v.melds;
    const open = melds.length > 0;
    out.push({ id: 'any', sh: stdShanten(c, N), faan: base, mask: null });
    const honours = c.slice(27).some(n => n) || melds.some(m => Tiles.isHonor(m.tiles[0]));
    for (const [s, off] of [['m', 0], ['p', 9], ['s', 18]]) {
      if (melds.some(m => Tiles.isSuited(m.tiles[0]) && Tiles.suit(m.tiles[0]) !== s)) continue;
      const cc = c.map((n, i) => (i >= off && i < off + 9) || i >= 27 ? n : 0);
      const pure = !honours ? patternFaan(v.rules, 'pureOneSuit') : patternFaan(v.rules, 'mixedOneSuit');
      out.push({ id: 'suit-' + s, sh: stdShanten(cc, N), faan: base + pure, mask: (i) => (i >= off && i < off + 9) || i >= 27 });
    }
    if (!melds.some(m => m.type === 'chow') && patternFaan(v.rules, 'allPungs'))
      out.push({ id: 'pungs', sh: pungShanten(c, N), faan: base + patternFaan(v.rules, 'allPungs'), mask: null, pungs: true });
    if (!open) {
      const sp = patternFaan(v.rules, 'sevenPairs');
      if (sp) out.push({ id: 'pairs', sh: sevenShanten(c), faan: base - 0.45 * 2 + sp, mask: null, seven: true });
      const to = patternFaan(v.rules, 'thirteenOrphans');
      if (to) out.push({ id: 'orphans', sh: orphanShanten(c), faan: to, mask: (i) => ORPHANS.includes(i), orphans: true });
    }
    return out;
  }
  function planShanten(pl, c, N) {
    if (pl.seven) return sevenShanten(c);
    if (pl.orphans) return orphanShanten(c);
    if (pl.pungs) return pungShanten(c, N);
    return stdShanten(pl.mask ? c.map((n, i) => pl.mask(i) ? n : 0) : c, N);
  }
  function anyShanten(c, N, closed) { let s = stdShanten(c, N); if (closed) s = Math.min(s, sevenShanten(c), orphanShanten(c)); return s; }

  /* ---------------------------- Policy ----------------------------- */
  // pairs: seven pairs waits are thin (one tile kind), so the plan is discounted
  const STYLE = {
    balanced: { speed: 1.15, valueGain: 0.12, shortPenalty: 0.3, pairs: 0.5 },
    speed: { speed: 1.5, valueGain: 0.05, shortPenalty: 0.35, pairs: 0.45 },
    bigHands: { speed: 0.8, valueGain: 0.55, shortPenalty: 0.25, pairs: 0.6 }
  };
  const TEMPER = {
    aggressive: { claim: 0.95, defend: 0.15, foldAt: 3 },
    normal: { claim: 1.1, defend: 0.5, foldAt: 2 },
    conservative: { claim: 1.3, defend: 1.6, foldAt: 1 }
  };

  function create(cfg = {}) {
    const style = STYLE[cfg.style] || STYLE.balanced;
    const temper = TEMPER[cfg.temperament] || TEMPER.normal;
    let seed = (cfg.seed >>> 0) || 7;
    const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

    function visible(v) {
      const c = counts34(v.hand);
      for (const m of v.melds) for (const t of m.tiles) if (t in IDX) c[IDX[t]]++;
      for (const o of v.others) { for (const m of o.melds) for (const t of m.tiles) if (t in IDX) c[IDX[t]]++;
        for (const d of o.discards) if (!d.claimed) c[IDX[d.tile]]++; }
      for (const d of v.discards) if (!d.claimed) c[IDX[d.tile]]++;
      return c;
    }
    /** Value of a 13-tile (post-discard) state. */
    function evaluate(v, c, N, vis) {
      const min = v.rules.minFaan;
      let best = 0;
      for (const pl of plans(v, c, N)) {
        if (pl.sh > 6) continue;
        let ukeire = 0;
        if (pl.sh <= 3) {
          for (let k = 0; k < 34; k++) {
            const left = 4 - vis[k]; if (left <= 0) continue;
            if (pl.mask && !pl.mask(k)) continue;
            c[k]++; const s = planShanten(pl, c, N); c[k]--;
            if (s < pl.sh) ukeire += left;
          }
        } else ukeire = 20;
        const short = min - pl.faan;
        const reach = short <= 0 ? 1 + style.valueGain * Math.min(6, -short) : Math.pow(style.shortPenalty, short);
        const val = (pl.seven ? style.pairs : 1) * reach * Math.exp(-style.speed * Math.max(0, pl.sh)) * (0.4 + Math.min(ukeire, 40) / 25);
        if (val > best) best = val;
      }
      return best;
    }
    /** When ready: real faan of each wait via the engine. */
    function readyValue(v, hand, vis) {
      let total = 0;
      const melds = v.melds.map(m => ({ type: m.type, tiles: m.tiles, concealed: !!m.concealed }));
      for (let k = 0; k < 34; k++) {
        const left = 4 - vis[k]; if (left <= 0) continue;
        const t = KINDS[k];
        const ctx = { concealed: hand.concat([t]), melds, flowers: v.flowers, winTile: t, seatWind: v.seatWinds[v.seat], roundWind: v.roundWind };
        const r1 = MJ.score(Object.assign({ winType: 'discard' }, ctx), v.rules);
        if (!r1.valid) continue;
        const r2 = MJ.score(Object.assign({ winType: 'self' }, ctx), v.rules);
        const ok = (r) => r.valid && r.meetsMin;
        total += left * ((ok(r1) ? 1 : 0) * (1 + 0.1 * r1.best.faan) + (ok(r2) ? 0.6 : 0) * (1 + 0.1 * r2.best.faan));
      }
      return total;
    }
    function threats(v) {
      const out = [];
      // Concealed hands are threats too as the wall runs down.
      const used = 1 - v.wallLeft / Math.max(1, v.wallTotal - 53);
      for (const o of v.others) {
        const open = o.melds.length;
        let level = open >= 3 ? 1 : open === 2 ? 0.5 : 0;
        level += Math.max(0, used - 0.35) * 1.2;
        if (level <= 0) continue;
        const suits = new Set(o.melds.filter(m => Tiles.isSuited(m.tiles[0])).map(m => Tiles.suit(m.tiles[0])));
        out.push({ seat: o.seat, level, oneSuit: open >= 2 && suits.size === 1 ? [...suits][0] : null, discards: new Set(o.discards.map(d => d.tile)) });
      }
      return out;
    }
    function danger(t, vis, th) {
      let d = 0;
      for (const x of th) {
        if (x.discards.has(t)) continue;                     // they let it go before
        const k = IDX[t], left = 4 - vis[k];
        let base = Tiles.isHonor(t) ? (left <= 1 ? 0.05 : 0.5) : (Tiles.isTerminal(t) ? 0.5 : 0.9);
        if (x.oneSuit) base *= (Tiles.suit(t) === x.oneSuit || Tiles.isHonor(t)) ? 2 : 0.15;
        d += base * x.level;
      }
      return d;
    }
    function bestDiscard(v, hand) {
      const N = 4 - v.melds.length, closed = v.melds.every(m => m.concealed);
      const vis = visible(Object.assign({}, v, { hand }));
      const th = threats(v);
      const c = counts34(hand);
      const curSh = anyShanten(c, N, closed);
      const defending = th.length && curSh >= temper.foldAt;
      let best = null;
      for (const t of new Set(hand)) {
        const k = IDX[t]; c[k]--;
        const rest = hand.slice(); rest.splice(rest.indexOf(t), 1);
        let val = evaluate(v, c, N, vis);
        if (anyShanten(c, N, closed) === 0) val += 0.08 * readyValue(v, rest, vis);
        const dg = th.length ? danger(t, vis, th) : 0;
        val = val * (1 - Math.min(0.9, temper.defend * dg * (defending ? 1 : 0.35))) + rnd() * 1e-6;
        c[k]++;
        if (!best || val > best.val) best = { tile: t, val };
      }
      return best;
    }
    /** Value of the current hand without changing it (13 tiles or after a draw). */
    function holdValue(v, hand) {
      const N = 4 - v.melds.length;
      const vis = visible(Object.assign({}, v, { hand }));
      const c = counts34(hand);
      let val = evaluate(v, c, N, vis);
      if (anyShanten(c, N, v.melds.every(m => m.concealed)) === 0) val += 0.08 * readyValue(v, hand, vis);
      return val;
    }

    return {
      name: cfg.name || 'Bot', style: cfg.style || 'balanced', temperament: cfg.temperament || 'normal',
      turn(v, o) {
        if (o.win) return { type: 'win' };
        for (const k of o.kongs) {
          // Kong if it doesn't make the hand worse (the draw it gives is free).
          const after = v.hand.filter(t => t !== k.tile);
          const v2 = Object.assign({}, v, { melds: v.melds.concat([{ type: 'kong', tiles: [k.tile, k.tile, k.tile, k.tile], concealed: k.type === 'concealed' }]) });
          if (k.type === 'add') v2.melds = v.melds.map(m => m.type === 'pung' && m.tiles[0] === k.tile ? Object.assign({}, m, { type: 'kong' }) : m);
          const keep = bestDiscard(v, v.hand);
          const N = 4 - v2.melds.length;
          const sh2 = anyShanten(counts34(after), N, false), sh1 = anyShanten(counts34(v.hand.filter(t => t !== keep.tile)), 4 - v.melds.length, false);
          if (sh2 <= sh1) return { type: 'kong', tile: k.tile };
        }
        return { type: 'discard', tile: bestDiscard(v, v.hand).tile };
      },
      claim(v, o) {
        if (o.win) return { type: 'win' };
        const now = holdValue(v, v.hand);
        let best = { type: 'pass', val: now * temper.claim };
        const consider = (type, use, meldTiles) => {
          const hand = v.hand.slice();
          for (const t of use) hand.splice(hand.indexOf(t), 1);
          const v2 = Object.assign({}, v, { melds: v.melds.concat([{ type, tiles: meldTiles, concealed: false }]) });
          const val = type === 'kong' ? holdValue(v2, hand) * 1.05 : bestDiscard(v2, hand).val;
          if (val > best.val) best = { type, tiles: meldTiles, val };
        };
        if (o.kong) consider('kong', [o.tile, o.tile, o.tile], [o.tile, o.tile, o.tile, o.tile]);
        if (o.pung) consider('pung', [o.tile, o.tile], [o.tile, o.tile, o.tile]);
        for (const ch of o.chows) { const use = ch.slice(); use.splice(use.indexOf(o.tile), 1); consider('chow', use, ch); }
        return { type: best.type, tiles: best.tiles };
      },
      /** Suggest a move for a human (same thinking). */
      hint(v, o) { return o.kind === 'turn' ? this.turn(v, o) : this.claim(v, o); }
    };
  }

  const MJBots = { create, stdShanten, sevenShanten, orphanShanten, counts34, KINDS, STYLES: Object.keys(STYLE), TEMPERAMENTS: Object.keys(TEMPER), version: '0.1.0' };
  if (typeof module !== 'undefined' && module.exports) module.exports = MJBots;
  else root.MJBots = MJBots;
})(typeof globalThis !== 'undefined' ? globalThis : this);
