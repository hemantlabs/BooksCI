// Checks accounting CSV files. Pure functions, no dependencies. Money is held in whole paise or cents.
const HEADERS = {
  entry:['entry','entry no','voucher','voucher no','journal no','journal id','je no'], account:['account','ledger','account name','ledger name'],
  debit:['debit','dr','debit amount','debit amt'], credit:['credit','cr','credit amount','credit amt'],
  invoice:['invoice','invoice no','invoice number','bill no','bill number'], party:['vendor','supplier','customer','party','vendor name','party name','customer name'],
  taxable:['taxable','taxable value','taxable amount','taxable amt','net amount','subtotal'], rate:['rate','gst rate','gst %','tax rate','tax %','vat rate'], tax:['gst','tax','gst amount','tax amount','vat','total tax'],
  cgst:['cgst'], sgst:['sgst','utgst'], igst:['igst'], total:['total','invoice total','total amount','gross amount','invoice value','invoice amount','grand total'], gstin:['gstin','gst no','gst number','vendor gstin','party gstin','supplier gstin'],
  cess:['cess','gst cess','cess amount','compensation cess'], charges:['freight','freight charges','shipping','shipping charges','other charges'], tcs:['tcs','tcs amount'], rounding:['round off','roundoff','rounding','rounding off'], discount:['discount','discount amount'],
  withdrawal:['withdrawal','withdrawals','withdrawal amt','withdrawal amount','paid out','money out','debit','dr','debit amount','debit amt'], deposit:['deposit','deposits','deposit amt','deposit amount','paid in','money in','credit','cr','credit amount','credit amt'], balance:['balance','bal','closing balance','running balance','balance amount'],
  date:['date','posting date','invoice date','bill date','entry date','txn date','tran date','transaction date','value date'], ref:['reference','ref','ref no','reference no','utr','transaction id','cheque no','cheque number','chq ref no','ref no cheque no'],
  amount:['amount','amt','transaction amount','transaction amt','txn amount','txn amt','tran amount']
};
// One amount column needs a second column for its direction. "Type" often holds something else, so its values decide.
const DIRECTION = ['dr cr','cr dr','drcr','crdr','debit credit','credit debit','d c','c d','dr cr indicator','debit credit indicator','debit or credit','type','transaction type','txn type','tran type','balance type'];
const RULES = {
  'unbalanced-entry':'Debits and credits differ within one entry', 'both-sides':'One line has a debit and a credit', 'empty-line-amount':'A journal line has no amount',
  'invoice-total':'Taxable value plus tax is not the total', 'tax-amount':'The tax amount does not follow from the rate', 'duplicate-invoice':'The same party and invoice number appear twice', 'gstin':'A GSTIN has the wrong shape or check character',
  'running-balance':'The balance does not follow from the line before', 'not-a-number':'An amount cannot be read', 'spreadsheet-error':'A formula error was saved as text', 'mangled-id':'A spreadsheet turned a long number into scientific notation',
  'total-row':'A total row does not match the lines above it',
  'no-direction':'The Dr/Cr column does not say which side an amount is on',
  'bad-date':'A date does not exist or cannot be read', 'outside-period':'A date is outside the period you set', 'column-count':'A row has more or fewer values than the header'
};

