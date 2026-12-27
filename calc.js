/* Pay rules ported from the "Template" and "Rates_2026" sheet tabs.
   All durations are whole minutes. */
(function (root) {
  'use strict';

  const DEFAULT_RATES = {
    positions: {
      'Gaffer':   { full: 320, half: 225, prep: 320, ot1: 60, ot2: 90, ot3: 120 },
      'Best Boy': { full: 220, half: 155, prep: 220, ot1: 40, ot2: 60, ot3: 80 },
      'Spark':    { full: 180, half: 130, prep: 180, ot1: 35, ot2: 50, ot3: 65 }
    },
    load: 15, unload: 15, loadUnload: 30,
    catB: 25, catC: 40,
    carIn: 30, carOff: 50,
    red: 30, night: 30,
    mult6: 1.5, mult7: 2
  };

  function toMin(t) {
    const m = /^(\d{1,2}):(\d{2})/.exec(t || '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }

  /* Total Hours (column G) */
  function totalMinutes(e) {
    const s = toMin(e.start), f = toMin(e.end);
    if (s === null || f === null) return null;
    return f >= s ? f - s : f - s + 1440;
  }

  /* OT (column H): after 10h with Running Lunch, 5.5h for a half shift that fits, else 12h */
  function otMinutes(e) {
    const total = totalMinutes(e);
    if (total === null) return 0;
    const limit = e.rl ? 600 : (e.shift === 'half' && total <= 330 ? 330 : 720);
    return Math.max(0, total - limit);
  }

  /* Night Shift (column R): at least 3h between 22:00 and 06:00 */
  function isNight(e) {
    const s = toMin(e.start), f = toMin(e.end);
    if (s === null || f === null) return false;
    const end = f >= s ? f : f + 1440;
    const mins = Math.max(0, Math.min(end, 360) - s) +
                 Math.max(0, Math.min(end, 1800) - Math.max(s, 1320));
    return mins >= 180;
  }

  const nameKey = n => String(n || '').trim().toLowerCase();

  function dayNumber(date) {
    const [y, m, d] = date.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 86400000;
  }

  /* TA (column J): minutes of rest missing from 11h since the same person's previous shift */
  function turnarounds(entries) {
    const timed = entries
      .map((e, i) => ({ e, i }))
      .filter(x => x.e.date && x.e.shift !== 'off' && nameKey(x.e.name) && toMin(x.e.start) !== null)
      .map(x => {
        const start = dayNumber(x.e.date) * 1440 + toMin(x.e.start);
        const total = totalMinutes(x.e);
        return { ...x, start, end: total === null ? null : start + total };
      })
      .sort((a, b) => a.start - b.start || a.i - b.i);
    const lastEnd = new Map(), out = new Map();
    for (const x of timed) {
      const k = nameKey(x.e.name);
      if (lastEnd.has(k)) out.set(x.e.id, Math.max(0, 660 - (x.start - lastEnd.get(k))));
      if (x.end !== null) lastEnd.set(k, x.end);
    }
    return out;
  }

  /* First 2h at tier 1, next 2h at tier 2, the rest at tier 3 */
  function split(mins) {
    return [Math.min(mins, 120), Math.max(0, Math.min(mins - 120, 120)), Math.max(0, mins - 240)];
  }
  function tierPay(mins, r) {
    const [a, b, c] = split(mins);
    return (a * r.ot1 + b * r.ot2 + c * r.ot3) / 60;
  }

  /* One row of the sheet (the per-row part of column W) */
  function computeEntry(e, rates, taMin) {
    const r = rates.positions[e.position] || rates.positions.Spark;
    const total = totalMinutes(e);
    const ot = otMinutes(e);
    const ta = taMin || 0;
    const mp = Number(e.mp) || 0;
    const night = isNight(e);
    let base = 0;
    if (e.shift === 'full' || e.shift === 'half') {
      const half = e.shift === 'half' && !e.rl && (total === null || total <= 330);
      base = half ? r.half : r.full;
    }
    const lines = [];
    const add = (label, amount) => { if (amount) lines.push({ label, amount }); };
    add(base === r.half && e.shift === 'half' ? 'Half shift' : 'Full shift', base);
    add('Overtime', tierPay(ot, r));
    add('Loading / unloading', ({ load: rates.load, unload: rates.unload, both: rates.loadUnload })[e.load] || 0);
    add('Turnaround (TA)', tierPay(ta, r));
    add('Meal penalty (MP)', tierPay(mp, r));
    add('Driving', ({ B: rates.catB, C: rates.catC })[e.drive] || 0);
    add('Crewcar', ({ in: rates.carIn, off: rates.carOff })[e.car] || 0);
    add('Night shift', night ? rates.night : 0);
    const subtotal = lines.reduce((s, l) => s + l.amount, 0);
    const mult = e.day7 ? rates.mult7 : (e.day6 ? rates.mult6 : 1);
    const red = e.red ? rates.red : 0; /* added after the multiplier */
    return { total, ot, ta, mp, night, lines, subtotal, mult, red, pay: subtotal * mult + red };
  }

  const hm = m => Math.floor(m / 60) + 'h ' + (m % 60) + 'm';

  /* Columns U, V, W: one block per person, in order of first appearance */
  function summarize(entries, rates) {
    const ta = turnarounds(entries);
    const people = new Map();
    for (const e of entries) {
      const k = nameKey(e.name);
      if (!k) continue;
      if (!people.has(k)) people.set(k, { name: e.name.trim(), count: 0, ot: [0, 0, 0], ta: 0, drive: new Map(), load: false, unload: false, night: false, total: 0 });
      const p = people.get(k);
      const c = computeEntry(e, rates, ta.get(e.id));
      p.count++;
      split(c.ot).forEach((v, i) => { p.ot[i] += v; });
      p.ta += c.ta;
      if (e.drive) p.drive.set(e.drive, (p.drive.get(e.drive) || 0) + 1);
      if (e.load === 'load' || e.load === 'both') p.load = true;
      if (e.load === 'unload' || e.load === 'both') p.unload = true;
      if (c.night) p.night = true;
      p.total += c.pay;
    }
    for (const p of people.values()) {
      p.text = [
        p.count + (p.count === 1 ? ' shift' : ' shifts'),
        p.ot[0] ? 'OT (I): ' + hm(p.ot[0]) : '',
        p.ot[1] ? 'OT (II): ' + hm(p.ot[1]) : '',
        p.ot[2] ? 'OT (III): ' + hm(p.ot[2]) : '',
        p.ta ? 'TA: ' + hm(p.ta) : '',
        p.drive.size ? 'Driving: ' + [...p.drive].map(([c, n]) => 'Cat ' + c + ' (' + n + ')').join(', ') : '',
        p.load && p.unload ? 'Load & Unload' : p.load ? 'Load' : p.unload ? 'Unload' : '',
        p.night ? 'Night Shift' : ''
      ].filter(Boolean).join('\n');
    }
    return [...people.values()];
  }

  const api = { DEFAULT_RATES, totalMinutes, otMinutes, isNight, turnarounds, computeEntry, summarize, nameKey, hm };
  if (typeof module !== 'undefined') module.exports = api; else root.Calc = api;
})(this);
