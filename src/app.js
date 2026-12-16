/* =====================================================================
   UI layer — Rules editor + Hand test bench.
   Talks to the engine only through MJ.score / MJ.Rules / MJ.Tiles / MJ.Payout,
   so the UI can be swapped (e.g. for the game table) without touching rules.
   ===================================================================== */
(function () {
  'use strict';
  const { Tiles, STYLES, Payout, PAYOUT_PRESETS, Rules } = MJ;
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const plainNum = (n) => (Math.round(n * 100) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 });
  /** Format an amount in the rule set's units: chips (plain) or money ($12.50). */
  const isMoney = () => state.rules.payout.units === 'money';
  const sym = () => (state.rules.payout.currencySymbol || '$');
  /** Format an amount for any rule set (used by the Play tab with its match's own rules). */
  const fmtAmount = (n, rules) => {
    const p = rules.payout;
    if (p.units !== 'money') return plainNum(n);
    const r = Math.round(n * 100) / 100;
    const whole = Number.isInteger(r);
    return (r < 0 ? '-' : '') + esc(p.currencySymbol || '$') + Math.abs(r).toLocaleString(undefined, { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  };
  const money = (n) => fmtAmount(n, state.rules);
  const unitsLabel = () => isMoney() ? sym() : 'chips';
  /** Value for an amount box: money shows cents when there are any (2.50), chips stay plain. */
  const amtVal = (n) => {
    if (n === '' || n == null) return '';
    const r = Math.round(+n * 100) / 100;
    return isMoney() && !Number.isInteger(r) ? r.toFixed(2) : String(r);
  };
  /** Put the currency symbol inside an amount box in money mode. */
  const curWrap = (inputHtml) => isMoney()
    ? `<span class="cur" data-sym="${esc(sym())}" style="--symw:${sym().length * 0.62 + 0.55}em">${inputHtml}</span>` : inputHtml;
  function decorateAmountInputs() {
    for (const id of ['pBase', 'tBase']) {
      const el = $('#' + id), wrap = el.parentElement;
      if (isMoney()) {
        if (!wrap.classList.contains('cur')) { const w = document.createElement('span'); w.className = 'cur'; el.replaceWith(w); w.appendChild(el); }
        el.parentElement.dataset.sym = sym();
        el.parentElement.style.setProperty('--symw', sym().length * 0.62 + 0.55 + 'em');
        el.step = '0.01';
      } else if (wrap.classList.contains('cur')) { wrap.replaceWith(el); el.step = 'any'; }
    }
    if (document.activeElement !== $('#pBase')) $('#pBase').value = amtVal(state.rules.payout.base);
    if (document.activeElement !== $('#tBase')) $('#tBase').value = amtVal($('#tBase').value || 1);
  }

  /* ------------------------- Storage ------------------------- */
  const Store = {
    get(k, d) { try { const v = localStorage.getItem('mj.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { if (window.__mjFrozen) return; try { localStorage.setItem('mj.' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } }
  };

  /* -------------------------- State -------------------------- */
  const blankBench = () => ({ concealed: [], melds: [], flowers: [], winTile: null, winType: 'discard',
    seatWind: 'E', roundWind: 'E', discarder: 'S', flags: {} });
  const state = {
    tab: 'play',
    mode: 'concealed',
    rules: Rules.normalize(Store.get('rules', null) || Rules.defaults('cantonese')),
    saved: Store.get('saved', {}),
    bench: Object.assign(blankBench(), Store.get('bench', {}))
  };
  const style = () => STYLES[state.rules.styleId];
  const persist = () => { Store.set('rules', state.rules); Store.set('bench', state.bench); Store.set('saved', state.saved); };

  /* ------------------------ Tile view ------------------------ */
  function tileHTML(t, cls = '') {
    const s = Tiles.suit(t);
    const kind = 'mps'.includes(s) ? 's-' + s : s === 'z' ? 'hon t-' + t : 'bonus';
    return `<div class="tile ${kind} ${cls}" title="${esc(Tiles.englishName(t))}">${MJTileArt.svg(t)}</div>`;
  }
  const groupTag = { chow: 'Chow', pung: 'Pung', kong: 'Kong', pair: 'Pair', orphans: '13 orphans' };

  /* ------------------------- Modal --------------------------- */
  function confirmBox(title, msg, okLabel = 'Confirm', danger = true) {
    return new Promise(res => {
      const m = document.createElement('div');
      m.className = 'modal';
      m.innerHTML = `<div class="box"><h3>${esc(title)}</h3><p class="muted">${esc(msg)}</p>
        <div class="btnrow" style="justify-content:flex-end"><button class="btn" data-a="no">Cancel</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-a="ok">${esc(okLabel)}</button></div></div>`;
      m.addEventListener('click', e => {
        const a = e.target.dataset.a;
        if (a || e.target === m) { m.remove(); res(a === 'ok'); }
      });
      document.body.appendChild(m);
    });
  }
  function textBox(title, value, okLabel, hint) {
    return new Promise(res => {
      const m = document.createElement('div');
      m.className = 'modal';
      m.innerHTML = `<div class="box"><h3>${esc(title)}</h3>${hint ? `<p class="muted">${esc(hint)}</p>` : ''}
        <textarea>${esc(value || '')}</textarea>
        <div class="btnrow" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-a="no">Close</button>
        ${okLabel ? `<button class="btn primary" data-a="ok">${esc(okLabel)}</button>` : ''}</div></div>`;
      m.addEventListener('click', e => {
        const a = e.target.dataset.a;
        if (a || e.target === m) { const v = $('textarea', m).value; m.remove(); res(a === 'ok' ? v : null); }
      });
      document.body.appendChild(m);
      const ta = $('textarea', m); ta.focus(); if (!okLabel) ta.select();
    });
  }
  function toast(msg) {
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), 1800);
  }

  /* ------------------------- Header -------------------------- */
  function renderHeader() {
    $('#styleSel').innerHTML = Object.values(STYLES).map(s =>
      `<option value="${s.id}" ${s.id === state.rules.styleId ? 'selected' : ''} ${s.available ? '' : 'disabled'}>${esc(s.name)}${s.available ? '' : ' — coming soon'}</option>`).join('');
    document.querySelectorAll('nav.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === state.tab));
    document.querySelectorAll('[data-view]').forEach(v => v.classList.toggle('hidden', v.dataset.view !== state.tab));
    document.body.dataset.tab = state.tab;
    document.dispatchEvent(new CustomEvent('mj:tab', { detail: state.tab }));
    $('#rulesetName').textContent = state.rules.rulesetName || 'House rules';
  }

  /* ----------------------- Test bench ------------------------ */
  function allHandTiles() { return state.bench.concealed.concat(...state.bench.melds.map(m => m.tiles)); }
  function countOf(t) { return allHandTiles().filter(x => x === t).length; }

  function renderBench() {
    const b = state.bench, st = style();
    const set = Tiles.buildSet(st.tiles);
    const bonusOn = state.rules.bonusTiles;
    const meldsNeeded = 14 - 3 * b.melds.length;

    // hand
    const handParts = [];
    for (let i = 0; i < b.melds.length; i++) {
      const m = b.melds[i];
      handParts.push(`<button class="tilebtn meld ${m.concealed ? 'c' : ''}" data-rm-meld="${i}" title="Tap to remove">
        <span class="tag">${m.concealed ? 'Concealed ' : ''}${groupTag[m.type]}</span><span class="tiles">${m.tiles.map(t => tileHTML(t, 'sm')).join('')}</span></button>`);
    }
    const sortedIdx = b.concealed.map((t, i) => [t, i]).sort((x, y) => Tiles.order(x[0]) - Tiles.order(y[0]));
    let winMarked = false;
    const conc = sortedIdx.map(([t, i]) => {
      const isWin = !winMarked && t === b.winTile; if (isWin) winMarked = true;
      return `<button class="tilebtn" data-rm="${i}" title="Tap to remove">${tileHTML(t, isWin ? 'win' : '')}</button>`;
    }).join('');
    $('#hand').innerHTML = (handParts.join('') + (conc ? `<span class="tiles">${conc}</span>` : '')) ||
      '<span class="empty">Tap tiles below to build a winning hand. The last tile you add becomes the winning tile (gold).</span>';
    $('#handCount').textContent = `${b.concealed.length} / ${meldsNeeded} in hand` + (b.melds.length ? ` · ${b.melds.length} meld${b.melds.length > 1 ? 's' : ''}` : '');

    // winning tile chips
    const distinct = Tiles.sort([...new Set(b.concealed)]);
    $('#winChips').innerHTML = distinct.length
      ? distinct.map(t => `<button class="tilebtn" data-win="${t}">${tileHTML(t, 'sm' + (t === b.winTile ? ' win' : ''))}</button>`).join('')
      : '<span class="muted">—</span>';

    // flowers
    $('#flowerCard').classList.toggle('hidden', !bonusOn);
    $('#flowers').innerHTML = b.flowers.length
      ? Tiles.sort(b.flowers).map(t => `<button class="tilebtn" data-rm-flower="${t}">${tileHTML(t, 'sm')}</button>`).join('')
      : '<span class="muted">None</span>';
    $('#flowerPicker').innerHTML = set.bonus.map(t =>
      `<button class="tilebtn" data-flower="${t}" ${b.flowers.includes(t) ? 'disabled' : ''}>${tileHTML(t, 'sm')}</button>`).join('');

    // mode
    document.querySelectorAll('#modeSeg button').forEach(x => x.classList.toggle('on', x.dataset.mode === state.mode));
    const modeHint = {
      concealed: 'Tap a tile to add one to your concealed hand.',
      chow: 'Tap the lowest tile of the run (e.g. 3 adds 3-4-5).',
      pung: 'Tap a tile to add an exposed pung.',
      kong: 'Tap a tile to add an exposed kong.',
      ckong: 'Tap a tile to add a concealed kong.'
    };
    $('#modeHint').textContent = modeHint[state.mode];

    // picker
    const rows = [['m', 'Characters 萬'], ['p', 'Dots 筒'], ['s', 'Bamboo 索']];
    let html = '';
    for (const [s, label] of rows) {
      const ks = set.kinds.filter(k => Tiles.suit(k) === s);
      if (!ks.length) continue;
      html += `<div class="label">${label}</div>` + ks.map(k => pickBtn(k)).join('');
    }
    const hon = set.kinds.filter(Tiles.isHonor);
    if (hon.length) html += `<div class="label">Winds & dragons</div>` + hon.map(k => pickBtn(k)).join('');
    $('#picker').innerHTML = html;

    // context
    document.querySelectorAll('#winTypeSeg button').forEach(x => x.classList.toggle('on', x.dataset.wt === b.winType));
    $('#seatWind').value = b.seatWind; $('#roundWind').value = b.roundWind;
    const others = Tiles.WINDS.slice(0, st.players).filter(w => w !== b.seatWind);
    if (!others.includes(b.discarder)) b.discarder = others[0];
    $('#discarder').innerHTML = others.map(w => `<option value="${w}" ${w === b.discarder ? 'selected' : ''}>${Tiles.englishName(w)}</option>`).join('');
    $('#discarderWrap').classList.toggle('hidden', b.winType !== 'discard');
    document.querySelectorAll('[data-flag]').forEach(c => { c.checked = !!b.flags[c.dataset.flag]; });

    // examples
    if (!$('#examples').options.length) {
      $('#examples').innerHTML = '<option value="">Load an example hand…</option>' +
        MJTests.CASES.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join('');
    }
    renderResult();
  }
  function pickBtn(k) {
    const m = state.mode;
    let disabled;
    if (m === 'concealed') disabled = countOf(k) >= 4;
    else if (m === 'chow') {
      const b = Tiles.isSuited(k) && Tiles.next(k, 1), c = b && Tiles.next(k, 2);
      const set = new Set(Tiles.buildSet(style().tiles).kinds);
      disabled = !c || !set.has(b) || !set.has(c) || [k, b, c].some(t => countOf(t) >= 4);
    } else disabled = countOf(k) > (m === 'pung' ? 1 : 0);
    return `<button class="tilebtn" data-pick="${k}" ${disabled ? 'disabled' : ''}>${tileHTML(k)}</button>`;
  }

  function renderResult() {
    const b = state.bench, el = $('#result');
    if (!b.concealed.length && !b.melds.length) { el.className = 'card result'; el.innerHTML = '<h2>Score</h2><p class="muted">Build a hand to see its score.</p>'; return; }
    const r = MJ.score(benchCtx(), state.rules);
    if (!r.valid) {
      el.className = 'card result bad';
      el.innerHTML = `<h2>Score <span class="badge no">Not a winning hand yet</span></h2><ul class="errors">${r.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>`;
      return;
    }
    const best = r.best, unit = style().unit;
    const shape = best.groups.map(g => `<div class="meld ${g.concealed === false ? '' : 'c'}"><span class="tag">${g.concealed === false ? 'Exposed ' : ''}${groupTag[g.type]}</span><span class="tiles">${g.tiles.map(t => tileHTML(t, 'sm')).join('')}</span></div>`).join('');
    const formName = { standard: 'Standard (4 sets + pair)', sevenPairs: 'Seven pairs', thirteenOrphans: 'Thirteen orphans' }[best.form];
    let pay = '';
    if (r.payout) {
      const p = r.payout;
      pay = `<h3>Payout</h3><table class="lines">${p.payments.map(x => `<tr><td class="zh">${Tiles.names[x.seat]}</td><td>${Tiles.englishName(x.seat)} — ${esc(x.role)}</td><td class="f">${money(x.amount)}</td></tr>`).join('')}
        <tr><td></td><td><b>Winner collects</b></td><td class="f"><b>${money(p.total)}</b></td></tr></table>`;
    }
    el.className = 'card result' + (r.meetsMin ? '' : ' bad');
    el.innerHTML = `<h2>Score ${r.meetsMin ? '<span class="badge ok">Valid win</span>' : `<span class="badge no">Below ${state.rules.minFaan}-${unit} minimum</span>`}</h2>
      <div class="total"><span class="big">${best.faan} ${unit}</span>${best.isLimit ? '<span class="badge lim">Limit hand</span>' : ''}${best.special ? `<span class="badge sp">★ Special pay · above the ${state.rules.limitFaan}-${unit} limit</span>` : ''}
      <span class="muted">${formName} · wait: ${esc(best.wait)}</span></div>
      <div class="tiles" style="gap:6px;margin-top:10px">${shape}</div>
      ${hitsTableHTML(best, state.rules)}${pay}
      ${r.alternatives.length ? `<p class="muted" style="margin-bottom:0">Checked ${r.alternatives.length + 1} ways to read this hand and picked the highest-scoring one.</p>` : ''}`;
  }
  /** The scoring-lines table (★ special and struck-through overridden rows), shared with the Play tab. */
  function hitsTableHTML(best, rules) {
    const unit = STYLES[rules.styleId].unit;
    const lines = best.hits.map(h => `<tr class="${best.special && !h.special ? 'struck' : ''}"><td class="zh">${esc(h.zh)}</td><td>${esc(h.name)}${h.count > 1 ? ` ×${h.count}` : ''}${h.limit ? ' <span class="badge lim">Limit</span>' : ''}${h.special ? ' <span class="badge sp">★ Special</span>' : ''}</td><td class="f">${h.special ? 'special' : h.faan + ' ' + unit}</td></tr>`).join('')
      || `<tr><td></td><td class="muted">No scoring patterns (chicken hand)</td><td class="f">0</td></tr>`;
    const capNote = best.capped && !best.isLimit ? `<tr><td></td><td class="muted">Capped at limit (${rules.limitFaan})</td><td class="f">${best.faan}</td></tr>` : '';
    return `<table class="lines">${lines}${capNote}</table>`;
  }
  function benchCtx() {
    const b = state.bench;
    return { concealed: b.concealed, melds: b.melds, flowers: state.rules.bonusTiles ? b.flowers : [], winTile: b.winTile,
      winType: b.winType, seatWind: b.seatWind, roundWind: b.roundWind, discarder: b.discarder, flags: b.flags };
  }

  function benchClick(e) {
    const t = e.target.closest('[data-pick],[data-rm],[data-rm-meld],[data-win],[data-flower],[data-rm-flower],[data-mode],[data-wt]');
    if (!t || t.disabled) return;
    const b = state.bench, d = t.dataset;
    if (d.pick) {
      const k = d.pick;
      if (state.mode === 'concealed') {
        if (b.concealed.length >= 14 - 3 * b.melds.length) return toast('Hand is full — remove a tile first.');
        b.concealed.push(k); b.winTile = k;
      } else {
        if (b.melds.length >= 4) return toast('Four melds is the maximum.');
        if (b.concealed.length > 14 - 3 * (b.melds.length + 1)) return toast('Remove some concealed tiles first.');
        const meld = state.mode === 'chow' ? { type: 'chow', tiles: [k, Tiles.next(k, 1), Tiles.next(k, 2)] }
          : state.mode === 'pung' ? { type: 'pung', tiles: [k, k, k] }
          : { type: 'kong', tiles: [k, k, k, k], concealed: state.mode === 'ckong' };
        b.melds.push(meld);
      }
    } else if (d.rm != null) {
      const [t2] = b.concealed.splice(+d.rm, 1);
      if (t2 === b.winTile && !b.concealed.includes(t2)) b.winTile = b.concealed[b.concealed.length - 1] || null;
    } else if (d.rmMeld != null) b.melds.splice(+d.rmMeld, 1);
    else if (d.win) b.winTile = d.win;
    else if (d.flower) b.flowers.push(d.flower);
    else if (d.rmFlower) b.flowers = b.flowers.filter(f => f !== d.rmFlower);
    else if (d.mode) state.mode = d.mode;
    else if (d.wt) b.winType = d.wt;
    persist(); renderBench();
  }

  /* ---------------------- Rules editor ----------------------- */
  function renderRules() {
    const r = state.rules, st = style(), p = r.payout, unit = st.unit;
    $('#rName').value = r.rulesetName || '';
    $('#rMin').value = r.minFaan; $('#rLimit').value = r.limitFaan;
    $('#rCap').checked = !!r.capAtLimit; $('#rBonus').checked = !!r.bonusTiles; $('#rQuad').checked = !!r.sevenPairsAllowQuad;
    const isTable = p.mode === 'table';
    const formulaModes = Object.entries(Payout.modes).filter(([k, m]) => m.fn);
    const fMode = isTable ? (p.formulaMode || 'fullSpicy') : p.mode;
    document.querySelectorAll('#pKind button').forEach(x => x.classList.toggle('on', (x.dataset.pk === 'table') === isTable));
    $('#pKindHint').textContent = isTable
      ? 'Type exactly what each player pays for every ' + unit + ' count.'
      : 'Amounts come from a scale and shares. Switch to Custom table to type any amounts you like.';
    $('#formulaBox').classList.toggle('hidden', isTable);
    $('#tableTools').classList.toggle('hidden', !isTable);
    $('#customiseRow').classList.toggle('hidden', isTable);
    $('#pMode').innerHTML = formulaModes.map(([k, m]) => `<option value="${k}" ${k === fMode ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
    $('#tFrom').innerHTML = formulaModes.map(([k, m]) => `<option value="${k}" ${k === fMode ? 'selected' : ''}>${esc(m.name)}</option>`).join('');

    $('#pDis').value = p.discarderShare; $('#pOth').value = p.othersShareOnDiscard; $('#pSelf').value = p.selfDrawShare; $('#pDealer').value = p.dealerMultiplier;
    const presetKey = Object.keys(PAYOUT_PRESETS).find(k => ['discarderShare', 'othersShareOnDiscard', 'selfDrawShare'].every(f => +PAYOUT_PRESETS[k][f] === +p[f]));
    $('#pPreset').innerHTML = Object.entries(PAYOUT_PRESETS).map(([k, x]) => `<option value="${k}" ${k === presetKey ? 'selected' : ''}>${esc(x.name)}</option>`).join('') +
      `<option value="" ${presetKey ? '' : 'selected'}>Custom shares</option>`;
    document.querySelectorAll('.unit').forEach(u => u.textContent = unit);
    document.querySelectorAll('#pUnits button').forEach(x => x.classList.toggle('on', x.dataset.pu === (isMoney() ? 'money' : 'chips')));
    $('#pSymWrap').classList.toggle('hidden', !isMoney());
    if (document.activeElement !== $('#pSym')) $('#pSym').value = sym();
    document.querySelectorAll('.amtUnit').forEach(u => u.textContent = unitsLabel());
    decorateAmountInputs();
    renderPayTable();

    // patterns grouped — each row shows what it actually scores
    const groups = {};
    for (const pat of st.patterns) (groups[pat.group] = groups[pat.group] || []).push(pat);
    $('#patterns').innerHTML = Object.entries(groups).map(([g, list]) => `<h3>${esc(g)}</h3>` + list.map(pat => {
      const c = Rules.patternConf(r, pat);
      const mod = c.enabled !== pat.enabledByDefault || c.faan !== pat.faan || c.limit !== pat.limit || c.special !== !!pat.special;
      const ov = pat.overrides.length ? ` Replaces: ${pat.overrides.map(id => (st.patterns.find(x => x.id === id) || {}).name || id).join(', ')}.` : '';
      const val = !c.enabled ? `<span class="val off">Off</span>`
        : c.special ? `<span class="val sp">★ Special pay</span>`
        : c.limit ? `<span class="val lim">Limit · ${r.limitFaan} ${unit}</span>`
        : `<input type="number" min="0" max="99" data-pf="faan" value="${c.faan}" aria-label="${unit}"><span class="u">${unit}${pat.perCount ? ' each' : ''}</span>`;
      return `<div class="pat ${c.enabled ? '' : 'off'} ${mod ? 'mod' : ''}" data-pat="${pat.id}">
        <label class="switch"><input type="checkbox" data-pf="enabled" ${c.enabled ? 'checked' : ''}><span></span></label>
        <div class="t"><span class="zh">${esc(pat.zh)}</span>${esc(pat.name)}</div>
        <div class="ctl">${val}</div>
        <div class="d">${esc(pat.desc)}${esc(ov)}
          <span class="opts"><label class="limtog"><input type="checkbox" data-pf="limit" ${c.limit && !c.special ? 'checked' : ''} ${c.enabled && !c.special ? '' : 'disabled'}>Score as limit hand</label>
          <label class="limtog sptog"><input type="checkbox" data-pf="special" ${c.special ? 'checked' : ''} ${c.enabled ? '' : 'disabled'}>Special payout (above the limit)</label>
          ${mod ? `<a href="#" data-reset-pat="${pat.id}">Reset to ${pat.limit ? 'limit' : pat.faan + ' ' + unit}${pat.enabledByDefault ? '' : ' (off)'}</a>` : ''}</span></div></div>`;
    }).join('')).join('');

    // saved rulesets
    const names = Object.keys(state.saved);
    $('#savedList').innerHTML = names.length ? names.map(n => `<div class="chips" style="justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--line)">
      <span>${esc(n)}</span><span class="btnrow"><button class="btn sm" data-load="${esc(n)}">Load</button><button class="btn sm danger" data-del="${esc(n)}">Delete</button></span></div>`).join('')
      : '<p class="muted">No saved rule sets yet.</p>';
  }

  function renderPayTable() {
    const r = state.rules, st = style(), p = r.payout, unit = st.unit, others = st.players - 1;
    const isTable = p.mode === 'table';
    const dealer = +p.dealerMultiplier || 1;
    let rows = '';
    for (let f = Math.max(0, r.minFaan); f <= r.limitFaan; f++) {
      const a = Payout.amounts(f, p);
      const own = isTable ? Payout.tableRow((p.table || {})[f], p) : null;
      const cell = (k) => isTable
        ? curWrap(`<input type="number" min="0" data-tc="${f}:${k}" value="${own ? amtVal(own[k]) : ''}" placeholder="${amtVal(a[k])}" step="${isMoney() ? '0.01' : 'any'}" aria-label="${f} ${unit} ${k}">`)
        : money(a[k]);
      const disc = a.discarder + a.other * (others - 1), self = a.self * others;
      rows += `<tr><td>${f}${f === r.limitFaan ? ' <span class="badge lim">limit</span>' : ''}</td><td>${cell('discarder')}</td><td>${cell('other')}</td><td>${cell('self')}</td>
        <td class="sum">${money(disc)}<br><span class="muted">${money(self)}</span></td></tr>`;
    }
    // special-pay rows: one per pattern marked special, always editable
    const specials = st.patterns.filter(pat => Rules.patternConf(r, pat).enabled && Rules.patternConf(r, pat).special);
    for (const pat of specials) {
      const a = Payout.specialAmounts(pat.id, p, r.limitFaan);
      const own = Payout.tableRow((p.special || {})[pat.id], p);
      const cell = (k) => curWrap(`<input type="number" min="0" data-sp="${pat.id}:${k}" value="${own ? amtVal(own[k]) : ''}" placeholder="${amtVal(a[k])}" step="${isMoney() ? '0.01' : 'any'}" aria-label="${esc(pat.name)} special ${k}">`);
      const disc = a.discarder + a.other * (others - 1), self = a.self * others;
      rows += `<tr class="sprow"><td><b>★ ${r.limitFaan + 1}</b><span class="badge sp">${esc(pat.zh)}</span><span class="muted spname">${esc(pat.name)}</span></td><td>${cell('discarder')}</td><td>${cell('other')}</td><td>${cell('self')}</td>
        <td class="sum">${money(disc)}<br><span class="muted">${money(self)}</span></td></tr>`;
    }
    $('#payTable').innerHTML = `<thead><tr><th>${unit}</th><th>Discarder pays</th><th>Each other player<br><span class="muted">on a discard</span></th><th>Each player<br><span class="muted">on self-draw</span></th><th>Winner gets<br><span class="muted">discard / self</span></th></tr></thead><tbody>${rows}</tbody>` +
      (specials.length ? `<caption class="muted" style="caption-side:bottom;text-align:left;padding-top:6px">★ rows are special payouts. They only pay for that hand, so no other hand can score above ${r.limitFaan} ${unit}. Leave a ★ row blank to use the next step of your formula.</caption>` : '') +
      (dealer !== 1 ? `<caption class="muted" style="caption-side:bottom;text-align:left;padding-top:6px">Payments to or from the dealer are ×${dealer} on top of these.</caption>` : '');
  }

  /* Redraw after focus has moved (Tab/click), then put focus back on the
     equivalent field in the new HTML — so redraws never break tabbing. */
  let pendingRedraw = null;
  function focusKey(el) {
    if (!el || el === document.body) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    if (el.dataset.tc) return `[data-tc="${el.dataset.tc}"]`;
    if (el.dataset.sp) return `[data-sp="${el.dataset.sp}"]`;
    const pat = el.closest('[data-pat]');
    if (pat && el.dataset.pf) return `[data-pat="${pat.dataset.pat}"] [data-pf="${el.dataset.pf}"]`;
    if (pat && el.dataset.resetPat) return `[data-reset-pat="${el.dataset.resetPat}"]`;
    return null;
  }
  function keepFocus(render) {
    if (pendingRedraw) return;
    pendingRedraw = setTimeout(() => {
      pendingRedraw = null;
      const a = document.activeElement, key = focusKey(a);
      const typing = a && a.tagName === 'INPUT' && (a.type === 'number' || a.type === 'text');
      const val = typing ? a.value : null;
      render();
      const n = key && $(key);
      if (n && n !== document.activeElement) {
        n.focus({ preventScroll: true });
        if (typing && n.value !== val) n.value = val;   // keep what they started typing
        if (n.select && typing) try { n.select(); } catch (err) { /* not selectable */ }
      }
    }, 0);
  }

  function rulesInput(e) {
    const r = state.rules, p = r.payout, el = e.target;
    const num = (v, d) => (v === '' || isNaN(+v) ? d : +v);
    switch (el.id) {
      case 'rName': r.rulesetName = el.value; break;
      case 'rMin': r.minFaan = num(el.value, r.minFaan); break;
      case 'rLimit': r.limitFaan = Math.max(1, num(el.value, r.limitFaan)); break;
      case 'rCap': r.capAtLimit = el.checked; break;
      case 'rBonus': r.bonusTiles = el.checked; break;
      case 'rQuad': r.sevenPairsAllowQuad = el.checked; break;
      case 'pMode': p.mode = el.value; p.formulaMode = el.value; break;
      case 'tFrom': case 'tBase': return;
      case 'pBase': p.base = num(el.value, p.base); break;
      case 'pDis': p.discarderShare = num(el.value, 0); break;
      case 'pOth': p.othersShareOnDiscard = num(el.value, 0); break;
      case 'pSelf': p.selfDrawShare = num(el.value, 0); break;
      case 'pDealer': p.dealerMultiplier = num(el.value, 1); break;
      case 'pSym': p.currencySymbol = el.value.trim().slice(0, 4) || '$'; if (e.type === 'input') { document.querySelectorAll('.amtUnit').forEach(u => u.textContent = unitsLabel()); persist(); return; } break;
      case 'pPreset': if (el.value) Object.assign(p, { discarderShare: PAYOUT_PRESETS[el.value].discarderShare, othersShareOnDiscard: PAYOUT_PRESETS[el.value].othersShareOnDiscard, selfDrawShare: PAYOUT_PRESETS[el.value].selfDrawShare }); break;
      default:
        if (el.dataset.sp) {
          const [id, k] = el.dataset.sp.split(':');
          p.special = p.special || {};
          const row = Payout.tableRow(p.special[id], p) || Object.assign({}, Payout.specialAmounts(id, p, r.limitFaan));
          if (el.value === '' && e.type === 'change') {
            const ins = [...document.querySelectorAll(`[data-sp^="${id}:"]`)];
            if (ins.every(i => i.value === '')) delete p.special[id];
            else { row[k] = 0; p.special[id] = row; }
          } else if (el.value !== '') { row[k] = num(el.value, 0); p.special[id] = row; }
          persist();
          if (e.type === 'change') keepFocus(renderPayTable);
          return;
        }
        if (el.dataset.tc) {
          const [f, k] = el.dataset.tc.split(':');
          p.table = p.table || {};
          const row = Payout.tableRow(p.table[f], p) || Object.assign({}, Payout.amounts(+f, p));
          if (el.value === '' && e.type === 'change') {
            // clearing every box in a row makes it follow the row above
            const ins = [...document.querySelectorAll(`[data-tc^="${f}:"]`)];
            if (ins.every(i => i.value === '')) delete p.table[f];
            else { row[k] = 0; p.table[f] = row; }
          } else if (el.value !== '') { row[k] = num(el.value, 0); p.table[f] = row; }
          persist();
          if (e.type === 'change') keepFocus(renderPayTable);
          return;
        }
        if (el.dataset.pf) {
          const id = el.closest('[data-pat]').dataset.pat;
          const pat = style().patterns.find(x => x.id === id);
          const cur = Rules.patternConf(r, pat);
          const f = el.dataset.pf;
          cur[f] = f === 'faan' ? num(el.value, pat.faan) : el.checked;
          r.patterns[id] = cur;
        }
    }
    persist();
    // re-render without stealing focus from text/number fields while typing
    if (e.type === 'change' || el.type === 'checkbox' || el.tagName === 'SELECT') keepFocus(renderRules);
    renderHeaderOnly();
  }
  function renderHeaderOnly() { $('#rulesetName').textContent = state.rules.rulesetName || 'House rules'; }

  async function rulesClick(e) {
    const t = e.target.closest('button,a,[data-reset-pat],[data-load],[data-del]') || e.target;
    const p = state.rules.payout, lim = Math.max(state.rules.limitFaan, 13);
    if (t.dataset.pu) { p.units = t.dataset.pu; persist(); renderRules(); if (state.tab === 'bench') renderBench(); return; }
    if (t.dataset.pk) {
      if (t.dataset.pk === 'table' && p.mode !== 'table') {
        p.formulaMode = p.mode;
        if (!p.table || !Object.keys(p.table).length) p.table = Payout.buildTable(p, p.mode, p.base, lim);
        p.mode = 'table';
      } else if (t.dataset.pk === 'formula' && p.mode === 'table') p.mode = p.formulaMode || 'fullSpicy';
      persist(); renderRules(); return;
    }
    if (t.id === 'btnCustomise') {
      const had = p.table && Object.keys(p.table).length;
      if (had && !(await confirmBox('Replace your custom table?', 'You already have a custom table. This overwrites it with the amounts shown here.', 'Replace'))) {
        p.formulaMode = p.mode; p.mode = 'table'; persist(); renderRules(); return;
      }
      p.formulaMode = p.mode; p.table = Payout.buildTable(p, p.mode, p.base, lim); p.mode = 'table';
      persist(); renderRules(); toast('Custom table ready — tap any amount to change it'); return;
    }
    if (t.id === 'btnRefill') {
      const from = $('#tFrom').value, base = +$('#tBase').value || 0;
      if (await confirmBox('Refill the whole table?', 'Every amount you have typed will be replaced with ' + Payout.modes[from].name.toLowerCase() + ' amounts.', 'Refill')) {
        p.table = Payout.buildTable(p, from, base, lim); persist(); renderPayTable(); toast('Table refilled');
      }
      return;
    }
    if (t.dataset.resetPat) { e.preventDefault(); delete state.rules.patterns[t.dataset.resetPat]; persist(); renderRules(); return; }
    if (t.dataset.load) {
      const n = t.dataset.load;
      if (await confirmBox('Load "' + n + '"?', 'This replaces the rules you are editing now. Save them first if you want to keep them.', 'Load', false)) {
        state.rules = Rules.normalize(JSON.parse(JSON.stringify(state.saved[n]))); persist(); renderAll(); toast('Loaded ' + n);
      }
      return;
    }
    if (t.dataset.del) {
      const n = t.dataset.del;
      if (await confirmBox('Delete "' + n + '"?', 'This saved rule set will be removed from this device. This can\'t be undone.', 'Delete')) {
        delete state.saved[n]; persist(); renderRules(); toast('Deleted');
      }
      return;
    }
    switch (t.id) {
      case 'btnSaveAs': {
        const n = (state.rules.rulesetName || '').trim() || 'My house rules';
        if (state.saved[n] && !(await confirmBox('Overwrite "' + n + '"?', 'A saved rule set with this name already exists.', 'Overwrite'))) return;
        state.saved[n] = JSON.parse(JSON.stringify(state.rules)); persist(); renderRules(); toast('Saved "' + n + '"');
        break;
      }
      case 'btnExport':
        await textBox('Export house rules', JSON.stringify(state.rules, null, 2), null, 'Copy this and send it to your friends — they can paste it into Import.');
        break;
      case 'btnImport': {
        const txt = await textBox('Import house rules', '', 'Import', 'Paste rules exported from this app. This replaces the rules you are editing.');
        if (txt == null) return;
        try {
          const obj = JSON.parse(txt);
          if (!obj || typeof obj !== 'object' || !obj.payout) throw new Error('not a rules file');
          state.rules = Rules.normalize(obj); persist(); renderAll(); toast('Imported');
        } catch (err) { toast('That doesn\'t look like a rules export.'); }
        break;
      }
      case 'btnBackup': window.MJBackup && window.MJBackup.open(); break;
      case 'btnReset':
        if (await confirmBox('Reset to default rules?', 'All your changes to scoring, payouts and patterns will go back to the ' + style().name + ' defaults. Saved rule sets are kept.', 'Reset')) {
          state.rules = Rules.defaults(state.rules.styleId); persist(); renderAll(); toast('Rules reset');
        }
        break;
    }
  }

  /* ------------------------ Self-test ------------------------ */
  function renderTests() {
    const res = MJTests.run(MJ);
    const pass = res.filter(x => x.pass).length;
    $('#testSummary').innerHTML = `<span class="badge ${pass === res.length ? 'ok' : 'no'}">${pass} / ${res.length} passed</span> <span class="muted">Checks the scoring engine against default Cantonese rules (your house rules don't affect this).</span>`;
    $('#testList').innerHTML = res.map(x => `<div class="test"><b class="${x.pass ? 'pass' : 'fail'}">${x.pass ? '✓' : '✗'}</b> ${esc(x.name)}${x.fails.length ? `<div class="muted">${esc(x.fails.join('; '))}</div>` : ''}</div>`).join('');
    $('#roadmap').innerHTML = Object.values(STYLES).map(s => `<li><b>${esc(s.name)}</b> — ${s.available ? '<span class="badge ok">Rules engine ready</span>' : `<span class="badge">Planned</span> <span class="muted">${esc(s.note || '')}</span>`}</li>`).join('');
  }

  /* -------------------------- Wire --------------------------- */
  function renderAll() { renderHeader(); renderBench(); renderRules(); }

  function init() {
    $('nav.tabs').addEventListener('click', e => {
      const b = e.target.closest('[data-tab]'); if (!b) return;
      state.tab = b.dataset.tab; renderHeader();
      if (state.tab === 'tests') renderTests();
      if (state.tab === 'bench') renderBench();
      window.scrollTo(0, 0);
    });
    $('#styleSel').addEventListener('change', e => {
      const s = STYLES[e.target.value];
      if (!s.available) { toast(s.name + ' is coming soon'); renderHeader(); return; }
      state.rules = Rules.normalize(Object.assign(Rules.defaults(s.id), {})); persist(); renderAll();
    });
    $('[data-view="bench"]').addEventListener('click', benchClick);
    $('#seatWind').addEventListener('change', e => { state.bench.seatWind = e.target.value; persist(); renderBench(); });
    $('#roundWind').addEventListener('change', e => { state.bench.roundWind = e.target.value; persist(); renderBench(); });
    $('#discarder').addEventListener('change', e => { state.bench.discarder = e.target.value; persist(); renderResult(); });
    document.querySelectorAll('[data-flag]').forEach(c => c.addEventListener('change', () => {
      state.bench.flags[c.dataset.flag] = c.checked; persist(); renderResult();
    }));
    $('#examples').addEventListener('change', e => {
      const c = MJTests.CASES[e.target.value]; if (!c) return;
      state.bench = Object.assign(blankBench(), JSON.parse(JSON.stringify(c.ctx)));
      state.bench.flags = state.bench.flags || {};
      e.target.value = ''; persist(); renderBench(); toast('Example loaded');
    });
    $('#btnClear').addEventListener('click', async () => {
      if (!state.bench.concealed.length && !state.bench.melds.length && !state.bench.flowers.length) return;
      if (await confirmBox('Clear the hand?', 'Removes all tiles, melds and flowers from the test bench.', 'Clear')) {
        const keep = { seatWind: state.bench.seatWind, roundWind: state.bench.roundWind };
        state.bench = Object.assign(blankBench(), keep); persist(); renderBench();
      }
    });
    const rv = $('[data-view="rules"]');
    rv.addEventListener('input', rulesInput);
    rv.addEventListener('change', rulesInput);
    rv.addEventListener('click', rulesClick);
    $('#btnRunTests').addEventListener('click', () => { renderTests(); toast('Tests run'); });
    renderAll();
  }
  // Small public surface for the Play tab (play.js), so it reuses the same tiles, modals and scoring view.
  window.MJApp = {
    tileHTML, confirmBox, toast, esc, fmtAmount, hitsTableHTML,
    getRules: () => JSON.parse(JSON.stringify(state.rules)),
    get tab() { return state.tab; }
  };
  document.addEventListener('DOMContentLoaded', init);
})();