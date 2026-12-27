(function () {
  'use strict';
  const KEY = 'crew-payroll-v1';
  const $ = s => document.querySelector(s);
  const view = $('#view'), editor = $('#editor'), toastEl = $('#toast');
  const euro = n => '€' + (n || 0).toLocaleString('en-IE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = o => JSON.parse(JSON.stringify(o));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const today = () => iso(new Date());
  const nextDay = s => { const d = new Date(s + 'T12:00'); d.setDate(d.getDate() + 1); return iso(d); };
  const niceDate = s => new Date(s + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

  /* ---------- storage ---------- */
  const pick = (v, allowed, fallback) => allowed.includes(v) ? v : fallback;
  function cleanEntry(e) {
    return {
      id: uid(),
      date: /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : today(),
      name: String(e.name || '').slice(0, 60),
      position: pick(e.position, ['Gaffer', 'Best Boy', 'Spark'], 'Spark'),
      shift: pick(e.shift, ['full', 'half', 'off'], 'full'),
      start: /^\d{2}:\d{2}$/.test(e.start) ? e.start : '',
      end: /^\d{2}:\d{2}$/.test(e.end) ? e.end : '',
      load: pick(e.load, ['', 'load', 'unload', 'both'], ''),
      rl: !!e.rl,
      mp: pick(Number(e.mp), [0, 0.5, 1, 1.5, 2], 0) * 60,
      drive: pick(e.drive, ['', 'B', 'C'], ''),
      car: pick(e.car, ['', 'in', 'off'], ''),
      day6: !!e.day6, day7: !!e.day7, red: !!e.red
    };
  }
  /* mp is stored in minutes */
  const restore = e => ({ ...cleanEntry({ ...e, mp: Number(e.mp) / 60 }), id: String(e.id || uid()).replace(/[^\w-]/g, '') });
  function cleanRates(r) {
    const out = clone(Calc.DEFAULT_RATES);
    const num = (v, d) => Number.isFinite(Number(v)) && v !== '' && v !== null && Number(v) >= 0 ? Number(v) : d;
    for (const k in out) {
      if (k === 'positions') for (const p in out.positions) for (const f in out.positions[p]) out.positions[p][f] = num(r?.positions?.[p]?.[f], out.positions[p][f]);
      else out[k] = num(r?.[k], out[k]);
    }
    return out;
  }
  const newSheet = name => ({ id: uid(), name, entries: [], expendables: '' });
  const cleanSheet = s => ({ id: uid(), name: String(s?.name || 'Timesheet').slice(0, 60), entries: Array.isArray(s?.entries) ? s.entries.map(restore) : [], expendables: String(s?.expendables || '') });

  let state, storageOk = true;
  function load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { storageOk = false; }
    if (raw) {
      try {
        const d = JSON.parse(raw);
        const sheets = d.sheets.map(s => ({ ...cleanSheet(s), id: s.id }));
        if (sheets.length) return { sheets, current: sheets.some(s => s.id === d.current) ? d.current : sheets[0].id, rates: cleanRates(d.rates) };
      } catch (e) {
        try { localStorage.setItem(KEY + '-damaged', raw); } catch (_) {}
      }
    }
    const first = newSheet('My timesheet');
    return { sheets: [first], current: first.id, rates: clone(Calc.DEFAULT_RATES) };
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); storageOk = true; }
    catch (e) { storageOk = false; toast('Could not save on this phone. Export a backup.'); }
  }
  state = load();
  const sheet = () => state.sheets.find(s => s.id === state.current);

  let toastTimer;
  function toast(msg, undo) {
    const t = toastEl;
    /* a modal dialog covers the page, so the message has to live inside it */
    (editor.open ? editor : document.body).appendChild(t);
    t.textContent = msg;
    if (undo) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = 'Undo';
      b.onclick = () => { undo(); t.className = ''; };
      t.appendChild(b);
    }
    t.className = 'show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = ''; }, undo ? 6000 : 2500);
  }

  /* ---------- screens ---------- */
  let tab = 'shifts';
  function render() {
    const s = sheet(), people = Calc.summarize(s.entries, state.rates);
    $('#sheetBtn').textContent = s.name + ' ▾';
    $('#grand').textContent = euro(people.reduce((a, p) => a + p.total, 0));
    $('#fab').hidden = tab !== 'shifts';
    document.querySelectorAll('nav button').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
    view.innerHTML = ({ shifts: shiftsView, summary: () => summaryView(people), rates: ratesView, files: filesView })[tab]();
  }

  function chips(e, c) {
    const out = [];
    if (e.shift !== 'off' && (!e.start || !e.end)) out.push(['Times missing', 1]);
    if (c.ot) out.push(['OT ' + Calc.hm(c.ot)]);
    if (c.ta) out.push(['TA ' + Calc.hm(c.ta), 1]);
    if (c.mp) out.push(['MP ' + Calc.hm(c.mp)]);
    if (e.rl) out.push(['RL']);
    if (c.night) out.push(['Night']);
    if (e.load) out.push([{ load: 'Load', unload: 'Unload', both: 'Load & Unload' }[e.load]]);
    if (e.drive) out.push(['Cat ' + e.drive]);
    if (e.car) out.push([e.car === 'in' ? 'Crewcar in town' : 'Crewcar off town']);
    if (e.day7) out.push(['7th day ×' + state.rates.mult7]);
    else if (e.day6) out.push(['6th day ×' + state.rates.mult6]);
    if (e.red) out.push(['Red day']);
    return out.map(([t, w]) => `<span class="chip${w ? ' warn' : ''}">${esc(t)}</span>`).join('');
  }

  function shiftsView() {
    const s = sheet();
    if (!s.entries.length) return '<div class="empty">No shifts yet.<br>Tap <b>+ Add shift</b> to start.</div>';
    const ta = Calc.turnarounds(s.entries);
    const dates = [...new Set(s.entries.map(e => e.date))].sort().reverse();
    return dates.map(d => `<div class="day"><span>${esc(niceDate(d))}</span><button type="button" class="btn small" data-act="copyDay" data-date="${d}">Copy to next day</button></div>` +
      s.entries.filter(e => e.date === d).map(e => {
        const c = Calc.computeEntry(e, state.rates, ta.get(e.id));
        const time = e.shift === 'off' ? 'Off' : `${e.start || '--:--'} – ${e.end || '--:--'}${c.total !== null ? ' · ' + Calc.hm(c.total) : ''}`;
        return `<button type="button" class="card" data-act="edit" data-id="${e.id}">
          <div class="row"><span class="name">${esc(e.name)}</span><span class="money">${euro(c.pay)}</span></div>
          <div class="muted">${esc(e.position)}${e.shift === 'half' ? ' · Half shift' : ''} · ${time}</div>
          <div class="chips">${chips(e, c)}</div></button>`;
      }).join('')).join('');
  }

  function summaryView(people) {
    const s = sheet();
    return (people.length ? people.map(p => `<div class="card"><div class="row"><span class="name">${esc(p.name)}</span><span class="money">${euro(p.total)}</span></div><pre>${esc(p.text)}</pre></div>`).join('') +
      `<div class="actions"><button type="button" class="btn primary" data-act="share">Share summary</button><button type="button" class="btn" data-act="csv">Export CSV</button><button type="button" class="btn" data-act="print">Print / PDF</button></div>`
      : '<div class="empty">The summary appears after you add shifts.</div>') +
      `<h2>Expendables</h2><textarea id="expendables" rows="5" placeholder="Tape, gels, batteries… (notes only, not added to pay)">${esc(s.expendables)}</textarea>`;
  }

  const field = (path, label, value) => `<label><span>${label}</span><input type="number" inputmode="decimal" min="0" step="any" data-rate="${path}" value="${value}"></label>`;
  function ratesView() {
    const r = state.rates;
    const pos = Object.entries(r.positions).map(([n, p]) => {
      const f = (k, l) => field(`positions.${n}.${k}`, l, p[k]);
      return `<div class="card"><b>${n}</b><h2>Shift (€)</h2><div class="rate-grid">${f('full', 'Full 11+1h')}${f('half', 'Half 5.5h')}${f('prep', 'Prep/Load')}</div>
        <h2>Overtime (€ per hour)</h2><div class="rate-grid">${f('ot1', 'OT 1–2h')}${f('ot2', 'OT 3–4h')}${f('ot3', 'OT 5h+')}</div></div>`;
    }).join('');
    const list = [['load', 'Load'], ['unload', 'Unload'], ['loadUnload', 'Load & Unload'], ['catB', 'Driving Cat B'], ['catC', 'Driving Cat C'], ['carIn', 'Own car, in town'], ['carOff', 'Own car, off town'], ['red', 'Red calendar day'], ['night', 'Night tariff'], ['mult6', '6th day multiplier'], ['mult7', '7th day multiplier']];
    return `<h2>2026 Film &amp; Commercial Rate Card (EUR)</h2>${pos}
      <div class="card"><b>Priedai / Allowances</b><div class="two">${list.map(([k, l]) => field(k, l, r[k])).join('')}</div></div>
      <div class="card muted"><b>Rules</b>
        <p>OT starts after 12h. With Running Lunch (RL) it starts after 10h. A half shift of up to 5.5h is paid at the half rate; longer, or with RL, it is paid as a full shift.</p>
        <p>Turnaround (TA): each hour short of 11h rest is paid at OT tiers. Meal penalty (MP) is also paid at OT tiers. OT, TA and MP each start again at tier 1.</p>
        <p>Night: at least 3h worked between 22:00 and 06:00.</p>
        <p>6th and 7th day multiply the whole day, including allowances and night tariff. The red day amount is added afterwards.</p>
        <p>Prep/Load is listed on the rate card but is not used in any calculation.</p></div>
      <div class="actions no-print"><button type="button" class="btn danger" data-act="resetRates">Reset to 2026 rates</button></div>`;
  }

  function filesView() {
    return `${storageOk ? '' : '<div class="card">This browser is not saving data. Export a backup before closing.</div>'}
      <h2>Timesheets (one per project or week)</h2>` +
      state.sheets.map(s => `<div class="card"><div class="row"><b>${esc(s.name)}</b><span class="muted">${s.entries.length} shifts${s.id === state.current ? ' · open' : ''}</span></div>
        <div class="actions"><button type="button" class="btn small${s.id === state.current ? ' primary' : ''}" data-act="open" data-id="${s.id}">Open</button><button type="button" class="btn small" data-act="rename" data-id="${s.id}">Rename</button><button type="button" class="btn small danger" data-act="remove" data-id="${s.id}">Delete</button></div></div>`).join('') +
      `<div class="actions"><button type="button" class="btn primary" data-act="newSheet">+ New timesheet</button></div>
      <h2>Backup</h2><div class="card muted">Data stays on this phone only. Save a backup now and then, or to move it to another phone.
      <div class="actions"><button type="button" class="btn" data-act="backup">Save backup</button><button type="button" class="btn" data-act="restore">Restore backup</button></div></div>
      <input type="file" id="restoreFile" accept=".json,application/json" hidden>`;
  }

  /* ---------- shift editor ---------- */
  let draft, editingId;
  const crew = () => {
    const m = new Map();
    state.sheets.forEach(s => s.entries.forEach(e => m.set(Calc.nameKey(e.name), { name: e.name, position: e.position })));
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  };
  const seg = (name, legend, options, value) => `<fieldset><legend>${legend}</legend><div class="seg">${options.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}"${String(v) === String(value) ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></fieldset>`;

  function openEditor(entry, isNew) {
    editingId = isNew ? null : entry.id;
    draft = { ...entry };
    const r = state.rates, d = draft;
    editor.innerHTML = `<div class="ed-head"><button type="button" data-ed="cancel">Cancel</button><b>${isNew ? 'New shift' : 'Edit shift'}</b><button type="button" data-ed="save">Save</button></div>
      <form autocomplete="off">
        <label><span>Date</span><input type="date" name="date" value="${d.date}" required></label>
        <label><span>Name</span><input name="name" value="${esc(d.name)}" maxlength="60" autocapitalize="words"></label>
        <div class="chips quick">${crew().map(c => `<button type="button" data-ed="crew" data-name="${esc(c.name)}" data-pos="${c.position}">${esc(c.name)}</button>`).join('')}</div>
        ${seg('position', 'Pareigos (position)', [['Gaffer', 'Gaffer'], ['Best Boy', 'Best Boy'], ['Spark', 'Spark']], d.position)}
        ${seg('shift', 'Shift type', [['full', 'Full (11+1h)'], ['half', 'Half (5.5h)'], ['off', 'Off']], d.shift)}
        <div class="two"><label><span>Shift start</span><input type="time" name="start" value="${d.start}"></label><label><span>Shift end</span><input type="time" name="end" value="${d.end}"></label></div>
        ${seg('rl', 'Running lunch (RL)', [[0, 'No'], [1, 'Applies']], +d.rl)}
        ${seg('mp', 'Meal penalty (MP)', [[0, '–'], [30, '0.5h'], [60, '1h'], [90, '1.5h'], [120, '2h']], d.mp)}
        ${seg('load', 'Loading / unloading', [['', '–'], ['load', 'Load'], ['unload', 'Unload'], ['both', 'Both']], d.load)}
        ${seg('drive', 'Vairavimas (driving)', [['', '–'], ['B', `Cat B +€${r.catB}`], ['C', `Cat C +€${r.catC}`]], d.drive)}
        ${seg('car', 'Crewcar', [['', '–'], ['in', `In town +€${r.carIn}`], ['off', `Off town +€${r.carOff}`]], d.car)}
        ${seg('days', 'Day in a row', [['', 'Normal'], ['6', `6th ×${r.mult6}`], ['7', `7th ×${r.mult7}`]], d.day7 ? '7' : d.day6 ? '6' : '')}
        ${seg('red', 'Red calendar day', [[0, 'No'], [1, `Applies +€${r.red}`]], +d.red)}
        <div class="actions">${isNew ? '<button type="button" class="btn" data-ed="next">Save and add another</button>' : '<button type="button" class="btn" data-ed="dup">Duplicate</button><button type="button" class="btn danger" data-ed="delete">Delete</button>'}</div>
        <p></p>
        <div class="preview" id="preview"></div>
      </form>`;
    if (!editor.open) editor.showModal();
    editor.scrollTop = 0;
    preview();
  }

  function readForm() {
    const f = editor.querySelector('form');
    const v = n => f.elements[n].value;
    Object.assign(draft, {
      date: v('date'), name: v('name'), position: v('position'), shift: v('shift'), start: v('start'), end: v('end'),
      rl: v('rl') === '1', mp: Number(v('mp')), load: v('load'), drive: v('drive'), car: v('car'),
      day6: v('days') === '6', day7: v('days') === '7', red: v('red') === '1'
    });
  }
  /* the sheet's entries as they would be after saving the draft */
  function withDraft() {
    const list = sheet().entries.slice(), e = { ...draft, name: draft.name.trim(), id: editingId || draft.id };
    const i = list.findIndex(x => x.id === editingId);
    if (i >= 0) list[i] = e; else list.push(e);
    return { list, e };
  }
  function preview() {
    const box = $('#preview');
    if (!draft.date) { box.innerHTML = 'Pick a date.'; return; }
    const wasOpen = box.querySelector('details')?.open;
    const { list, e } = withDraft();
    const c = Calc.computeEntry(e, state.rates, Calc.turnarounds(list).get(e.id));
    const rows = c.lines.map(l => [l.label, euro(l.amount)]);
    if (c.mult !== 1) rows.push(['Day multiplier', '×' + c.mult]);
    if (c.red) rows.push(['Red calendar day', euro(c.red)]);
    box.innerHTML = `<div class="row"><span class="muted">Total ${c.total === null ? '–' : Calc.hm(c.total)} · OT ${Calc.hm(c.ot)}${c.ta ? ' · TA ' + Calc.hm(c.ta) : ''}${c.night ? ' · Night' : ''}</span><span class="money">${euro(c.pay)}</span></div>
      <details${wasOpen ? ' open' : ''}><summary>Breakdown</summary><table>${rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('')}</table></details>`;
  }

  function commit() {
    readForm();
    if (!draft.date || !draft.name.trim()) { toast('Enter a date and a name first.'); return false; }
    const { list, e } = withDraft();
    sheet().entries = list;
    editingId = e.id;
    save(); render();
    return true;
  }
  const blankEntry = () => {
    const last = sheet().entries[sheet().entries.length - 1];
    return { ...cleanEntry({ date: last?.date || today() }), start: last?.start || '', end: last?.end || '' };
  };

  editor.addEventListener('input', () => { readForm(); preview(); });
  editor.addEventListener('change', () => { readForm(); preview(); });
  editor.addEventListener('submit', ev => ev.preventDefault());
  editor.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') { ev.preventDefault(); ev.target.blur(); } });
  editor.addEventListener('click', ev => {
    const b = ev.target.closest('[data-ed]');
    if (!b) return;
    const act = b.dataset.ed;
    if (act === 'cancel') editor.close();
    else if (act === 'save') { if (commit()) editor.close(); }
    else if (act === 'crew') {
      const f = editor.querySelector('form');
      f.elements.name.value = b.dataset.name;
      f.elements.position.value = b.dataset.pos;
      readForm(); preview();
    } else if (act === 'next') {
      if (!commit()) return;
      const saved = draft.name.trim();
      openEditor({ ...draft, id: uid(), name: '', mp: 0, load: '', drive: '', car: '' }, true);
      toast(saved + ' saved');
    } else if (act === 'dup') {
      if (!commit()) return;
      openEditor({ ...draft, id: uid(), date: nextDay(draft.date) }, true);
      toast('Copy for the next day. Check and save.');
    } else if (act === 'delete') {
      const s = sheet(), i = s.entries.findIndex(x => x.id === editingId), [gone] = s.entries.splice(i, 1);
      editor.close(); save(); render();
      toast('Shift deleted', () => { s.entries.splice(i, 0, gone); save(); render(); });
    }
  });

  /* ---------- export ---------- */
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  async function sendFile(name, text, type) {
    const file = typeof File === 'function' ? new File([text], name, { type }) : null;
    if (file && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    download(name, text, type);
  }
  const fileName = () => sheet().name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'timesheet';
  function csv() {
    const s = sheet(), ta = Calc.turnarounds(s.entries);
    const cell = v => { let t = String(v ?? ''); if (/^[=+\-@]/.test(t) && t !== '-') t = "'" + t; return /[",\n;]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    const dur = m => m === null ? '' : Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
    const head = ['Date', 'Name', 'Pareigos', 'Shift Type', 'Shift Start', 'Shift End', 'Total Hours', 'OT', 'Loading/Unloading', 'TA', 'RL', 'MP', 'Vairavimas', 'Crewcar', '6 Day', '7 Day', 'Red Calendar Day', 'Night Shift', 'Pay EUR'];
    const rows = s.entries.slice().sort((a, b) => a.date.localeCompare(b.date)).map(e => {
      const c = Calc.computeEntry(e, state.rates, ta.get(e.id)), yes = v => v ? 'Applies' : '-';
      return [e.date, e.name, e.position, { full: 'Full Shift (11+1h)', half: 'Half-Shift (5.5h)', off: 'Off' }[e.shift], e.start, e.end, dur(c.total), dur(c.ot),
        { '': '-', load: 'Load', unload: 'Unload', both: 'Load & Unload' }[e.load], dur(c.ta), yes(e.rl), c.mp ? c.mp / 60 + 'h' : '-',
        e.drive ? 'Cat ' + e.drive : '-', { '': '-', in: 'In town', off: 'Off town' }[e.car], yes(e.day6), yes(e.day7), yes(e.red), yes(c.night), c.pay.toFixed(2)];
    });
    return '\ufeff' + [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n');
  }
  function summaryText() {
    const people = Calc.summarize(sheet().entries, state.rates);
    return sheet().name + '\n\n' + people.map(p => `${p.name}: ${euro(p.total)}\n${p.text}`).join('\n\n') +
      `\n\nTotal: ${euro(people.reduce((a, p) => a + p.total, 0))}` + (sheet().expendables.trim() ? '\n\nExpendables:\n' + sheet().expendables.trim() : '');
  }

  /* ---------- page actions ---------- */
  const actions = {
    edit: b => openEditor(sheet().entries.find(e => e.id === b.dataset.id), false),
    copyDay: b => {
      const s = sheet(), from = b.dataset.date, to = nextDay(from);
      const have = new Set(s.entries.filter(e => e.date === to).map(e => Calc.nameKey(e.name)));
      const copies = s.entries.filter(e => e.date === from && !have.has(Calc.nameKey(e.name)))
        .map(e => ({ ...e, id: uid(), date: to, mp: 0, red: false, day6: false, day7: false }));
      if (!copies.length) return toast('Everyone is already on ' + niceDate(to));
      s.entries.push(...copies); save(); render();
      const ids = new Set(copies.map(c => c.id));
      toast(`${copies.length} copied to ${niceDate(to)}`, () => { s.entries = s.entries.filter(e => !ids.has(e.id)); save(); render(); });
    },
    share: async () => {
      const text = summaryText();
      try {
        if (navigator.share) await navigator.share({ text });
        else { await navigator.clipboard.writeText(text); toast('Summary copied'); }
      } catch (e) { if (e.name !== 'AbortError') toast('Could not share the summary.'); }
    },
    csv: () => sendFile(fileName() + '.csv', csv(), 'text/csv'),
    print: () => window.print(),
    resetRates: () => { if (confirm('Reset all rates to the 2026 rate card?')) { state.rates = clone(Calc.DEFAULT_RATES); save(); render(); } },
    newSheet: () => {
      const name = (prompt('Name of the new timesheet (project or week):') || '').trim();
      if (!name) return;
      const s = newSheet(name.slice(0, 60)); state.sheets.push(s); state.current = s.id; tab = 'shifts'; save(); render();
    },
    open: b => { state.current = b.dataset.id; tab = 'shifts'; save(); render(); },
    rename: b => {
      const s = state.sheets.find(x => x.id === b.dataset.id), name = (prompt('New name:', s.name) || '').trim();
      if (name) { s.name = name.slice(0, 60); save(); render(); }
    },
    remove: b => {
      const s = state.sheets.find(x => x.id === b.dataset.id);
      if (!confirm(`Delete "${s.name}" and its ${s.entries.length} shifts?`)) return;
      state.sheets = state.sheets.filter(x => x !== s);
      if (!state.sheets.length) state.sheets.push(newSheet('My timesheet'));
      if (state.current === s.id) state.current = state.sheets[0].id;
      save(); render();
    },
    backup: () => sendFile(`crew-payroll-backup-${today()}.json`, JSON.stringify(state, null, 1), 'application/json'),
    restore: () => $('#restoreFile').click()
  };
  view.addEventListener('click', ev => { const b = ev.target.closest('[data-act]'); if (b) actions[b.dataset.act](b); });
  view.addEventListener('input', ev => { if (ev.target.id === 'expendables') { sheet().expendables = ev.target.value; save(); } });
  view.addEventListener('change', async ev => {
    const t = ev.target;
    if (t.dataset.rate) {
      const path = t.dataset.rate.split('.'), key = path.pop(), obj = path.reduce((o, k) => o[k], state.rates);
      const n = Number(t.value);
      if (t.value !== '' && Number.isFinite(n) && n >= 0) { obj[key] = n; save(); $('#grand').textContent = euro(Calc.summarize(sheet().entries, state.rates).reduce((a, p) => a + p.total, 0)); toast('Rate saved'); }
      else t.value = obj[key];
    }
    if (t.id === 'restoreFile' && t.files[0]) {
      try {
        const d = JSON.parse(await t.files[0].text());
        const sheets = d.sheets.map(cleanSheet);
        if (!sheets.length) throw new Error('empty');
        if (!confirm(`Replace everything on this phone with the backup (${sheets.length} timesheets)?`)) return;
        const current = sheets[Math.max(0, d.sheets.findIndex(s => s.id === d.current))].id;
        state = { sheets, current, rates: cleanRates(d.rates) };
        save(); render(); toast('Backup restored');
      } catch (e) { toast('That file is not a valid backup.'); }
      finally { t.value = ''; }
    }
  });
  document.querySelector('nav').addEventListener('click', ev => { const b = ev.target.closest('[data-tab]'); if (b) { tab = b.dataset.tab; render(); window.scrollTo(0, 0); } });
  $('#sheetBtn').addEventListener('click', () => { tab = 'files'; render(); });
  $('#fab').addEventListener('click', () => openEditor(blankEntry(), true));

  render();
  navigator.storage?.persist?.().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
