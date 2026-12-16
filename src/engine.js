/* =====================================================================
   Mahjong Rules Engine  (style-pluggable)
   ---------------------------------------------------------------------
   Layers (each swappable on its own):
     Tiles     – tile codes, tile sets per style, sorting, display
     Parser    – breaks a hand into every legal shape (4 sets + pair,
                 seven pairs, thirteen orphans …)
     Patterns  – registry of scoring patterns; each style owns a list,
                 house rules override enabled / faan / limit per pattern
     Scorer    – picks the best-scoring shape, applies caps & minimum
     Payout    – turns faan into money with configurable tables/shares
     Styles    – registry tying the above together per variant
   Exposes global `MJ` (browser) or module.exports (node).
   ===================================================================== */
(function (root) {
  'use strict';

  /* ----------------------------- Tiles ----------------------------- */
  // Suited: 1m..9m (characters 萬), 1p..9p (dots 筒), 1s..9s (bamboo 索)
  // Winds: E S W N   Dragons: C (red 中), F (green 發), P (white 白)
  // Bonus (all called flowers): fl1..fl4 = Chinese-numbered set 一二三四 (梅蘭菊竹),
  //                            se1..se4 = Western-numbered set 1234 (春夏秋冬)
  const SUITS = ['m', 'p', 's'];
  const WINDS = ['E', 'S', 'W', 'N'];
  const DRAGONS = ['C', 'F', 'P'];
  const FLOWERS = ['fl1', 'fl2', 'fl3', 'fl4'];
  const SEASONS = ['se1', 'se2', 'se3', 'se4'];

  const Tiles = {
    SUITS, WINDS, DRAGONS, FLOWERS, SEASONS,
    suit(t) {
      if (t.length === 2 && /[1-9]/.test(t[0]) && SUITS.includes(t[1])) return t[1];
      if (WINDS.includes(t) || DRAGONS.includes(t)) return 'z';
      if (FLOWERS.includes(t) || SEASONS.includes(t)) return 'b';
      return null;
    },
    num(t) { return Tiles.suit(t) && 'mps'.includes(Tiles.suit(t)) ? +t[0] : 0; },
    isSuited(t) { return 'mps'.includes(Tiles.suit(t) || 'x'); },
    isHonor(t) { return Tiles.suit(t) === 'z'; },
    isWind(t) { return WINDS.includes(t); },
    isDragon(t) { return DRAGONS.includes(t); },
    isBonus(t) { return Tiles.suit(t) === 'b'; },
    isTerminal(t) { const n = Tiles.num(t); return n === 1 || n === 9; },
    isOrphan(t) { return Tiles.isHonor(t) || Tiles.isTerminal(t); },
    valid(t) { return Tiles.suit(t) !== null; },
    order(t) {
      const s = Tiles.suit(t);
      if (s === 'm') return 0 + Tiles.num(t);
      if (s === 'p') return 10 + Tiles.num(t);
      if (s === 's') return 20 + Tiles.num(t);
      if (Tiles.isWind(t)) return 30 + WINDS.indexOf(t);
      if (Tiles.isDragon(t)) return 40 + DRAGONS.indexOf(t);
      if (FLOWERS.includes(t)) return 50 + FLOWERS.indexOf(t);
      return 60 + SEASONS.indexOf(t);
    },
    sort(arr) { return arr.slice().sort((a, b) => Tiles.order(a) - Tiles.order(b)); },
    next(t, k = 1) { const n = Tiles.num(t) + k; return n >= 1 && n <= 9 ? n + t[1] : null; },
    ORPHANS: ['1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'C', 'F', 'P'],
    numeral(t) { return Tiles.isBonus(t) ? (t.startsWith('fl') ? '一二三四'[+t.slice(-1) - 1] : t.slice(-1)) : ''; },
    names: {
      m: '萬', p: '筒', s: '索',
      E: '東', S: '南', W: '西', N: '北', C: '中', F: '發', P: '白',
      fl1: '梅', fl2: '蘭', fl3: '菊', fl4: '竹', se1: '春', se2: '夏', se3: '秋', se4: '冬'
    },
    englishName(t) {
      const s = Tiles.suit(t);
      if ('mps'.includes(s)) return Tiles.num(t) + ' ' + { m: 'Characters', p: 'Dots', s: 'Bamboo' }[s];
      return { E: 'East', S: 'South', W: 'West', N: 'North', C: 'Red Dragon', F: 'Green Dragon', P: 'White Dragon',
        fl1: 'Flower 一 (plum)', fl2: 'Flower 二 (orchid)', fl3: 'Flower 三 (chrysanthemum)', fl4: 'Flower 四 (bamboo)',
        se1: 'Flower 1 (spring)', se2: 'Flower 2 (summer)', se3: 'Flower 3 (autumn)', se4: 'Flower 4 (winter)' }[t];
    },
    /** Build the full set of tiles for a tile-set config (used for wall & picker). */
    buildSet(cfg) {
      const kinds = [];
      for (const s of cfg.suits || SUITS) {
        for (let n = 1; n <= 9; n++) {
          if (cfg.suitNumbers && cfg.suitNumbers[s] && !cfg.suitNumbers[s].includes(n)) continue;
          kinds.push(n + s);
        }
      }
      if (cfg.winds !== false) kinds.push(...WINDS);
      if (cfg.dragons !== false) kinds.push(...DRAGONS);
      const wall = [];
      for (const k of kinds) for (let i = 0; i < (cfg.copies || 4); i++) wall.push(k);
      const bonus = [];
      if (cfg.flowers) bonus.push(...FLOWERS);
      if (cfg.seasons) bonus.push(...SEASONS);
      if (cfg.extraBonus) bonus.push(...cfg.extraBonus);
      return { kinds, bonus, wall: wall.concat(bonus) };
    }
  };

  const countMap = (arr) => { const c = {}; for (const t of arr) c[t] = (c[t] || 0) + 1; return c; };

  /* ----------------------------- Parser ---------------------------- */
  // Group: { type:'chow'|'pung'|'kong'|'pair', tiles:[..], concealed:bool, exposed:bool }
  const Parser = {
    /** All ways to split `counts` into exactly `n` sets (chows/pungs). */
    sets(counts, n) {
      if (n === 0) return Object.values(counts).every(v => v === 0) ? [[]] : [];
      const first = Tiles.sort(Object.keys(counts).filter(k => counts[k] > 0))[0];
      if (!first) return [];
      const out = [];
      if (counts[first] >= 3) {
        counts[first] -= 3;
        for (const rest of Parser.sets(counts, n - 1)) out.push([{ type: 'pung', tiles: [first, first, first] }, ...rest]);
        counts[first] += 3;
      }
      const b = Tiles.isSuited(first) && Tiles.next(first, 1), c = b && Tiles.next(first, 2);
      if (c && counts[b] > 0 && counts[c] > 0) {
        counts[first]--; counts[b]--; counts[c]--;
        for (const rest of Parser.sets(counts, n - 1)) out.push([{ type: 'chow', tiles: [first, b, c] }, ...rest]);
        counts[first]++; counts[b]++; counts[c]++;
      }
      return out;
    },
    /** Standard: (4 - melds) sets + 1 pair from concealed tiles. */
    standard(concealed, setsNeeded) {
      const counts = countMap(concealed), out = [], seen = new Set();
      for (const p of Tiles.sort(Object.keys(counts))) {
        if (counts[p] < 2) continue;
        counts[p] -= 2;
        for (const sets of Parser.sets(counts, setsNeeded)) {
          const groups = [{ type: 'pair', tiles: [p, p] }, ...sets];
          const key = groups.map(g => g.type + g.tiles.join('')).sort().join('|');
          if (!seen.has(key)) { seen.add(key); out.push(groups); }
        }
        counts[p] += 2;
      }
      return out;
    },
    sevenPairs(concealed, allowQuad) {
      if (concealed.length !== 14) return null;
      const c = countMap(concealed), groups = [];
      for (const t of Tiles.sort(Object.keys(c))) {
        if (c[t] === 2) groups.push({ type: 'pair', tiles: [t, t] });
        else if (c[t] === 4 && allowQuad) groups.push({ type: 'pair', tiles: [t, t] }, { type: 'pair', tiles: [t, t] });
        else return null;
      }
      return groups.length === 7 ? groups : null;
    },
    thirteenOrphans(concealed) {
      if (concealed.length !== 14 || !concealed.every(Tiles.isOrphan)) return null;
      const c = countMap(concealed);
      if (!Tiles.ORPHANS.every(t => c[t] >= 1)) return null;
      return [{ type: 'orphans', tiles: Tiles.sort(concealed) }];
    }
  };

  /* ---------------------------- Analysis --------------------------- */
  // Builds the helper object every pattern's detect() receives.
  function makeAnalysis(form, groups, ctx, rules, winInfo) {
    const sets = groups.filter(g => ['chow', 'pung', 'kong'].includes(g.type));
    const pungs = sets.filter(g => g.type === 'pung' || g.type === 'kong');
    const chows = sets.filter(g => g.type === 'chow');
    const pairs = groups.filter(g => g.type === 'pair');
    const tiles = groups.flatMap(g => g.tiles);
    const suits = new Set(tiles.filter(Tiles.isSuited).map(Tiles.suit));
    const exposedMelds = (ctx.melds || []).filter(m => !m.concealed);
    return {
      form, groups, sets, pungs, chows, pairs, tiles, suits,
      kongs: sets.filter(g => g.type === 'kong'),
      pair: form === 'standard' ? pairs[0] : null,
      hasHonor: tiles.some(Tiles.isHonor),
      // "door closed": no claimed melds (concealed kongs allowed)
      closedHand: exposedMelds.length === 0,
      // pungs that count as concealed (discard-completed pung is not)
      concealedPungs: pungs.filter(g => g.concealed),
      winGroup: winInfo ? winInfo.group : null,
      wait: winInfo ? winInfo.wait : null,
      ctx, rules,
      seatNumber: WINDS.indexOf(ctx.seatWind) + 1,
      pungOf(t) { return pungs.some(g => g.tiles[0] === t); },
      flowers: (ctx.flowers || []).filter(Tiles.isBonus)
    };
  }

  function waitType(group, winTile) {
    if (group.type === 'pair') return 'single';
    if (group.type === 'pung') return 'pung';
    if (group.type === 'chow') {
      const i = group.tiles.indexOf(winTile);
      if (i === 1) return 'closed';
      const lo = Tiles.num(group.tiles[0]);
      if ((i === 2 && lo === 1) || (i === 0 && lo === 7)) return 'edge';
      return 'open';
    }
    return 'other';
  }

  /* --------------------------- Validation -------------------------- */
  function validate(ctx, style) {
    const errs = [];
    const melds = ctx.melds || [];
    const concealed = ctx.concealed || [];
    const all = concealed.concat(...melds.map(m => m.tiles));
    for (const t of all.concat(ctx.flowers || [])) if (!Tiles.valid(t)) errs.push('Unknown tile: ' + t);
    if (all.some(Tiles.isBonus)) errs.push('Flowers/seasons go in the bonus row, not the hand.');
    const c = countMap(all);
    for (const t in c) if (c[t] > 4) errs.push('More than 4 of ' + Tiles.englishName(t) + '.');
    const set = new Set(Tiles.buildSet(style.tiles).kinds);
    for (const t of all) if (!set.has(t)) { errs.push(Tiles.englishName(t) + ' is not used in ' + style.name + '.'); break; }
    for (const m of melds) {
      const ok = m.type === 'chow'
        ? m.tiles.length === 3 && Tiles.isSuited(m.tiles[0]) &&
          Tiles.sort(m.tiles).every((t, i, a) => i === 0 || (Tiles.suit(t) === Tiles.suit(a[0]) && Tiles.num(t) === Tiles.num(a[0]) + i))
        : m.tiles.every(t => t === m.tiles[0]) && m.tiles.length === (m.type === 'kong' ? 4 : 3);
      if (!ok) errs.push('Bad ' + m.type + ': ' + m.tiles.join(' '));
    }
    const need = 14 - 3 * melds.length;
    if (concealed.length !== need)
      errs.push(`Concealed part needs ${need} tiles (including the winning tile) with ${melds.length} declared meld(s); you have ${concealed.length}.`);
    if (ctx.winTile && !concealed.includes(ctx.winTile)) errs.push('Winning tile must be in the concealed part.');
    if (!ctx.winTile) errs.push('Pick the winning tile.');
    return errs;
  }

  /* ---------------------------- Patterns --------------------------- */
  // A pattern: { id, name, zh, faan, limit, forms, overrides:[ids], group, desc, detect(a) -> count (0 = no) }
  // House rules may set { enabled, faan, limit } per id.
  const ANY = ['standard', 'sevenPairs', 'thirteenOrphans'];
  const COMPOSITION = ['standard', 'sevenPairs'];
  const STD = ['standard'];

  const P = (o) => Object.assign({ forms: COMPOSITION, overrides: [], limit: false, enabledByDefault: true }, o);

  const CANTONESE_PATTERNS = [
    // --- How you won
    P({ id: 'selfDrawn', group: 'Winning', name: 'Self-drawn', zh: '自摸', faan: 1, forms: ANY,
      desc: 'Win by drawing the tile yourself.', detect: a => a.ctx.winType === 'self' ? 1 : 0 }),
    P({ id: 'concealedHand', group: 'Winning', name: 'Concealed hand', zh: '門前清', faan: 1, forms: ANY,
      desc: 'No claimed melds (concealed kongs are fine).', detect: a => a.closedHand ? 1 : 0 }),
    P({ id: 'lastTileDraw', group: 'Winning', name: 'Win on last tile', zh: '海底撈月', faan: 1, forms: ANY,
      desc: 'Self-draw the very last tile of the wall.', detect: a => a.ctx.flags.lastTile && a.ctx.winType === 'self' ? 1 : 0 }),
    P({ id: 'lastDiscard', group: 'Winning', name: 'Win on last discard', zh: '河底撈魚', faan: 1, forms: ANY,
      desc: 'Win on the discard after the last tile is drawn.', detect: a => a.ctx.flags.lastTile && a.ctx.winType === 'discard' ? 1 : 0 }),
    P({ id: 'kongReplacement', group: 'Winning', name: 'Win on kong replacement', zh: '槓上開花', faan: 1, forms: ANY,
      desc: 'Win with the replacement tile after a kong.', detect: a => a.ctx.flags.kongReplacement && a.ctx.winType === 'self' ? 1 : 0 }),
    P({ id: 'robbingKong', group: 'Winning', name: 'Robbing the kong', zh: '搶槓', faan: 1, forms: ANY,
      desc: 'Win on a tile another player adds to their pung.', detect: a => a.ctx.flags.robbingKong ? 1 : 0 }),
    P({ id: 'heavenly', group: 'Winning', name: 'Heavenly hand', zh: '天糊', faan: 13, limit: true, forms: ANY,
      desc: 'Dealer wins on the starting 14 tiles.', detect: a => a.ctx.flags.heavenly ? 1 : 0 }),
    P({ id: 'earthly', group: 'Winning', name: 'Earthly hand', zh: '地糊', faan: 13, limit: true, forms: ANY,
      desc: 'Non-dealer wins on the dealer\'s first discard.', detect: a => a.ctx.flags.earthly ? 1 : 0 }),

    // --- Hand shape
    P({ id: 'allChows', group: 'Shape', name: 'All chows', zh: '平糊', faan: 1, forms: STD,
      desc: 'Four chows and a pair.', detect: a => a.chows.length === 4 ? 1 : 0 }),
    P({ id: 'allPungs', group: 'Shape', name: 'All pungs', zh: '對對糊', faan: 3, forms: STD,
      desc: 'Four pungs/kongs and a pair.', detect: a => a.pungs.length === 4 ? 1 : 0 }),
    P({ id: 'sevenPairs', group: 'Special hands', name: 'Seven pairs', zh: '七對子', faan: 4, forms: ['sevenPairs'], handForm: 'sevenPairs',
      desc: 'Seven pairs, fully concealed. Turning this off makes seven pairs an invalid hand.', detect: a => a.form === 'sevenPairs' ? 1 : 0 }),
    P({ id: 'fourConcealedPungs', group: 'Shape', name: 'Four concealed pungs', zh: '坎坎糊', faan: 8, forms: STD, overrides: ['allPungs'],
      desc: 'Four pungs/kongs all formed in hand (a pung finished by a discard doesn\'t count).', detect: a => a.concealedPungs.length === 4 ? 1 : 0 }),
    P({ id: 'fourKongs', group: 'Special hands', name: 'Four kongs', zh: '十八羅漢', faan: 13, limit: true, forms: STD, overrides: ['allPungs', 'fourConcealedPungs'],
      desc: 'Four kongs and a pair.', detect: a => a.kongs.length === 4 ? 1 : 0 }),

    // --- Suits
    P({ id: 'mixedOneSuit', group: 'Suits', name: 'Mixed one suit', zh: '混一色', faan: 3,
      desc: 'One suit plus honours.', detect: a => a.suits.size === 1 && a.hasHonor ? 1 : 0 }),
    P({ id: 'pureOneSuit', group: 'Suits', name: 'Pure one suit', zh: '清一色', faan: 7, overrides: ['mixedOneSuit'],
      desc: 'Every tile from one suit, no honours.', detect: a => a.suits.size === 1 && !a.hasHonor ? 1 : 0 }),
    P({ id: 'allHonors', group: 'Suits', name: 'All honours', zh: '字一色', faan: 10, overrides: ['mixedOneSuit', 'allPungs', 'mixedTerminals'],
      desc: 'Only winds and dragons.', detect: a => a.tiles.every(Tiles.isHonor) ? 1 : 0 }),
    P({ id: 'mixedTerminals', group: 'Suits', name: 'Mixed terminals', zh: '混么九', faan: 1,
      desc: 'Only 1s, 9s and honours (with at least one of each).',
      detect: a => a.tiles.every(Tiles.isOrphan) && a.hasHonor && a.tiles.some(Tiles.isTerminal) ? 1 : 0 }),
    P({ id: 'allTerminals', group: 'Suits', name: 'All terminals', zh: '清么九', faan: 10, overrides: ['allPungs', 'mixedTerminals'],
      desc: 'Only 1s and 9s.', detect: a => a.tiles.every(Tiles.isTerminal) ? 1 : 0 }),
    P({ id: 'nineGates', group: 'Special hands', name: 'Nine gates', zh: '九子連環', faan: 13, limit: true, forms: STD,
      overrides: ['pureOneSuit', 'concealedHand'],
      desc: 'Concealed 1112345678999 in one suit plus any tile of that suit.',
      detect: a => {
        if (!a.closedHand || a.suits.size !== 1 || a.hasHonor || a.kongs.length) return 0;
        const c = countMap(a.tiles.map(Tiles.num));
        const base = { 1: 3, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 1, 8: 1, 9: 3 };
        return Object.keys(base).every(n => (c[n] || 0) >= base[n]) ? 1 : 0;
      } }),
    P({ id: 'thirteenOrphans', group: 'Special hands', name: 'Thirteen orphans', zh: '十三么', faan: 13, limit: true,
      forms: ['thirteenOrphans'], handForm: 'thirteenOrphans', overrides: ['mixedTerminals', 'concealedHand'],
      desc: 'One of each terminal and honour, plus a pair of any of them. Turning this off makes it an invalid hand.',
      detect: a => a.form === 'thirteenOrphans' ? 1 : 0 }),

    // --- Honours
    P({ id: 'dragonPung', group: 'Honours', name: 'Dragon pung', zh: '箭刻', faan: 1, forms: STD, perCount: true,
      desc: 'Each pung/kong of dragons.', detect: a => DRAGONS.filter(d => a.pungOf(d)).length }),
    P({ id: 'seatWind', group: 'Honours', name: 'Seat wind pung', zh: '門風', faan: 1, forms: STD,
      desc: 'Pung/kong of your own seat wind.', detect: a => a.pungOf(a.ctx.seatWind) ? 1 : 0 }),
    P({ id: 'roundWind', group: 'Honours', name: 'Round wind pung', zh: '圈風', faan: 1, forms: STD,
      desc: 'Pung/kong of the round (prevailing) wind.', detect: a => a.pungOf(a.ctx.roundWind) ? 1 : 0 }),
    P({ id: 'smallDragons', group: 'Honours', name: 'Small three dragons', zh: '小三元', faan: 5, forms: STD, overrides: ['dragonPung'],
      desc: 'Two dragon pungs and a pair of the third dragon.',
      detect: a => DRAGONS.filter(d => a.pungOf(d)).length === 2 && a.pair && Tiles.isDragon(a.pair.tiles[0]) ? 1 : 0 }),
    P({ id: 'greatDragons', group: 'Honours', name: 'Great three dragons', zh: '大三元', faan: 8, forms: STD, overrides: ['dragonPung', 'smallDragons'],
      desc: 'Pungs/kongs of all three dragons.', detect: a => DRAGONS.every(d => a.pungOf(d)) ? 1 : 0 }),
    P({ id: 'smallWinds', group: 'Honours', name: 'Small four winds', zh: '小四喜', faan: 6, forms: STD, overrides: ['seatWind', 'roundWind'],
      desc: 'Three wind pungs and a pair of the fourth wind.',
      detect: a => WINDS.filter(w => a.pungOf(w)).length === 3 && a.pair && Tiles.isWind(a.pair.tiles[0]) ? 1 : 0 }),
    P({ id: 'greatWinds', group: 'Honours', name: 'Great four winds', zh: '大四喜', faan: 13, limit: true, forms: STD,
      overrides: ['smallWinds', 'seatWind', 'roundWind', 'allPungs'],
      desc: 'Pungs/kongs of all four winds.', detect: a => WINDS.every(w => a.pungOf(w)) ? 1 : 0 }),

    // --- Bonus tiles
    P({ id: 'noFlowers', group: 'Flowers', name: 'No flowers', zh: '無花', faan: 1, forms: ANY,
      desc: 'Won without any flowers (only when flowers are in play).',
      detect: a => a.rules.bonusTiles && a.flowers.length === 0 ? 1 : 0 }),
    P({ id: 'seatFlower', group: 'Flowers', name: 'Own flower', zh: '正花', faan: 1, forms: ANY, perCount: true,
      desc: 'Each flower whose number matches your seat, from either set (East=1/一, South=2/二, West=3/三, North=4/四).',
      detect: a => a.flowers.filter(f => +f.slice(-1) === a.seatNumber).length }),
    P({ id: 'flowerSet', group: 'Flowers', name: 'Full set of flowers', zh: '一台花', faan: 2, forms: ANY, perCount: true,
      desc: 'All four of one set: 一二三四, or 1 2 3 4 (counts once per set).',
      detect: a => [FLOWERS, SEASONS].filter(set => set.every(f => a.flowers.includes(f))).length }),
    P({ id: 'allFlowers', group: 'Flowers', name: 'All eight flowers', zh: '八仙過海', faan: 13, limit: true, forms: ANY,
      overrides: ['flowerSet', 'seatFlower'],
      desc: 'Holding all eight flowers (both sets).', detect: a => FLOWERS.concat(SEASONS).every(f => a.flowers.includes(f)) ? 1 : 0 })
  ];

  /* ----------------------------- Payout ---------------------------- */
  const Payout = {
    modes: {
      fullSpicy: { name: 'Full-spicy (doubles every faan)', fn: (f, base) => base * Math.pow(2, f) },
      halfSpicy: { name: 'Half-spicy (doubles to 4 faan, then every 2)', fn: (f, base) => {
        if (f <= 4) return base * Math.pow(2, f);
        const k = f - 4;
        return base * 16 * Math.pow(2, Math.floor(k / 2)) * (k % 2 ? 1.5 : 1);
      } },
      linear: { name: 'Linear (base × faan)', fn: (f, base) => base * f },
      // Custom table: every faan row holds its own amounts per payer — no formula, no shares.
      table: { name: 'Custom table (type every amount)', fn: null }
    },
    round: (n) => Math.round(n * 100) / 100,
    /** Formula value for a faan count (not used by custom tables). */
    value(faan, cfg) {
      const m = Payout.modes[cfg.mode];
      if (!m || !m.fn) return Payout.amounts(faan, cfg).discarder;
      return Payout.round(m.fn(faan, +cfg.base || 0));
    },
    /** One table row → {discarder, other, self}. Accepts old one-number rows. */
    tableRow(row, cfg) {
      if (row == null) return null;
      if (typeof row === 'number' || typeof row === 'string') {
        const v = +row || 0;
        return { discarder: v * cfg.discarderShare, other: v * cfg.othersShareOnDiscard, self: v * cfg.selfDrawShare };
      }
      return { discarder: +row.discarder || 0, other: +row.other || 0, self: +row.self || 0 };
    },
    /** What each payer pays for this many faan, before the dealer multiplier. */
    amounts(faan, cfg) {
      if (cfg.mode === 'table') {
        const t = cfg.table || {};
        // exact row, else the nearest lower row that's filled in
        for (let f = faan; f >= 0; f--) { const r = Payout.tableRow(t[f], cfg); if (r) return r; }
        return { discarder: 0, other: 0, self: 0 };
      }
      const v = Payout.value(faan, cfg);
      return { discarder: Payout.round(v * cfg.discarderShare), other: Payout.round(v * cfg.othersShareOnDiscard), self: Payout.round(v * cfg.selfDrawShare) };
    },
    /** Build a full custom table from a formula + shares, as a starting point to edit. */
    buildTable(cfg, fromMode, base, upTo) {
      const src = Object.assign({}, cfg, { mode: fromMode, base });
      const t = {};
      for (let f = 0; f <= upTo; f++) t[f] = Payout.amounts(f, src);
      return t;
    },
    /** Who pays what. players = number at table. */
    /** Amounts for a special-pay pattern: its own row, else the formula's next step above the limit. */
    specialAmounts(id, cfg, limitFaan) {
      const own = Payout.tableRow((cfg.special || {})[id], cfg);
      if (own) return own;
      const formula = cfg.mode === 'table' ? Object.assign({}, cfg, { mode: cfg.formulaMode || 'fullSpicy' }) : cfg;
      return Payout.amounts(limitFaan + 1, formula);
    },
    settle(faan, rules, ctx, players, specialId) {
      const p = rules.payout, out = [];
      const a = specialId ? Payout.specialAmounts(specialId, p, rules.limitFaan) : Payout.amounts(faan, p);
      const dealerMult = +p.dealerMultiplier || 1;
      const isDealer = (seat) => seat === 'E';
      const winnerDealer = isDealer(ctx.seatWind);
      const otherSeats = WINDS.slice(0, players).filter(w => w !== ctx.seatWind);
      if (ctx.winType === 'self') {
        for (const s of otherSeats) {
          const m = (winnerDealer || isDealer(s)) ? dealerMult : 1;
          out.push({ seat: s, role: 'pays (self-drawn)', amount: Payout.round(a.self * m) });
        }
      } else {
        const shooter = ctx.discarder && otherSeats.includes(ctx.discarder) ? ctx.discarder : otherSeats[0];
        for (const s of otherSeats) {
          const m = (winnerDealer || isDealer(s)) ? dealerMult : 1;
          const amt = s === shooter ? a.discarder : a.other;
          if (amt) out.push({ seat: s, role: s === shooter ? 'discarder' : 'other player', amount: Payout.round(amt * m) });
        }
      }
      const total = out.reduce((t, x) => t + x.amount, 0);
      return { amounts: a, payments: out, total: Payout.round(total), others: players - 1 };
    }
  };

  /* ---------------------------- Scorers ---------------------------- */
  function patternConf(rules, p) {
    const o = (rules.patterns || {})[p.id] || {};
    return {
      enabled: o.enabled != null ? o.enabled : p.enabledByDefault,
      faan: o.faan != null ? +o.faan : p.faan,
      limit: o.limit != null ? o.limit : p.limit,
      // special: pays its own fixed amounts, above the limit (e.g. house-rule 13 orphans)
      special: o.special != null ? !!o.special : !!p.special
    };
  }

  /** Enumerate every legal reading of the hand (standard shapes × win-group choice, plus special forms). */
  function readings(ctx, style, rules) {
    const melds = (ctx.melds || []).map(m => ({ type: m.type, tiles: m.tiles.slice(), concealed: !!m.concealed, declared: true }));
    const out = [];
    const formOn = (id) => {
      const pat = style.patterns.find(p => p.handForm === id);
      return !pat || patternConf(rules, pat).enabled;
    };
    if (style.handForms.includes('standard')) {
      for (const g of Parser.standard(ctx.concealed, 4 - melds.length)) {
        const hand = g.map(x => Object.assign({}, x, { concealed: true }));
        const winIdx = hand.map((x, i) => x.tiles.includes(ctx.winTile) ? i : -1).filter(i => i >= 0);
        const tried = new Set();
        for (const i of winIdx) {
          const key = hand[i].type + hand[i].tiles.join('');
          if (tried.has(key)) continue; tried.add(key);
          const groups = hand.map((x, j) => Object.assign({}, x, {
            concealed: !(j === i && ctx.winType === 'discard' && x.type === 'pung')
          })).concat(melds);
          out.push({ form: 'standard', groups, win: { group: groups[i], wait: waitType(hand[i], ctx.winTile) } });
        }
      }
    }
    if (!melds.length && style.handForms.includes('sevenPairs') && formOn('sevenPairs')) {
      const g = Parser.sevenPairs(ctx.concealed, rules.sevenPairsAllowQuad);
      if (g) out.push({ form: 'sevenPairs', groups: g, win: { group: null, wait: 'single' } });
    }
    if (!melds.length && style.handForms.includes('thirteenOrphans') && formOn('thirteenOrphans')) {
      const g = Parser.thirteenOrphans(ctx.concealed);
      if (g) out.push({ form: 'thirteenOrphans', groups: g, win: { group: null, wait: 'orphans' } });
    }
    return out;
  }

  /** Score one reading with a pattern list (faan scorer). */
  function scoreReading(r, ctx, style, rules) {
    const a = makeAnalysis(r.form, r.groups, ctx, rules, r.win);
    let hits = [];
    for (const p of style.patterns) {
      const conf = patternConf(rules, p);
      if (!conf.enabled || !p.forms.includes(r.form)) continue;
      if (p.id === 'noFlowers' && !rules.bonusTiles) continue;
      const n = p.detect(a);
      if (n > 0) hits.push({ id: p.id, name: p.name, zh: p.zh, count: n, limit: conf.limit && !conf.special, special: conf.special,
        faan: conf.limit ? rules.limitFaan : conf.faan * (p.perCount ? n : 1), overrides: p.overrides });
    }
    // Apply overrides: a stronger pattern removes the weaker ones it includes.
    const removed = new Set(hits.flatMap(h => h.overrides));
    hits = hits.filter(h => !removed.has(h.id));
    const isLimit = hits.some(h => h.limit);
    let raw = hits.reduce((t, h) => t + h.faan, 0);
    let faan = raw;
    if (isLimit || (rules.capAtLimit && faan > rules.limitFaan)) faan = rules.limitFaan;
    // A special-pay pattern lifts the hand above the limit and pays its own amounts.
    const sp = hits.find(h => h.special);
    if (sp) return { form: r.form, groups: r.groups, wait: r.win.wait, hits, raw, faan: rules.limitFaan + 1,
      isLimit: false, capped: false, special: { id: sp.id, name: sp.name, zh: sp.zh } };
    return { form: r.form, groups: r.groups, wait: r.win.wait, hits, raw, faan, isLimit, capped: faan !== raw };
  }

  const Scorers = {
    faan(ctx, style, rules) {
      const errs = validate(ctx, style);
      if (errs.length) return { valid: false, errors: errs };
      const rs = readings(ctx, style, rules);
      if (!rs.length) return { valid: false, errors: ['These tiles don\'t make a winning hand under the current rules.'] };
      const scored = rs.map(r => scoreReading(r, ctx, style, rules)).sort((x, y) => y.faan - x.faan || y.raw - x.raw);
      const best = scored[0];
      const meetsMin = best.special ? true : best.faan >= rules.minFaan;
      const payout = meetsMin ? Payout.settle(best.faan, rules, ctx, style.players, best.special && best.special.id) : null;
      return { valid: true, best, alternatives: scored.slice(1), meetsMin, payout, scoringUnit: 'faan' };
    }
  };

  /* ----------------------------- Styles ---------------------------- */
  const CANTONESE_DEFAULT_RULES = {
    styleId: 'cantonese',
    rulesetName: 'HK — 3 faan min, full-spicy',
    minFaan: 3,
    limitFaan: 13,
    capAtLimit: true,
    bonusTiles: true,
    sevenPairsAllowQuad: true,
    payout: {
      mode: 'fullSpicy', base: 1, table: null,
      discarderShare: 1, othersShareOnDiscard: 0, selfDrawShare: 0.5, dealerMultiplier: 1,
      special: {},
      units: 'chips', currencySymbol: '$'   // display only: amounts are plain numbers either way
    },
    patterns: {}
  };

  const PAYOUT_PRESETS = {
    hkStandard: { name: 'Discarder pays full, self-draw everyone pays half', discarderShare: 1, othersShareOnDiscard: 0, selfDrawShare: 0.5 },
    discarderPaysAll: { name: 'Discarder covers everyone (×3 half), self-draw half each', discarderShare: 1.5, othersShareOnDiscard: 0, selfDrawShare: 0.5 },
    everyonePays: { name: 'Discarder double, others single', discarderShare: 2, othersShareOnDiscard: 1, selfDrawShare: 1 },
    flat: { name: 'Discarder pays full, self-draw everyone pays full', discarderShare: 1, othersShareOnDiscard: 0, selfDrawShare: 1 }
  };

  const STYLES = {
    cantonese: {
      id: 'cantonese', name: 'Cantonese (Hong Kong)', available: true, players: 4,
      tiles: { suits: SUITS, winds: true, dragons: true, flowers: true, seasons: true },
      handForms: ['standard', 'sevenPairs', 'thirteenOrphans'],
      scorer: 'faan', unit: 'faan', patterns: CANTONESE_PATTERNS, defaults: CANTONESE_DEFAULT_RULES
    },
    singapore: { id: 'singapore', name: 'Singaporean', available: false, players: 4, scorer: 'faan', unit: 'tai',
      note: 'Adds animal tiles (cat, rat, rooster, centipede) and tai scoring.' },
    malaysia: { id: 'malaysia', name: 'Malaysian', available: false, players: 4, scorer: 'faan', unit: 'tai',
      note: 'Adds animal/joker tiles and its own payout table.' },
    riichi: { id: 'riichi', name: 'Japanese (Riichi)', available: false, players: 4, scorer: 'hanFu', unit: 'han',
      note: 'Needs its own han + fu scorer, dora, riichi and furiten.' },
    threePlayer: { id: 'threePlayer', name: '3-person', available: false, players: 3, scorer: 'faan', unit: 'faan',
      note: 'Removes 2–8 characters; three-player payouts.',
      tiles: { suits: SUITS, suitNumbers: { m: [1, 9] }, winds: true, dragons: true, flowers: true, seasons: true } }
  };

  /* ------------------------------ API ------------------------------ */
  const Rules = {
    defaults(styleId) { return JSON.parse(JSON.stringify(STYLES[styleId].defaults)); },
    /** Fill any missing keys from style defaults (for imported / older saved rules). */
    normalize(r) {
      const style = STYLES[r && r.styleId] && STYLES[r.styleId].available ? STYLES[r.styleId] : STYLES.cantonese;
      const d = Rules.defaults(style.id);
      const out = Object.assign({}, d, r || {});
      out.payout = Object.assign({}, d.payout, (r && r.payout) || {});
      out.patterns = Object.assign({}, (r && r.patterns) || {});
      out.styleId = style.id;
      return out;
    },
    patternConf
  };

  function score(ctx, rules) {
    rules = Rules.normalize(rules);
    const style = STYLES[rules.styleId];
    const c = Object.assign({ melds: [], flowers: [], flags: {}, seatWind: 'E', roundWind: 'E', winType: 'discard' }, ctx);
    c.flags = Object.assign({}, c.flags);
    return Scorers[style.scorer](c, style, rules);
  }

  const MJ = { Tiles, Parser, Payout, Scorers, STYLES, PAYOUT_PRESETS, Rules, score, validate, countMap, version: '0.1.0' };
  if (typeof module !== 'undefined' && module.exports) module.exports = MJ;
  else root.MJ = MJ;
})(typeof globalThis !== 'undefined' ? globalThis : this);