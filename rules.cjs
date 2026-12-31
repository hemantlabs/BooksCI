// Checks accounting CSV files. Pure functions, no dependencies. Money is held in whole paise or cents.
const HEADERS = {
  entry:['entry','entry no','voucher','voucher no','journal no','journal id','je no'], account:['account','ledger','account name','ledger name'],
  debit:['debit','dr','debit amount'], credit:['credit','cr','credit amount'],
  invoice:['invoice','invoice no','invoice number','bill no','bill number'], party:['vendor','supplier','customer','party','vendor name','party name','customer name'],
  taxable:['taxable','taxable value','taxable amount','net amount','subtotal'], rate:['rate','gst rate','gst %','tax rate','tax %','vat rate'], tax:['gst','tax','gst amount','tax amount','vat','total tax'],
  cgst:['cgst'], sgst:['sgst','utgst'], igst:['igst'], total:['total','invoice total','total amount','gross amount'], gstin:['gstin','gst no','gst number','vendor gstin','party gstin','supplier gstin'],
  withdrawal:['withdrawal','withdrawals','debit','withdrawal amt','paid out','money out'], deposit:['deposit','deposits','credit','deposit amt','paid in','money in'], balance:['balance','closing balance','running balance'],
  date:['date','posting date','invoice date','entry date','txn date','transaction date','value date'], ref:['reference','ref','ref no','reference no','utr','transaction id','cheque no']
};
const RULES = {
  'unbalanced-entry':'Debits and credits differ within one entry', 'both-sides':'One line has a debit and a credit', 'empty-line-amount':'A journal line has no amount',
  'invoice-total':'Taxable value plus tax is not the total', 'tax-amount':'The tax amount does not follow from the rate', 'duplicate-invoice':'The same party and invoice number appear twice', 'gstin':'A GSTIN has the wrong shape or check character',
  'running-balance':'The balance does not follow from the line before', 'not-a-number':'An amount cannot be read', 'spreadsheet-error':'A formula error was saved as text', 'mangled-id':'A spreadsheet turned a long number into scientific notation',
  'bad-date':'A date does not exist or cannot be read', 'outside-period':'A date is outside the period you set', 'column-count':'A row has more or fewer values than the header'
};

// RFC 4180 reader that remembers the line each row starts on.
function readCsv(text) {
  text = String(text).replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0], sep = [',', ';', '\t'].map(c => [first.split(c).length, c]).sort((a, b) => b[0] - a[0])[0][1];
  const rows = []; let row = [], cell = '', quoted = false, line = 1, start = 1;
  const end = () => { row.push(cell); if (row.length > 1 || row[0].trim()) rows.push({line:start, cells:row.map(c => c.trim())}); row = []; cell = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else { if (c === '\n') line++; cell += c; } }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { end(); line++; start = line; }
    else if (c !== '\r') cell += c;
  }
  end();
  return {rows, open:quoted};
}
// Returns paise, null for an empty cell, or NaN when it is not an amount.
function money(s) {
  s = (s ?? '').trim(); if (!s || s === '-') return null;
  let neg = false, t = s.replace(/^(₹|rs\.?|inr|\$|£|€)\s*/i, '');
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
  if (/^[-−]/.test(t)) { neg = !neg; t = t.slice(1); }
  t = t.replace(/^(₹|rs\.?|inr|\$|£|€)\s*/i, '').trim();
  if (!/^(\d+|\d{1,3}(,\d{2,3})+)(\.\d{1,2}0*)?$/.test(t)) return NaN;
  const [a, b = ''] = t.replace(/,/g, '').split('.'), v = Number(a) * 100 + Number((b + '00').slice(0, 2));
  return Number.isSafeInteger(v) ? (neg ? -v : v) || 0 : NaN;
}
const show = p => (p < 0 ? '-' : '') + (Math.abs(p) / 100).toLocaleString('en-IN', {minimumFractionDigits:2, maximumFractionDigits:2});
const M = {jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
// Day first for 31/12/2026, as in India and the UK. Returns 2026-12-31 or null.
function isoDate(s, monthFirst) {
  let m, y, mo, d;
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(s))) [, y, mo, d] = m.map(Number);
  else if ((m = /^(\d{1,2})[-/. ]([A-Za-z]{3})[A-Za-z]*[-/. ,]+(\d{4}|\d{2})$/.exec(s))) { d = +m[1]; mo = M[m[2].toLowerCase()]; y = +m[3]; }
  else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(s))) { d = +m[monthFirst ? 2 : 1]; mo = +m[monthFirst ? 1 : 2]; y = +m[3]; }
  else return null;
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, mo - 1, d));
  return mo && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
}
function gstinProblem(s) {
  const g = s.toUpperCase().replace(/\s/g, '');
  if (g.length !== 15) return `has ${g.length} characters instead of 15`;
  if (!/^\d{2}[0-9A-Z]{13}$/.test(g)) return 'does not start with a two-digit state code';
  const D = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; let t = 0;
  for (let i = 0; i < 14; i++) { const p = D.indexOf(g[i]) * (i % 2 ? 2 : 1); t += Math.floor(p / 36) + p % 36; }
  const want = D[(36 - t % 36) % 36];
  return want === g[14] ? null : 'fails its check character, so at least one character is mistyped';
}
const norm = s => s.toLowerCase().replace(/[^\p{L}\p{N}%]+/gu, ' ').trim();
const invoiceKey = s => s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(^|\D)0+(?=\d)/g, '$1');

