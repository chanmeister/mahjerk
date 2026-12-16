/* =====================================================================
   Tile art — draws every tile face as inline SVG (viewBox 60×80).
   Pure presentation: MJTileArt.svg(code) → '<svg…>'. Used by the scorer,
   rules editor and (later) the game table, so a new tile skin is one file.
   ===================================================================== */
(function (root) {
  'use strict';
  const C = { red: '#b3261e', green: '#1d7a3a', blue: '#1f4e9c', ink: '#1d2321', face: '#fbf8ef', gold: '#d4a017', pink: '#d6336c' };
  const CJK = `font-family:'BiauKai','Kaiti TC','DFKai-SB','STKaiti','Noto Serif TC','PMingLiU','MingLiU','Microsoft JhengHei','PingFang TC','Noto Sans TC',serif;font-weight:700`;
  const NUMERALS = ['一', '二', '三', '四', '伍', '六', '七', '八', '九'];
  const r1 = (n) => Math.round(n * 10) / 10;

  const text = (x, y, s, size, fill, extra = '') =>
    `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="middle" dominant-baseline="central" style="${CJK}" ${extra}>${s}</text>`;

  /* ----------------------------- Dots 筒 ----------------------------- */
  function dot(cx, cy, r, c) {
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c}"/>` +
      `<circle cx="${cx}" cy="${cy}" r="${r1(r * 0.74)}" fill="${C.face}"/>` +
      `<circle cx="${cx}" cy="${cy}" r="${r1(r * 0.52)}" fill="${c}"/>` +
      `<circle cx="${cx}" cy="${cy}" r="${r1(r * 0.2)}" fill="${C.face}"/>`;
  }
  function bigDot() {
    let s = `<circle cx="30" cy="40" r="24" fill="${C.green}"/><circle cx="30" cy="40" r="20.5" fill="${C.face}"/>`;
    for (let i = 0; i < 12; i++) {                       // ring of red petals
      const a = i * 30;
      s += `<ellipse cx="30" cy="27.5" rx="3.2" ry="6" fill="${C.red}" transform="rotate(${a} 30 40)"/>`;
    }
    s += `<circle cx="30" cy="40" r="9" fill="${C.blue}"/><circle cx="30" cy="40" r="6.2" fill="${C.face}"/>` +
      `<circle cx="30" cy="40" r="4" fill="${C.green}"/><circle cx="30" cy="40" r="1.6" fill="${C.face}"/>`;
    return s;
  }
  const DOTS = {
    2: [[30, 22, 13, C.green], [30, 58, 13, C.blue]],
    3: [[14, 15, 11, C.blue], [30, 40, 11, C.red], [46, 65, 11, C.green]],
    4: [[17, 22, 11.5, C.blue], [43, 22, 11.5, C.green], [17, 58, 11.5, C.green], [43, 58, 11.5, C.blue]],
    5: [[15, 17, 10, C.blue], [45, 17, 10, C.green], [30, 40, 10, C.red], [15, 63, 10, C.green], [45, 63, 10, C.blue]],
    6: [[17, 15, 9.5, C.green], [43, 15, 9.5, C.green], [17, 44, 9.5, C.red], [43, 44, 9.5, C.red], [17, 66, 9.5, C.red], [43, 66, 9.5, C.red]],
    7: [[12, 11, 8, C.green], [30, 19, 8, C.green], [48, 27, 8, C.green],
        [18, 48, 8.5, C.red], [42, 48, 8.5, C.red], [18, 68, 8.5, C.red], [42, 68, 8.5, C.red]],
    8: [12, 31, 50, 69].flatMap(y => [[18, y, 8.5, C.blue], [42, y, 8.5, C.blue]]),
    9: [[16, C.blue], [40, C.red], [64, C.green]].flatMap(([y, c]) => [13, 30, 47].map(x => [x, y, 8.3, c]))
  };
  const dots = (n) => n === 1 ? bigDot() : DOTS[n].map(d => dot(...d)).join('');

  /* ---------------------------- Bamboo 索 ---------------------------- */
  function stick(cx, cy, h, c, rot = 0) {
    const w = 8.5, x = cx - w / 2, y = cy - h / 2;
    const band = (yy) => `<rect x="${x - 0.6}" y="${r1(yy - 1)}" width="${w + 1.2}" height="2" rx="1" fill="${c}"/>`;
    return `<g transform="rotate(${rot} ${cx} ${cy})">` +
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3.5" fill="${c}"/>` +
      `<rect x="${cx - 0.9}" y="${y + 2.5}" width="2" height="${h - 5}" rx="0.9" fill="${C.face}" opacity=".55"/>` +
      band(y + 1.2) + band(cy) + band(y + h - 1.2) + `</g>`;
  }
  function bird() {
    return (
      // tail feathers
      `<ellipse cx="44" cy="58" rx="5" ry="17" fill="${C.green}" transform="rotate(-28 44 58)"/>` +
      `<ellipse cx="47" cy="50" rx="4" ry="14" fill="${C.blue}" transform="rotate(-52 47 50)"/>` +
      `<ellipse cx="40" cy="64" rx="3.5" ry="12" fill="${C.red}" transform="rotate(-10 40 64)"/>` +
      `<circle cx="49" cy="70" r="2.6" fill="${C.gold}"/><circle cx="55" cy="58" r="2.4" fill="${C.gold}"/>` +
      // legs
      `<path d="M27 58 L25 72 M33 58 L35 72 M21 72 H29 M31 72 H39" stroke="${C.red}" stroke-width="2" stroke-linecap="round" fill="none"/>` +
      // body, breast, wing
      `<ellipse cx="29" cy="45" rx="13" ry="15" fill="${C.green}"/>` +
      `<ellipse cx="22" cy="47" rx="6" ry="10" fill="${C.red}"/>` +
      `<ellipse cx="33" cy="44" rx="7" ry="11" fill="${C.blue}"/>` +
      `<path d="M29 38 Q34 44 30 52 M33 36 Q38 43 35 52" stroke="${C.face}" stroke-width="1.2" fill="none" opacity=".7"/>` +
      // neck & head
      `<ellipse cx="23" cy="31" rx="6" ry="8" fill="${C.green}"/>` +
      `<circle cx="21" cy="22" r="7" fill="${C.green}"/>` +
      `<path d="M18 16 Q16 9 20 11 Q21 6 24 10 Q27 6 27 13" fill="${C.red}"/>` +
      `<circle cx="19" cy="21" r="2.4" fill="${C.face}"/><circle cx="18.6" cy="21" r="1.2" fill="${C.ink}"/>` +
      `<path d="M15 22 L7 25 L15 26 Z" fill="${C.gold}"/>`
    );
  }
  const BAMBOO = {
    2: [[30, 22, 30, C.blue], [30, 58, 30, C.green]],
    3: [[30, 22, 30, C.blue], [18, 58, 30, C.green], [42, 58, 30, C.green]],
    4: [[18, 22, 30, C.blue], [42, 22, 30, C.green], [18, 58, 30, C.green], [42, 58, 30, C.blue]],
    5: [[14, 22, 30, C.green], [46, 22, 30, C.blue], [30, 40, 30, C.red], [14, 58, 30, C.blue], [46, 58, 30, C.green]],
    6: [[14, 22, 30, C.blue], [30, 22, 30, C.blue], [46, 22, 30, C.blue], [14, 58, 30, C.green], [30, 58, 30, C.green], [46, 58, 30, C.green]],
    7: [[30, 13, 21, C.red], [14, 40, 21, C.green], [30, 40, 21, C.green], [46, 40, 21, C.green],
        [14, 66, 21, C.blue], [30, 66, 21, C.blue], [46, 66, 21, C.blue]],
    // Outer sticks stand straight; the inner pairs lean steeply and meet in the
    // middle (a peak on top, a V below), so together they make a diamond.
    8: [[10, 22, 30, C.green], [22.5, 23, 33, C.green, 27], [37.5, 23, 33, C.green, -27], [50, 22, 30, C.green],
        [10, 58, 30, C.green], [22.5, 57, 33, C.green, -27], [37.5, 57, 33, C.green, 27], [50, 58, 30, C.green]],
    9: [14, 40, 66].flatMap(y => [[14, y, 21, C.green], [30, y, 21, C.red], [46, y, 21, C.blue]])
  };
  const bamboo = (n) => n === 1 ? bird() : BAMBOO[n].map(s => stick(...s)).join('');

  /* ---------------------------- Flowers 花 --------------------------- */
  function petals(cx, cy, n, len, wid, fill, start = 0, stroke = '') {
    let s = '';
    for (let i = 0; i < n; i++) {
      const a = start + i * 360 / n;
      s += `<ellipse cx="${cx}" cy="${r1(cy - len / 2)}" rx="${wid}" ry="${r1(len / 2)}" fill="${fill}" ${stroke ? `stroke="${stroke}" stroke-width="0.8"` : ''} transform="rotate(${r1(a)} ${cx} ${cy})"/>`;
    }
    return s;
  }
  const blossom = (cx, cy, r, fill, centre = C.gold, stroke = '') =>
    petals(cx, cy, 5, r, r * 0.42, fill, 0, stroke) + `<circle cx="${cx}" cy="${cy}" r="${r1(r * 0.28)}" fill="${centre}"/>`;
  const branch = (d, c = '#6b4a2b', w = 2.4) => `<path d="${d}" stroke="${c}" stroke-width="${w}" fill="none" stroke-linecap="round"/>`;
  const leaf = (cx, cy, len, rot, c = C.green) => `<ellipse cx="${cx}" cy="${cy}" rx="${r1(len * 0.22)}" ry="${r1(len / 2)}" fill="${c}" transform="rotate(${rot} ${cx} ${cy})"/>`;

  const FLOWER_ART = {
    // 一 plum 梅
    fl1: () => branch('M12 74 Q20 56 30 50 Q40 44 46 30 M30 50 Q38 56 48 58') +
      blossom(44, 31, 11, C.pink) + blossom(26, 50, 9, C.pink) + blossom(47, 58, 7, C.pink) +
      `<circle cx="16" cy="64" r="2.6" fill="${C.pink}"/>`,
    // 二 orchid 蘭
    fl2: () => branch('M30 76 Q16 56 8 34', C.green, 2) + branch('M31 76 Q40 54 54 40', C.green, 2) + branch('M30 76 Q30 58 34 44', C.green, 1.8) +
      petals(36, 36, 3, 14, 3.6, '#7b3fb0', -20) + `<circle cx="36" cy="36" r="2.4" fill="${C.gold}"/>` +
      petals(18, 52, 3, 10, 2.8, '#9b59c9', 10) + `<circle cx="18" cy="52" r="1.8" fill="${C.gold}"/>`,
    // 三 chrysanthemum 菊
    fl3: () => branch('M32 76 Q30 64 31 52', C.green, 2.2) + leaf(22, 66, 12, -50) + leaf(40, 68, 11, 50) +
      petals(31, 40, 16, 20, 2.6, '#e0a100') + petals(31, 40, 12, 12, 2.2, '#f2c230', 15) + `<circle cx="31" cy="40" r="3.6" fill="#c0392b"/>`,
    // 四 bamboo 竹
    fl4: () => branch('M24 78 L24 14', C.green, 4.5) + branch('M24 50 L24 46 M24 30 L24 27', '#145a2a', 5) +
      leaf(36, 28, 18, 62) + leaf(38, 40, 16, 70) + leaf(14, 40, 15, -60) + leaf(36, 58, 16, 55) + leaf(42, 22, 12, 40),
    // 1 spring — cherry blossoms
    se1: () => branch('M8 70 Q26 60 34 44 Q40 34 52 30') +
      blossom(34, 44, 10, '#f39cb8', C.red) + blossom(50, 30, 8, '#f39cb8', C.red) + blossom(18, 63, 8, '#f39cb8', C.red),
    // 2 summer — lotus
    se2: () => `<ellipse cx="30" cy="68" rx="22" ry="6" fill="${C.green}"/>` + branch('M30 66 L30 52', C.green, 2.4) +
      petals(30, 50, 7, 18, 4.6, '#ef8fb0', -90, C.pink) +
      `<ellipse cx="30" cy="42" rx="5" ry="9" fill="${C.pink}"/><circle cx="30" cy="46" r="2.6" fill="${C.gold}"/>`,
    // 3 autumn — maple-red flower
    se3: () => branch('M30 78 Q28 66 30 54', '#8a4b1c', 2.2) + leaf(20, 66, 11, -55, '#c06014') +
      petals(30, 40, 8, 22, 5, '#d35400') + petals(30, 40, 8, 12, 3.2, '#f0932b', 22.5) + `<circle cx="30" cy="40" r="3.4" fill="${C.red}"/>`,
    // 4 winter — snowy plum
    se4: () => branch('M10 76 Q22 58 32 52 Q42 46 46 30', '#4a3a2b') +
      blossom(46, 31, 10, '#ffffff', C.blue, C.blue) + blossom(30, 53, 9, '#ffffff', C.blue, C.blue) +
      `<path d="M14 22 l0 10 M9 27 l10 0 M10.5 23.5 l7 7 M17.5 23.5 l-7 7" stroke="${C.blue}" stroke-width="1.3" stroke-linecap="round"/>`
  };
  function flower(t) {
    const isFl = t.startsWith('fl'), n = +t.slice(-1);
    const num = isFl ? '一二三四'[n - 1] : String(n);
    // art shifted down/right to leave the top-left corner for the small number
    return `<g transform="translate(3 4) scale(0.92)">${FLOWER_ART[t]()}</g>` +
      `<rect x="2" y="2" width="20" height="20" rx="4" fill="${C.face}" opacity=".85"/>` +
      text(12, 12.5, num, isFl ? 17 : 18, isFl ? C.red : C.blue, isFl ? '' : `style="font-family:Georgia,serif;font-weight:700"`);
  }

  /* ----------------------------- Honours ----------------------------- */
  const HONOR = { E: '東', S: '南', W: '西', N: '北', C: '中', F: '發' };
  function honor(t) {
    if (t === 'P') return `<rect x="11" y="13" width="38" height="54" rx="3" fill="none" stroke="${C.blue}" stroke-width="4"/>` +
      `<rect x="17" y="19" width="26" height="42" rx="2" fill="none" stroke="${C.blue}" stroke-width="1.6"/>`;
    const fill = t === 'C' ? C.red : t === 'F' ? C.green : C.ink;
    return text(30, 41, HONOR[t], 44, fill);
  }

  /* ---------------------------- Characters 萬 ------------------------ */
  const man = (n) => text(30, 21, NUMERALS[n - 1], 30, C.ink) + text(30, 57, '萬', 33, C.red);

  /* ------------------------------- API ------------------------------- */
  function body(t) {
    if (/^[1-9][mps]$/.test(t)) {
      const n = +t[0];
      return t[1] === 'm' ? man(n) : t[1] === 'p' ? dots(n) : bamboo(n);
    }
    if (HONOR[t] || t === 'P') return honor(t);
    if (FLOWER_ART[t]) return flower(t);
    return '';
  }
  /* ------------------------------ Back ------------------------------- */
  // Jade-green back with a fine gold border and a lattice-and-medallion motif.
  // BACK colours are exported so CSS can draw the thin "standing tile" edge in the same skin.
  const BACK = { color: '#1f7a55', dark: '#14583c', line: '#e8d79a', edge: '#f3ecd7' };
  let backCache = null;
  function back() {
    if (backCache) return backCache;
    let lattice = '';
    for (let i = -80; i <= 80; i += 16) {
      lattice += `<path d="M${10 + i} 10 L${50 + i} 70" /><path d="M${50 - i} 10 L${10 - i} 70" />`;
    }
    backCache = `<svg class="face back" viewBox="0 0 60 80" aria-hidden="true">` +
      `<rect x="0" y="0" width="60" height="80" rx="7" fill="${BACK.color}"/>` +
      `<rect x="0" y="0" width="60" height="40" rx="7" fill="#ffffff" opacity=".07"/>` +
      `<rect x="5" y="5" width="50" height="70" rx="4" fill="none" stroke="${BACK.line}" stroke-width="1.6" opacity=".85"/>` +
      `<clipPath id="mjbk"><rect x="8" y="8" width="44" height="64" rx="3"/></clipPath>` +
      `<g clip-path="url(#mjbk)" stroke="${BACK.dark}" stroke-width="1.4" opacity=".7">${lattice}</g>` +
      `<circle cx="30" cy="40" r="11" fill="${BACK.dark}" stroke="${BACK.line}" stroke-width="1.5"/>` +
      `<path d="M30 32 L37 40 L30 48 L23 40 Z" fill="none" stroke="${BACK.line}" stroke-width="1.5"/>` +
      `<circle cx="30" cy="40" r="2.4" fill="${BACK.line}"/></svg>`;
    return backCache;
  }
  const MJTileArt = {
    svg(t) { return `<svg class="face" viewBox="0 0 60 80" lang="zh-Hant" aria-hidden="true">${body(t)}</svg>`; },
    /** Tile back (wall, face-down tiles). Same viewBox as the faces. */
    back,
    BACK,
    NUMERALS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = MJTileArt;
  else root.MJTileArt = MJTileArt;
})(typeof globalThis !== 'undefined' ? globalThis : this);