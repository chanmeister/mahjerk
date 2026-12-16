/* =====================================================================
   Mahjerk Backup  (export / import everything this device has saved)
   ---------------------------------------------------------------------
   Core (no DOM):
     MJBackup.collect()            -> backup object {app, v, exported, data}
     MJBackup.parse(text)          -> {ok, data, parts[], error?}
     MJBackup.write(data, parts)   -> writes the chosen parts to localStorage
   UI:
     MJBackup.open()               -> the Backup / transfer dialog
   Parts: rules (house rules in use), saved (named rule sets, merged),
          settings (Play options), match (match in progress), bench
          (Hand scorer hand). After an import the page reloads so every
          module starts from the new data.
   Storage keys: mj.rules, mj.saved, mj.bench, mj.play {settings, match}.
   ===================================================================== */
(function (root) {
  'use strict';
  const APP = 'mahjerk', VERSION = 1;
  const PARTS = [
    ['rules', 'House rules in use'],
    ['saved', 'Saved rule sets (added to yours; same names are replaced)'],
    ['settings', 'Play options (names, bots, speed, sound, colours)'],
    ['match', 'Match in progress'],
    ['bench', 'Hand scorer hand']
  ];

  function read(k) { try { const v = localStorage.getItem('mj.' + k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function put(k, v) { localStorage.setItem('mj.' + k, JSON.stringify(v)); }

  function collect() {
    const play = read('play') || {};
    const data = { rules: read('rules'), saved: read('saved'), settings: play.settings || null,
      match: play.match || null, bench: read('bench') };
    Object.keys(data).forEach(k => { if (data[k] == null) delete data[k]; });
    return { app: APP, v: VERSION, exported: new Date().toISOString(), data };
  }

  function partsOf(data) { return PARTS.map(p => p[0]).filter(k => data[k] != null); }

  function parse(text) {
    let obj;
    try { obj = JSON.parse(String(text || '').trim()); } catch (e) { return { ok: false, error: 'That isn\'t a Mahjerk backup (not valid JSON).' }; }
    if (!obj || typeof obj !== 'object') return { ok: false, error: 'That isn\'t a Mahjerk backup.' };
    // A plain house-rules export from the House rules tab.
    if (obj.payout && obj.patterns) return { ok: true, data: { rules: obj }, parts: ['rules'], rulesOnly: true };
    if (obj.app !== APP || !obj.data || typeof obj.data !== 'object') return { ok: false, error: 'That isn\'t a Mahjerk backup.' };
    if (obj.v > VERSION) return { ok: false, error: 'This backup comes from a newer version of Mahjerk. Update the app first.' };
    const d = obj.data, bad = [];
    if (d.rules != null && !(d.rules.payout && d.rules.patterns)) bad.push('house rules');
    if (d.saved != null && (typeof d.saved !== 'object' || Array.isArray(d.saved))) bad.push('saved rule sets');
    if (d.match != null && !(d.match.seed != null && Array.isArray(d.match.actions))) bad.push('match');
    if (bad.length) return { ok: false, error: 'The backup is damaged (' + bad.join(', ') + ').' };
    const parts = partsOf(d);
    if (!parts.length) return { ok: false, error: 'That backup is empty.' };
    return { ok: true, data: d, parts, exported: obj.exported };
  }

  function write(data, parts) {
    const has = k => parts.includes(k) && data[k] != null;
    if (has('rules')) put('rules', data.rules);
    if (has('saved')) put('saved', Object.assign({}, read('saved') || {}, data.saved));
    if (has('bench')) put('bench', data.bench);
    if (has('settings') || has('match')) {
      const play = read('play') || {};
      if (has('settings')) play.settings = data.settings;
      if (has('match')) play.match = data.match;
      put('play', play);
    }
  }

  /* ------------------------------ UI ------------------------------ */
  const App = () => root.MJApp;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fileName = () => 'mahjerk-backup-' + new Date().toISOString().slice(0, 10) + '.json';

  function summary(data) {
    const n = data.saved ? Object.keys(data.saved).length : 0;
    const m = data.match;
    return PARTS.filter(p => data[p[0]] != null).map(([k, label]) => {
      let extra = '';
      if (k === 'rules') extra = ' — ' + (data.rules.rulesetName || 'House rules');
      if (k === 'saved') extra = ' — ' + n + ' set' + (n === 1 ? '' : 's');
      if (k === 'match' && m) extra = ' — hand ' + (m.handsStarted || 1);
      return { k, label: label.replace(/ \(.*\)$/, '') + extra };
    });
  }

  function modal(html) {
    const m = document.createElement('div');
    m.className = 'modal bk';
    m.innerHTML = '<div class="box">' + html + '</div>';
    document.body.appendChild(m);
    return m;
  }

  // Inside a Claude artifact, files go through its downloads capability;
  // on GitHub Pages (or any normal page) a plain blob link works.
  let dlCap = null;
  const inArtifact = () => !!(root.claude && typeof root.claude.use === 'function');
  function warmDownloads() { if (inArtifact() && !dlCap) dlCap = root.claude.use('downloads').catch(() => null); }
  async function download(text) {
    if (inArtifact()) {
      const d = await (warmDownloads(), dlCap);
      if (!d) return 'Download isn\'t available here — use Copy text';
      try { await d.save({ filename: fileName(), data: text }); return 'Backup saved'; }
      catch (e) { return e && e.code === 'declined' ? 'Download cancelled' : 'Download blocked here — use Copy text'; }
    }
    try {
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url; a.download = fileName(); document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      return 'Backup downloaded';
    } catch (e) { return 'Download blocked here — use Copy text'; }
  }

  async function copy(text, ta) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* blocked: fall back */ }
    try { ta.focus(); ta.select(); return document.execCommand('copy'); } catch (e) { return false; }
  }

  function open() {
    warmDownloads();
    const text = JSON.stringify(collect(), null, 1);
    const have = summary(collect().data);
    const m = modal(`<h3>Backup / transfer</h3>
      <p class="muted">Move your house rules, saved rule sets, options and match between devices, or between the installed app and the Claude artifact. Each place keeps its own storage.</p>
      <h4>Export</h4>
      <p class="muted sm">${have.length ? 'Contains: ' + have.map(h => esc(h.label)).join(' · ') : 'Nothing saved on this device yet.'}</p>
      <div class="btnrow"><button class="btn primary" data-b="dl">Download file</button><button class="btn" data-b="copy">Copy text</button></div>
      <textarea class="bkout" readonly>${esc(text)}</textarea>
      <h4>Import</h4>
      <div class="btnrow"><button class="btn" data-b="file">Choose file…</button><button class="btn" data-b="paste">Paste text…</button>
        <input type="file" accept=".json,application/json,text/plain" hidden></div>
      <div class="btnrow" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-b="close">Close</button></div>`);
    const ta = m.querySelector('.bkout'), inp = m.querySelector('input[type=file]');
    const close = () => m.remove();
    m.addEventListener('click', async e => {
      if (e.target === m) return close();
      const b = e.target.closest('[data-b]'); if (!b) return;
      switch (b.dataset.b) {
        case 'close': return close();
        case 'dl': App().toast(await download(text)); break;
        case 'copy': App().toast(await copy(text, ta) ? 'Copied — paste it into Import on the other device' : 'Select the text below and copy it'); break;
        case 'file': inp.value = ''; inp.click(); break;
        case 'paste': {
          const t = await pasteBox(); if (t != null) { close(); review(t); }
          break;
        }
      }
    });
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => { close(); review(String(r.result)); };
      r.onerror = () => App().toast('Couldn\'t read that file');
      r.readAsText(f);
    });
  }

  function pasteBox() {
    return new Promise(res => {
      const m = modal(`<h3>Paste backup</h3><p class="muted">Paste the text from "Copy text" (or a house-rules export).</p>
        <textarea class="bkin"></textarea>
        <div class="btnrow" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-b="no">Cancel</button><button class="btn primary" data-b="ok">Next</button></div>`);
      const ta = m.querySelector('textarea'); ta.focus();
      m.addEventListener('click', e => {
        const b = e.target.closest('[data-b]');
        if (e.target === m || b) { const v = ta.value; m.remove(); res(b && b.dataset.b === 'ok' ? v : null); }
      });
    });
  }

  function review(text) {
    const p = parse(text);
    if (!p.ok) { App().toast(p.error); return; }
    const rows = summary(p.data);
    const when = p.exported ? new Date(p.exported).toLocaleString() : '';
    const m = modal(`<h3>Import backup</h3>
      <p class="muted">${p.rulesOnly ? 'This is a house-rules export.' : 'Backup' + (when ? ' from ' + esc(when) : '') + '.'} Tick what to bring in. Ticked parts replace what this device has now (saved rule sets are added to yours).</p>
      <div class="bkparts">${rows.map(r => `<label class="chk"><input type="checkbox" data-k="${r.k}" checked>${esc(r.label)}</label>`).join('')}</div>
      <p class="muted sm">The page reloads after importing.</p>
      <div class="btnrow" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-b="no">Cancel</button><button class="btn danger" data-b="ok">Import</button></div>`);
    m.addEventListener('click', async e => {
      const b = e.target.closest('[data-b]');
      if (e.target === m || (b && b.dataset.b === 'no')) return m.remove();
      if (!b || b.dataset.b !== 'ok') return;
      const parts = [...m.querySelectorAll('[data-k]:checked')].map(x => x.dataset.k);
      if (!parts.length) { App().toast('Nothing ticked'); return; }
      const lost = [];
      if (parts.includes('rules')) lost.push('your current house rules');
      if (parts.includes('match') && collect().data.match) lost.push('the match in progress here');
      if (parts.includes('settings')) lost.push('your Play options');
      m.remove();
      if (lost.length && !(await App().confirmBox('Replace data on this device?', 'This replaces ' + lost.join(', ') + '. This can\'t be undone — export a backup first if you might want it back.', 'Import'))) return;
      try { write(p.data, parts); } catch (err) { App().toast('Couldn\'t save — storage is full or blocked'); return; }
      root.__mjFrozen = true; // stop other modules re-saving old state before the reload
      App().toast('Imported — reloading…');
      setTimeout(() => location.reload(), 500);
    });
  }

  root.MJBackup = { collect, parse, write, open, PARTS, VERSION };
})(typeof window !== 'undefined' ? window : globalThis);