// A null row breaks the chain. One mistyped balance is reported once, not again on the line after it.
function gaps(chain) {
  const out = []; let prev = null, expected = null;
  for (const r of chain) {
    if (!r) { prev = expected = null; continue; }
    if (prev != null) {
      const want = prev + r.move;
      if (want === r.balance || (expected != null && expected + r.move === r.balance)) expected = null;
      else { out.push({line:r.line, want, got:r.balance}); expected = want; }
    }
    prev = r.balance;
  }
  return out;
}

function check(text, options = {}) {
  const {rows, open} = readCsv(text), out = [], off = new Set(options.ignore || []);
  const add = (rule, line, message, level = 'error') => { if (!off.has(rule)) out.push({rule, line, message, level}); };
  if (!rows.length) return {kind:'empty', findings:[], rows:0};
  const head = rows[0].cells.map(norm), col = {}, find = k => head.findIndex(h => HEADERS[k].includes(h));
  for (const k of Object.keys(HEADERS)) col[k] = find(k);
  const has = (...k) => k.every(x => col[x] >= 0);
  const kind = has('balance') && has('withdrawal', 'deposit') && !has('account') ? 'bank statement' : has('debit', 'credit') && (has('entry') || (has('account') && !has('balance'))) ? 'journal' : has('invoice', 'total') ? 'invoice list' : 'other';
  if (kind === 'other') return {kind, findings:[], rows:rows.length - 1};
  const amounts = {'bank statement':['withdrawal','deposit','balance'], journal:['debit','credit'], 'invoice list':['taxable','tax','cgst','sgst','igst','total']}[kind].filter(k => has(k));
  const ids = ['invoice','ref','entry'].filter(k => has(k)), body = rows.slice(1), entries = new Map(), seen = new Map(), chain = [];
  for (const r of body) {
    const c = r.cells, at = k => col[k] >= 0 ? c[col[k]] ?? '' : '', a = {}; let readable = true;
    if (c.length !== head.length) { add('column-count', r.line, `This row has ${c.length} values and the header has ${head.length}. An amount written as 1,000 needs quotes around it.`); chain.push(null); continue; }
    const broken = c.find(x => /^#(REF|N\/A|VALUE|DIV\/0|NAME|NUM|NULL)[!?]?$/i.test(x));
    if (broken) add('spreadsheet-error', r.line, `${broken} is a spreadsheet error, not a value.`);
    for (const k of amounts) { a[k] = money(at(k)); if (Number.isNaN(a[k])) { readable = false; if (!/^#/.test(at(k))) add('not-a-number', r.line, `"${at(k).slice(0, 40)}" in ${rows[0].cells[col[k]]} is not an amount.`); } }
    for (const k of ids) if (/^\d(\.\d+)?E\+?\d{2,}$/i.test(at(k))) add('mangled-id', r.line, `${at(k)} was a long number before a spreadsheet shortened it. The original digits are lost, so export it again as text.`);
    if (has('date')) {
      const d = isoDate(at('date'), options.monthFirst);
      if (!d) { if (at('date') || kind !== 'journal') add('bad-date', r.line, at('date') ? `"${at('date').slice(0, 40)}" is not a date this check can read.` : 'The date is missing.'); }
      else if ((options.from && d < options.from) || (options.to && d > options.to)) add('outside-period', r.line, `${d} is outside ${options.from || 'the start'} to ${options.to || 'the end'}.`);
    }
    if (kind === 'journal') {
      const id = col.entry >= 0 ? at('entry') || '(blank)' : '(whole file)';
      if (!entries.has(id)) entries.set(id, {dr:0, cr:0, line:r.line, last:r.line, ok:true, n:0}); const e = entries.get(id);
      e.last = r.line; e.n++; if (!readable) { e.ok = false; continue; }
      if (a.debit && a.credit) add('both-sides', r.line, 'This line has both a debit and a credit. Use one line for each.');
      if (!a.debit && !a.credit) add('empty-line-amount', r.line, 'This line has no debit and no credit.', 'warning');
      e.dr += a.debit || 0; e.cr += a.credit || 0;
    }
    if (kind === 'invoice list') {
      const parts = ['cgst','sgst','igst'].filter(k => has(k)), tax = has('tax') ? a.tax : parts.length ? parts.reduce((t, k) => t + (a[k] || 0), 0) : null;
      if (readable && a.taxable != null && a.total != null && (tax != null)) {
        const gap = a.total - a.taxable - tax;
        if (Math.abs(gap) > (options.roundOff ?? 100)) add('invoice-total', r.line, `Taxable ${show(a.taxable)} plus tax ${show(tax)} is ${show(a.taxable + tax)}, but the total says ${show(a.total)}.${gap % 900 === 0 ? ' The gap divides by 9, which often means two digits are swapped.' : ''}`);
        const rt = has('rate') ? /^(\d+(?:\.\d+)?)\s*%?$/.exec(at('rate')) : null;
        if (rt) { const want = Math.round(a.taxable * Number(rt[1]) / 100); if (Math.abs(want - tax) > (options.roundOff ?? 100)) add('tax-amount', r.line, `${rt[1]}% of ${show(a.taxable)} is ${show(want)}, but the tax says ${show(tax)}.`); }
      }
      if (at('invoice')) {
        const key = norm(at('party')) + '|' + invoiceKey(at('invoice')), before = seen.get(key);
        if (before) add('duplicate-invoice', r.line, `${at('invoice').slice(0, 40)}${at('party') ? ' from ' + at('party').slice(0, 40) : ''} is already on line ${before.line}${before.no !== at('invoice') ? `, written as ${before.no.slice(0, 40)}` : ''}.`); else seen.set(key, {line:r.line, no:at('invoice')});
      }
      if (at('gstin')) { const p = gstinProblem(at('gstin')); if (p) add('gstin', r.line, `GSTIN ${at('gstin').slice(0, 20)} ${p}.`); }
    }
    if (kind === 'bank statement') {
      chain.push(readable && a.balance != null ? {line:r.line, move:(a.deposit || 0) - (a.withdrawal || 0), balance:a.balance} : null);
    }
  }
  // Newest-first statements are normal, so read the rows both ways and keep the direction that fits better.
  const down = gaps(chain), up = down.length ? gaps([...chain].reverse()) : down;
  for (const g of up.length < down.length ? up : down) add('running-balance', g.line, `The balance should be ${show(g.want)} but the file says ${show(g.got)}, a gap of ${show(g.got - g.want)}. A line may be missing or changed.`);
  for (const [id, e] of entries) if (e.ok && e.dr !== e.cr) add('unbalanced-entry', e.last, `${id === '(whole file)' ? 'The file' : `Entry ${id.slice(0, 40)}`} does not balance. Debits are ${show(e.dr)} and credits are ${show(e.cr)}, a gap of ${show(Math.abs(e.dr - e.cr))}.`);
  if (open) add('column-count', rows.at(-1).line, 'A quotation mark opened here is never closed.');
  return {kind, findings:out.sort((a, b) => a.line - b.line), rows:body.length};
}
module.exports = {check, readCsv, money, isoDate, gstinProblem, invoiceKey, RULES};
