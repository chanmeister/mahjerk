/* Engine self-tests — shared by node and the in-page "Run self-test" button. */
(function (root) {
  'use strict';
  const h = (s) => s.trim().split(/\s+/);
  const CASES = [
    { name: 'Concealed all-chows, no flowers = 3 faan (just meets minimum)',
      ctx: { concealed: h('1m 2m 3m 4p 5p 6p 7s 8s 9s 2m 3m 4m 9p 9p'), winTile: '4m', winType: 'discard' },
      // concealed hand 1 + all chows 1 + no flowers 1 = 3
      expect: { faan: 3, has: ['concealedHand', 'allChows', 'noFlowers'] } },
    { name: 'Exposed chow, with a flower that isn\'t the player\'s → 1 faan, invalid at 3 minimum',
      ctx: { concealed: h('1m 2m 3m 4p 5p 6p 7s 8s 9s 9p 9p'), melds: [{ type: 'chow', tiles: h('2m 3m 4m') }],
        winTile: '9p', winType: 'discard', flowers: ['fl2'] },
      expect: { faan: 1, meetsMin: false, has: ['allChows'] } },
    { name: 'All pungs, exposed',
      ctx: { concealed: h('1m 1m 1m 5p 5p 5p 9s 9s'), melds: [{ type: 'pung', tiles: h('2s 2s 2s') }, { type: 'pung', tiles: h('7m 7m 7m') }],
        winTile: '9s', winType: 'discard', flowers: ['fl3'], seatWind: 'S' },
      expect: { faan: 3, has: ['allPungs'] } },
    { name: 'Great three dragons overrides dragon pungs',
      ctx: { concealed: h('C C C F F F P P P 2m 3m 4m 5s 5s'), winTile: '5s', winType: 'self', flowers: ['fl1'] },
      // self 1 + concealed 1 + great dragons 8 + own flower 1 = 11
      expect: { faan: 11, has: ['greatDragons', 'selfDrawn', 'concealedHand', 'seatFlower'], not: ['dragonPung', 'smallDragons'] } },
    { name: 'Small three dragons + mixed one suit',
      ctx: { concealed: h('C C C F F F P P 1m 2m 3m 5m 5m 5m'), winTile: '3m', winType: 'discard', flowers: ['se2'], seatWind: 'W' },
      // concealed 1 + small dragons 5 + mixed one suit 3 = 9
      expect: { faan: 9, has: ['smallDragons', 'mixedOneSuit'], not: ['dragonPung'] } },
    { name: 'Pure one suit beats mixed',
      ctx: { concealed: h('1p 2p 3p 4p 5p 6p 7p 8p 9p 2p 2p 3p 3p 3p'), winTile: '7p', winType: 'discard', flowers: ['fl4'], seatWind: 'S' },
      expect: { has: ['pureOneSuit'], not: ['mixedOneSuit'] } },
    { name: 'Seven pairs (on, 4 faan)',
      ctx: { concealed: h('1m 1m 4m 4m 7p 7p 2s 2s 9s 9s E E C C'), winTile: 'C', winType: 'discard', flowers: ['fl2'] },
      expect: { faan: 5, form: 'sevenPairs', has: ['sevenPairs', 'concealedHand'] } },
    { name: 'Seven pairs turned off → not a winning hand',
      rules: { patterns: { sevenPairs: { enabled: false } } },
      ctx: { concealed: h('1m 1m 4m 4m 7p 7p 2s 2s 9s 9s E E C C'), winTile: 'C', winType: 'discard' },
      expect: { valid: false } },
    { name: 'Seven pairs with four-of-a-kind (allowed)',
      ctx: { concealed: h('1m 1m 1m 1m 7p 7p 2s 2s 9s 9s E E C C'), winTile: 'C', winType: 'discard' },
      expect: { form: 'sevenPairs' } },
    { name: 'Seven pairs with four-of-a-kind (house rule: not allowed)',
      rules: { sevenPairsAllowQuad: false },
      ctx: { concealed: h('1m 1m 1m 1m 7p 7p 2s 2s 9s 9s E E C C'), winTile: 'C', winType: 'discard' },
      expect: { valid: false } },
    { name: 'Thirteen orphans = limit',
      ctx: { concealed: h('1m 9m 1p 9p 1s 9s E S W N C F P P'), winTile: 'P', winType: 'discard' },
      expect: { faan: 13, form: 'thirteenOrphans', limit: true } },
    { name: 'Faan edit: seven pairs set to 6',
      rules: { patterns: { sevenPairs: { faan: 6 } } },
      ctx: { concealed: h('1m 1m 4m 4m 7p 7p 2s 2s 9s 9s E E C C'), winTile: 'C', winType: 'discard', flowers: ['fl2'] },
      expect: { faan: 7 } },
    { name: 'Ambiguous hand picks highest reading (111222333 as pungs vs chows)',
      ctx: { concealed: h('1s 1s 1s 2s 2s 2s 3s 3s 3s 7s 8s 9s 5s 5s'), winTile: '5s', winType: 'self', flowers: ['fl1'] },
      // pure one suit 7, self 1, concealed 1, own flower 1 = 10 either way; pung reading adds nothing extra, chow reading gives all chows +1
      expect: { faan: 11, has: ['allChows', 'pureOneSuit'] } },
    { name: 'Four concealed pungs: discard-finished pung doesn\'t count',
      ctx: { concealed: h('2m 2m 2m 5p 5p 5p 8s 8s 8s E E E N N'), winTile: 'E', winType: 'discard', flowers: ['fl1'] },
      expect: { not: ['fourConcealedPungs'], has: ['allPungs'] } },
    { name: 'Four concealed pungs: self-drawn counts',
      ctx: { concealed: h('2m 2m 2m 5p 5p 5p 8s 8s 8s E E E N N'), winTile: 'E', winType: 'self', flowers: ['fl1'] },
      expect: { has: ['fourConcealedPungs'], not: ['allPungs'] } },
    { name: 'Concealed kong keeps hand closed; kong replacement win',
      ctx: { concealed: h('1m 2m 3m 4p 5p 6p 7s 8s 9s 5s 5s'), melds: [{ type: 'kong', tiles: h('W W W W'), concealed: true }],
        winTile: '9s', winType: 'self', seatWind: 'W', flowers: ['se3'], flags: { kongReplacement: true } },
      // self 1, concealed 1, seat wind 1, own season 1, kong replacement 1 = 5
      expect: { faan: 5, has: ['concealedHand', 'seatWind', 'kongReplacement', 'seatFlower'] } },
    { name: 'Great four winds = limit',
      ctx: { concealed: h('E E E S S S W W W N N N 5m 5m'), winTile: '5m', winType: 'discard' },
      expect: { faan: 13, limit: true } },
    { name: 'Invalid: 5 of a tile',
      ctx: { concealed: h('1m 1m 1m 1m 1m 2m 3m 4p 5p 6p 7s 8s 9s 9s'), winTile: '9s' },
      expect: { valid: false } },
    { name: 'Payout full-spicy: 3 faan discard = 8, self-draw = 4 each',
      ctx: { concealed: h('1m 2m 3m 4p 5p 6p 7s 8s 9s 2m 3m 4m 9p 9p'), winTile: '4m', winType: 'discard' },
      expect: { faan: 3, payoutTotal: 8 } },
    { name: 'Payout half-spicy at 5 faan = 24',
      rules: { payout: { mode: 'halfSpicy' } },
      ctx: { concealed: h('1m 1m 1m 5p 5p 5p 9s 9s'), melds: [{ type: 'pung', tiles: h('C C C') }, { type: 'pung', tiles: h('F F F') }],
        winTile: '9s', winType: 'discard', flowers: ['fl3'] },
      // all pungs 3 + 2 dragon pungs = 5 → half-spicy 5 = 24
      expect: { faan: 5, payoutTotal: 24 } },
    { name: 'Custom payout table: typed amounts per payer (row 4 used for 4 faan)',
      rules: { payout: { mode: 'table', table: { 3: { discarder: 32, other: 0, self: 16 }, 4: { discarder: 64, other: 0, self: 24 } } } },
      ctx: { concealed: h('1m 2m 3m 4p 5p 6p 7s 8s 9s 2m 3m 4m 9p 9p'), winTile: '4m', winType: 'self' },
      expect: { faan: 4, payoutTotal: 72 } },
    { name: 'Custom payout table: blank row uses the row above',
      rules: { payout: { mode: 'table', table: { 3: { discarder: 30, other: 5, self: 15 } } } },
      ctx: { concealed: h('1m 2m 3m 4p 5p 6p 7s 8s 9s 2m 3m 4m 9p 9p'), winTile: '4m', winType: 'self' },
      expect: { faan: 4, payoutTotal: 45 } },
    { name: 'Special pay: 13 orphans pays its own row above a 9-faan limit',
      rules: { limitFaan: 9, patterns: { thirteenOrphans: { special: true } },
        payout: { special: { thirteenOrphans: { discarder: 1000, other: 0, self: 500 } } } },
      ctx: { concealed: h('1m 9m 1p 9p 1s 9s E S W N C F P P'), winTile: 'P', winType: 'discard' },
      expect: { faan: 10, special: 'thirteenOrphans', payoutTotal: 1000 } },
    { name: 'Special pay: other limit hands still stop at the 9-faan limit',
      rules: { limitFaan: 9, patterns: { thirteenOrphans: { special: true } } },
      ctx: { concealed: h('E E E S S S W W W N N N 5m 5m'), winTile: '5m', winType: 'discard' },
      expect: { faan: 9, limit: true, payoutTotal: 512 } },
    { name: 'Minimum 0 lets a 0-faan chicken hand win',
      rules: { minFaan: 0, bonusTiles: false },
      ctx: { concealed: h('1m 2m 3m 4p 5p 6p 7s 8s 9s 9p 9p'), melds: [{ type: 'pung', tiles: h('5m 5m 5m') }], winTile: '9p', winType: 'discard' },
      expect: { faan: 0, meetsMin: true } }
  ];

  function run(MJ) {
    const results = [];
    for (const c of CASES) {
      const r = MJ.score(c.ctx, Object.assign({}, MJ.Rules.defaults('cantonese'), c.rules || {},
        { payout: Object.assign({}, MJ.Rules.defaults('cantonese').payout, (c.rules || {}).payout || {}) }));
      const e = c.expect, fails = [];
      if (e.valid === false) { if (r.valid) fails.push('expected invalid, got ' + r.best.faan + ' faan'); }
      else if (!r.valid) fails.push('invalid: ' + r.errors.join('; '));
      else {
        const ids = r.best.hits.map(x => x.id);
        if (e.faan != null && r.best.faan !== e.faan) fails.push(`faan ${r.best.faan} ≠ ${e.faan} [${ids}]`);
        if (e.form && r.best.form !== e.form) fails.push('form ' + r.best.form);
        if (e.special && (!r.best.special || r.best.special.id !== e.special)) fails.push('not special pay');
        if (e.limit && !r.best.isLimit) fails.push('not limit');
        if (e.meetsMin != null && r.meetsMin !== e.meetsMin) fails.push('meetsMin ' + r.meetsMin);
        for (const id of e.has || []) if (!ids.includes(id)) fails.push('missing ' + id);
        for (const id of e.not || []) if (ids.includes(id)) fails.push('unexpected ' + id);
        if (e.payoutTotal != null && (!r.payout || r.payout.total !== e.payoutTotal)) fails.push('payout ' + (r.payout && r.payout.total));
      }
      results.push({ name: c.name, pass: !fails.length, fails });
    }
    return results;
  }
  const T = { CASES, run };
  if (typeof module !== 'undefined' && module.exports) module.exports = T; else root.MJTests = T;
})(typeof globalThis !== 'undefined' ? globalThis : this);