// RFC 4180 reader that remembers the line each row starts on.
function readCsv(text, sep) {
  text = String(text).replace(/^\uFEFF/, '');
  if (!sep) { const first = text.split(/\r?\n/, 1)[0]; sep = [',', ';', '\t'].map(c => [first.split(c).length, c]).sort((a, b) => b[0] - a[0])[0][1]; }
  const rows = [], afterBlank = new Set(); let blank = false; let row = [], cell = '', quoted = false, line = 1, start = 1;
  const end = () => { row.push(cell); if (row.some(c => c.trim())) { if (blank) afterBlank.add(start); blank = false; rows.push({line:start, cells:row.map(c => c.trim())}); } else blank = true; row = []; cell = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else { if (c === '\n') line++; cell += c; } }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { end(); line++; start = line; }
    else if (c !== '\r') cell += c;
  }
  end();
  return {rows, open:quoted, afterBlank};
}
// No real amount or date is longer than this. The limit keeps a hostile file from slowing the patterns down.
const LONG = 60;
// Returns paise, null for an empty cell, or NaN when it is not an amount. SAP writes the minus sign last.
function money(s) {
  s = (s ?? '').trim(); if (!s || /^[-–—]{1,2}$/.test(s)) return null; if (s.length > LONG) return NaN;
  let neg = false; if (/^[^-−(]*\d\s*[-−]$/.test(s)) { neg = true; s = s.slice(0, -1).trim(); }
  let t = s.replace(/^(₹|rs\.?|inr|\$|£|€)\s*/i, '');
  if (/^\(.*\)$/.test(t)) { neg = !neg; t = t.slice(1, -1); }
  if (/^[-−]/.test(t)) { neg = !neg; t = t.slice(1); }
  t = t.replace(/^(₹|rs\.?|inr|\$|£|€)\s*/i, '').trim();
  if (!/^(\d+|\d{1,3}(,\d{2,3})+)(\.\d{1,2}0*)?$/.test(t)) return NaN;
  const [a, b = ''] = t.replace(/,/g, '').split('.'), v = Number(a) * 100 + Number((b + '00').slice(0, 2));
  return Number.isSafeInteger(v) ? (neg ? -v : v) || 0 : NaN;
}
// "500.00 Cr" in a balance is money held and "500.00 Dr" is money owed. In other columns the suffix must agree with the column.
function marked(s, key) {
  s = (s ?? '').trim(); const m = s.length <= LONG && /^(.*\d.*?)\s*(dr|cr)\.?$/i.exec(s); if (!m) return money(s);
  const v = money(m[1]), dr = /d/i.test(m[2]);
  return key === 'balance' || key === 'amount' ? (dr && v ? -v : v) : (dr ? ['debit','withdrawal'] : ['credit','deposit']).includes(key) ? v : NaN;
}
const side = s => /^(dr?|db|debit)\.?$/i.test(s ?? '') ? 'dr' : /^(cr?|credit)\.?$/i.test(s ?? '') ? 'cr' : null;
const show = p => (p < 0 ? '-' : '') + (Math.abs(p) / 100).toLocaleString('en-IN', {minimumFractionDigits:2, maximumFractionDigits:2});
const M = {jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
// Day first for 31/12/2026, as in India and the UK. Returns 2026-12-31 or null.
function isoDate(s, monthFirst) {
  if (s.length > LONG) return null;
  let m, y, mo, d; s = s.replace(/[T ,]{1,3}\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?\s*([ap]m)?(Z|[+-]\d{2}:?\d{2})?$/i, '');
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(s))) [, y, mo, d] = m.map(Number);
  else if ((m = /^(\d{1,2})[-/. ]([A-Za-z]{3})[A-Za-z]*[-/. ,]+(\d{4}|\d{2})$/.exec(s))) { d = +m[1]; mo = M[m[2].toLowerCase()]; y = +m[3]; }
  else if ((m = /^([A-Za-z]{3})[A-Za-z]*\.? (\d{1,2}),? (\d{4})$/.exec(s))) { mo = M[m[1].toLowerCase()]; d = +m[2]; y = +m[3]; }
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
const norm = s => s.toLowerCase().replace(/[^\p{L}\p{N}%]+/gu, ' ').trim(), heading = s => norm(s).replace(/ (inr|rs|rupees)$/, '');
// SP/208, SP-0208 and sp208 are one invoice. INV-1/23 and INV-12/3 are two, so the breaks between numbers are kept.
const invoiceKey = s => (s.toUpperCase().match(/\p{L}+|\p{N}+/gu) || []).map(x => x.replace(/^0+(?=\d)/, '')).join(' ');
const TOTAL = /^(grand |sub ?-?|net )?totals?\s*:?$/i;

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

// Best of both reading directions, because newest-first statements are normal.
const best = c => { const down = gaps(c), up = down.length ? gaps([...c].reverse()) : down; return up.length < down.length ? up : down; };

function layout(cells, below = []) {
  const head = cells.map(heading), col = {}; for (const k of Object.keys(HEADERS)) col[k] = head.findIndex(h => HEADERS[k].includes(h));
  const has = (...k) => k.every(x => col[x] >= 0);
  const kind = has('balance') && has('withdrawal', 'deposit') && !has('account') ? 'bank statement' : has('debit', 'credit') && (has('entry') || (has('account') && !has('balance'))) ? 'journal' : has('invoice', 'total') ? 'invoice list' : 'other';
  const body = below.filter(r => r.cells.length === cells.length), sides = head.map((h, i) => i).filter(i => {
    if (!DIRECTION.includes(head[i])) return false;
    const said = body.map(r => r.cells[i]).filter(Boolean); return said.filter(side).length * 2 > said.length;
  });
  if (kind !== 'other') return {kind, col, has, balanceSide:kind === 'bank statement' ? sides.find(i => i > col.balance) ?? -1 : -1, direction:-1};
  if (!has('amount') || has('invoice')) return {kind, col, has};
  const direction = sides[0] ?? -1, balanceSide = has('balance') ? sides.find(i => i > col.balance && i !== direction) ?? -1 : -1;
  const strict = direction >= 0 && !/type$/.test(head[direction]), value = r => marked(r.cells[col.amount], 'amount');
  // Some files have a minus sign on one side as well as the words. Then the sign is enough: 1 when debits are negative, -1 when credits are.
  const minus = s => { const on = body.filter(r => side(r.cells[direction]) === s && value(r)); return on.filter(r => value(r) < 0).length * 2 > on.length; };
  const signed = direction < 0 ? 1 : minus('dr') - minus('cr');
  const form = {kind, col, has, direction, balanceSide, strict, signed, single:true};
  if (direction >= 0) return {...form, kind:has('balance') && !has('account') ? 'bank statement' : has('account') && !has('balance') && (has('entry') || (strict && !has('date'))) ? 'journal' : 'other'};
  // An amount and a balance can also be a list of unpaid bills, so a signed column must mostly add up before it counts as a statement.
  if (has('date', 'balance') && !has('account') && !has('party') && body.some(r => value(r) < 0)) {
    const chain = body.map(r => ({move:value(r) || 0, balance:marked(r.cells[col.balance], 'balance')})).filter(r => Number.isFinite(r.balance ?? NaN));
    if (chain.length > 2 && best(chain).length * 2 < chain.length) return {...form, kind:'bank statement'};
  }
  return {...form, kind:'other'};
}
// Bank exports often start with the account holder and address, so the header may be some lines down.
function locate(text) {
  const start = String(text).slice(0, 50000);
  for (const sep of [undefined, ',', ';', '\t']) { const sample = readCsv(start, sep).rows; for (let at = 0; at < Math.min(30, sample.length); at++) { const form = layout(sample[at].cells, sample.slice(at + 1)); if (form.kind !== 'other') return {...readCsv(text, sep), at, form}; } }
  return {...readCsv(text), at:0, form:{kind:'other'}};
}
// Drops what a bank prints under the last transaction: notes and a summary with its own columns.
function withoutFooter(body, {kind, col, has}, amounts, width, afterBlank, monthFirst) {
  if (!has('date')) return body;
  const dated = r => isoDate(r.cells[col.date] ?? '', monthFirst) != null, amount = r => r.cells.length === width && amounts.some(k => Number.isFinite(marked(r.cells[col[k]], k) ?? NaN));
  const bank = kind === 'bank statement'; let end = body.length;
  for (let i = body.length - 1; i >= 0 && !dated(body[i]) && (bank || !amount(body[i])); i--) if (afterBlank.has(body[i].line) && !amount(body[i])) end = i;
  if (bank) while (end && !dated(body[end - 1]) && body[end - 1].cells.filter(Boolean).length === 1 && /\p{L}|\*/u.test(body[end - 1].cells.join('')) && !amount(body[end - 1])) end--;
  return body.slice(0, end);
}

function check(text, options = {}) {
  const {rows, open, afterBlank, at:top, form} = locate(text), out = [], off = new Set(options.ignore || []);
  const add = (rule, line, message, level = 'error') => { if (!off.has(rule)) out.push({rule, line, message, level}); };
  if (!rows.length) return {kind:'empty', findings:[], rows:0};
  const head = rows[top].cells, {kind, col, has, single, direction, balanceSide, strict, signed} = form;
  if (kind === 'other') return {kind, findings:[], rows:rows.length - 1};
  const amounts = single ? ['amount','balance'].filter(k => has(k)) : {'bank statement':['withdrawal','deposit','balance'], journal:['debit','credit'], 'invoice list':['taxable','tax','cgst','sgst','igst','total']}[kind].filter(k => has(k));
  const ids = ['invoice','ref','entry'].filter(k => has(k)), body = withoutFooter(rows.slice(top + 1), form, amounts, head.length, afterBlank, options.monthFirst), entries = new Map(), seen = new Map(), chain = [];
  const extras = kind === 'invoice list' ? ['cess','charges','tcs','rounding','discount'].filter(k => has(k)) : [], tolerance = kind === 'invoice list' ? options.roundOff ?? 100 : 0;
  const numberless = head.map((_, i) => i).filter(i => !amounts.concat(extras, 'rate').some(k => col[k] === i) && i !== direction && i !== balanceSide), sums = Object.fromEntries(amounts.filter(k => k !== 'balance' && k !== 'amount').map(k => [k, {all:0, part:0, known:true}])), totals = [];
  const rates = has('rate') ? body.map(r => r.cells[col.rate] ?? '').filter(x => /^\d/.test(x)) : [], fraction = rates.length > 0 && rates.every(x => !x.includes('%') && Number(x) <= 1);
  const checks = []; let last = null, lastDate = '';
  for (const r of body) {
    const c = r.cells, at = k => col[k] >= 0 ? c[col[k]] ?? '' : '', a = {}; let readable = true;
    if (c.length !== head.length) { add('column-count', r.line, `This row has ${c.length} values and the header has ${head.length}. An amount written as 1,000 needs quotes around it.`); chain.push(null); for (const k in sums) sums[k].known = false; continue; }
    const broken = c.find(x => /^#(REF|N\/A|VALUE|DIV\/0|NAME|NUM|NULL)[!?]?$/i.test(x));
    if (broken) add('spreadsheet-error', r.line, `${broken} is a spreadsheet error, not a value.`);
    const labels = numberless.map(i => c[i]).filter(Boolean);
    if (labels.length && labels.every(x => TOTAL.test(x))) {
      for (const k in sums) { const v = marked(at(k), k), t = sums[k]; if (v != null && !Number.isNaN(v) && t.known) totals.push({k, v, line:r.line, all:t.all, part:t.part}); t.part = 0; }
      continue;
    }
    for (const k of amounts) { a[k] = marked(at(k), k); if (Number.isNaN(a[k])) { readable = false; if (!/^#/.test(at(k))) add('not-a-number', r.line, `"${at(k).slice(0, 40)}" in ${head[col[k]]} is not an amount.`); } if (sums[k]) { if (readable) { sums[k].all += a[k] || 0; sums[k].part += a[k] || 0; } else sums[k].known = false; } }
    let move = single ? a.amount * (signed || 1) : null, lost = false;
    if (single && !signed && a.amount) {
      const s = side(c[direction]); if (s) move = s === 'dr' ? -a.amount : a.amount; else lost = true;
      if (lost && strict) add('no-direction', r.line, c[direction] ? `"${c[direction].slice(0, 40)}" in ${head[direction]} is not debit or credit.` : `${head[direction]} is empty, so this amount has no side.`);
    }
    if (single && kind === 'journal' && readable) { a.debit = move < 0 ? -move : 0; a.credit = move > 0 ? move : 0; }
    for (const k of ids) if (/^\d(\.\d+)?E\+?\d{2,}$/i.test(at(k))) add('mangled-id', r.line, `${at(k)} was a long number before a spreadsheet shortened it. The original digits are lost, so export it again as text.`);
    if (has('date')) {
      const d = isoDate(at('date'), options.monthFirst);
      if (!d) { if (at('date') || kind !== 'journal') add('bad-date', r.line, at('date') ? `"${at('date').slice(0, 40)}" is not a date this check can read.` : 'The date is missing.'); }
      else if ((options.from && d < options.from) || (options.to && d > options.to)) add('outside-period', r.line, `${d} is outside ${options.from || 'the start'} to ${options.to || 'the end'}.`);
    }
    if (kind === 'journal') {
      // Many exports print the voucher number and date on the first line of an entry only.
      const sameDay = !at('date') || at('date') === lastDate, id = col.entry >= 0 ? at('entry') || (sameDay && last) || '(blank)' : '(whole file)'; last = id; lastDate = at('date') || lastDate;
      if (!entries.has(id)) entries.set(id, {dr:0, cr:0, line:r.line, last:r.line, ok:true, n:0}); const e = entries.get(id);
      e.last = r.line; e.n++; if (!readable || lost) { e.ok = false; continue; }
      if (a.debit && a.credit) add('both-sides', r.line, 'This line has both a debit and a credit. Use one line for each.');
      if (!a.debit && !a.credit) add('empty-line-amount', r.line, 'This line has no debit and no credit.', 'warning');
      e.dr += a.debit || 0; e.cr += a.credit || 0;
    }
    if (kind === 'invoice list') {
      const parts = ['cgst','sgst','igst'].filter(k => has(k)), tax = has('tax') ? a.tax : parts.length ? parts.reduce((t, k) => t + (a[k] || 0), 0) : null;
      const number = at('invoice'), key = invoiceKey(number) && norm(at('party')) + '|' + invoiceKey(number), rate = has('rate') ? at('rate') : '';
      const before = key && seen.get(key), group = before || {line:r.line, no:number, rates:new Set(), rows:[]}; if (key && !before) seen.set(key, group);
      // One invoice with two tax rates is often exported as two rows.
      if (before && !(before.no === number && rate && !before.rates.has(rate))) add('duplicate-invoice', r.line, `${number.slice(0, 40)}${at('party') ? ' from ' + at('party').slice(0, 40) : ''} is already on line ${before.line}${before.no !== number ? `, written as ${before.no.slice(0, 40)}` : ''}.`);
      group.rates.add(rate);
      if (readable && a.taxable != null && a.total != null && tax != null) {
        const more = extras.map(k => ({k, v:money(at(k))})).filter(x => x.v !== null && x.v !== 0);
        // Freight or a discount may already be inside the taxable value, so either reading is accepted.
        const sumsTo = more.reduce((t, x) => t.concat(t.map(y => y + (x.k === 'discount' ? -Math.abs(x.v) : x.v))), [a.taxable + tax]);
        const row = {line:r.line, taxable:a.taxable, tax, total:a.total, sumsTo, more, ok:sumsTo.some(x => Number.isNaN(x) || Math.abs(a.total - x) <= tolerance)};
        group.rows.push(row); checks.push({row, group});
        const rt = /^(\d+(?:\.\d+)?)\s*%?$/.exec(rate);
        if (rt) {
          const as = p => Math.round(a.taxable * p / 100), percent = fraction ? Math.round(Number(rt[1]) * 1e6) / 1e4 : Number(rt[1]), want = as(percent);
          if (Math.abs(want - tax) > tolerance && !(fraction && Math.abs(as(Number(rt[1])) - tax) <= tolerance)) add('tax-amount', r.line, `${percent}% of ${show(a.taxable)} is ${show(want)}, but the tax says ${show(tax)}.`);
        }
      }
      if (at('gstin')) { const p = gstinProblem(at('gstin')); if (p) add('gstin', r.line, `GSTIN ${at('gstin').slice(0, 20)} ${p}.`); }
    }
    if (kind === 'bank statement') {
      const held = balanceSide >= 0 && a.balance ? side(c[balanceSide]) : null;
      chain.push(readable && !lost && a.balance != null ? {line:r.line, move:single ? move || 0 : (a.deposit || 0) - (a.withdrawal || 0), balance:a.balance, held:held === 'dr' ? -Math.abs(a.balance) : a.balance} : null);
    }
  }
  // A Dr/Cr column after the balance usually belongs to it. Keep that reading only when the file adds up at least as well.
  let broken = best(chain), lines = chain;
  if (balanceSide >= 0) { const marks = chain.map(r => r && {...r, balance:r.held}), b = best(marks); if (b.length <= broken.length) { broken = b; lines = marks; } }
  // In your own ledger of a bank account a debit adds to the balance. On the bank's statement it takes away.
  if (broken.length > 2 && (single ? direction >= 0 : has('debit', 'credit'))) { const own = best(lines.map(r => r && {...r, move:-r.move})); if (own.length <= broken.length - 2) broken = own; }
  for (const g of broken) add('running-balance', g.line, `The balance should be ${show(g.want)} but the file says ${show(g.got)}, a gap of ${show(g.got - g.want)}. A line may be missing or changed.`);
  let repeated = false;
  for (const {row, group} of checks) {
    if (row.ok) continue;
    // Rows of one invoice may each repeat the value of the whole invoice.
    const all = group.rows; if (all.length > 1 && all.every(x => x.total === row.total) && Math.abs(all.reduce((t, x) => t + x.sumsTo.at(-1), 0) - row.total) <= tolerance) { repeated = true; continue; }
    const gap = row.total - row.taxable - row.tax, names = row.more.map(x => `${head[col[x.k]]} ${show(x.v)}`).join(' and ');
    add('invoice-total', row.line, `Taxable ${show(row.taxable)} plus tax ${show(row.tax)} is ${show(row.taxable + row.tax)}, but the total says ${show(row.total)}.${names ? ` ${names} ${row.more.length > 1 ? 'do' : 'does'} not explain the gap.` : gap % 900 === 0 ? ' The gap divides by 9, which often means two digits are swapped.' : ''}`);
  }
  for (const t of totals) if (!(repeated && t.k === 'total') && Math.min(Math.abs(t.v - t.all), Math.abs(t.v - t.part)) > tolerance) add('total-row', t.line, `The total of ${head[col[t.k]]} says ${show(t.v)}, but the lines above add up to ${show(t.all)}.`);
  for (const [id, e] of entries) if (e.ok && e.dr !== e.cr) add('unbalanced-entry', e.last, `${id === '(whole file)' ? 'The file' : `Entry ${id.slice(0, 40)}`} does not balance. Debits are ${show(e.dr)} and credits are ${show(e.cr)}, a gap of ${show(Math.abs(e.dr - e.cr))}.`);
  if (open) add('column-count', rows.at(-1).line, 'A quotation mark opened here is never closed.');
  return {kind, findings:out.sort((a, b) => a.line - b.line), rows:body.length};
}
module.exports = {check, readCsv, money, isoDate, gstinProblem, invoiceKey, RULES};
