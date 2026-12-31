// node --test test.cjs
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {execFileSync, spawnSync} = require('node:child_process');
const {check, readCsv, money, isoDate, gstinProblem, invoiceKey, RULES} = require('./rules.cjs');
const {pick, summary, data, prop, cell, settings} = require('./main.cjs');
const hits = (csv, o) => check(csv, o).findings.map(f => [f.line, f.rule]);
const example = n => fs.readFileSync(path.join(__dirname, 'examples', n), 'utf8');
const swap = (s, a, b) => { assert.equal(s.split(a).length, 2, `"${a}" must appear once`); return s.replace(a, b); };
function rng(a) { return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('the examples are clean and recognised', () => {
  for (const [n, kind] of [['journal.csv','journal'],['purchases.csv','invoice list'],['bank.csv','bank statement']]) { const r = check(example(n)); assert.equal(r.kind, kind); assert.deepEqual(r.findings, []); }
});
test('each mistake is reported on its own line by the right rule', () => {
  const j = example('journal.csv'), p = example('purchases.csv'), b = example('bank.csv');
  const cases = [
    [swap(j, 'Input GST,2160', 'Input GST,2610'), 6, 'unbalanced-entry'], [swap(j, 'Depreciation,3000,,', 'Depreciation,3000,3000,'), 7, 'both-sides'],
    [swap(p, '"39,884.00"', '"39,848.00"'), 3, 'invoice-total'], [swap(swap(p, '"9,468.00"', '"2,630.00"'), '"62,068.00"', '"55,230.00"'), 4, 'tax-amount'],
    [swap(p, 'SP/214', 'SP-0208'), 5, 'duplicate-invoice'], [swap(p, 'KB-0141', '1.23E+15'), 2, 'mangled-id'], [swap(p, '11/06/2026', '31/06/2026'), 4, 'bad-date'],
    [swap(p, '"14,500.00"', '#REF!'), 5, 'spreadsheet-error'], [swap(p, '"14,500.00"', '14500 only'), 5, 'not-a-number'], [swap(p, '"14,500.00"', '14,500.00'), 5, 'column-count'],
    [swap(b, '357840.00', '358740.00'), 4, 'running-balance']
  ];
  assert.deepEqual(hits(cases.at(-1)[0]), [[4,'running-balance']]);
  for (const [csv, line, rule] of cases) assert.ok(hits(csv).some(h => h[0] === line && h[1] === rule), `${rule} on line ${line}: ${JSON.stringify(hits(csv))}`);
  assert.match(check(cases[2][0]).findings[0].message, /divides by 9/);
  assert.deepEqual(new Set([...cases.map(c => c[2]), 'gstin', 'outside-period', 'empty-line-amount']), new Set(Object.keys(RULES)));
  assert.deepEqual(hits(p, {from:'2026-06-03', to:'2026-06-15'}), [[2,'outside-period'],[5,'outside-period']]);
  assert.deepEqual(hits('Voucher,Account,Debit,Credit\n1,Bank,,\n'), [[2,'empty-line-amount']]);
  assert.deepEqual(hits(cases[4][0], {ignore:['duplicate-invoice']}), []);
});
test('GSTIN check characters agree with published examples', () => {
  for (const g of ['06AAGCH6000C1Z9','27AAPFU0939F1ZV']) assert.equal(gstinProblem(g), null);
  assert.match(gstinProblem('27AAPFU0939F1ZW'), /check character/); assert.match(gstinProblem('27AAPFU0939F1Z'), /14 characters/);
  // Any single mistyped character must be caught.
  const g = '27AAPFU0939F1ZV'; for (let i = 0; i < 15; i++) for (const c of '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ') if (c !== g[i]) assert.ok(gstinProblem(g.slice(0, i) + c + g.slice(i + 1)), `${i}${c}`);
});
test('money, dates and invoice numbers in the forms people use', () => {
  for (const [s, v] of [['1,00,000.50',10000050],['₹ 1,234',123400],['(500.00)',-50000],['-₹20',-2000],['0',0],['',null],['-',null],['12.5',1250],['1,234.500',123450]]) assert.equal(money(s), v, s);
  for (const s of ['12a','1.234','1,2','--5','1e5','12,3456']) assert.ok(Number.isNaN(money(s)), s);
  assert.equal(isoDate('03/04/2026'), '2026-04-03'); assert.equal(isoDate('03/04/2026', true), '2026-03-04'); assert.equal(isoDate('5-Jun-26'), '2026-06-05'); assert.equal(isoDate('2026-02-29'), null); assert.equal(isoDate('2028-02-29'), '2028-02-29'); assert.equal(isoDate('soon'), null);
  assert.equal(invoiceKey('INV-0042'), invoiceKey('inv/42')); assert.notEqual(invoiceKey('INV-42'), invoiceKey('INV-420'));
});
test('quotes, line breaks inside cells, semicolons and Windows line endings', () => {
  assert.deepEqual(readCsv('\uFEFFa,b\r\n"x ""y""\nz",2\r\n\r\n3,4').rows, [{line:1,cells:['a','b']},{line:2,cells:['x "y"\nz','2']},{line:5,cells:['3','4']}]);
  assert.deepEqual(hits('Voucher;Account;Debit;Credit\r\n1;Bank;5,00;\r\n'.replace('5,00', '5')), [[2,'unbalanced-entry']]);
  assert.ok(hits('Voucher,Account,Debit,Credit\n1,"Bank,5,\n').some(h => h[1] === 'column-count'));
});
test('newest-first statements are read correctly and a real gap is still found', () => {
  const [h, ...r] = example('bank.csv').trim().split('\n'); const flip = [h, ...r.reverse()].join('\n');
  assert.deepEqual(hits(flip), []);
  const more = [h, '05-Jun-2026,x,,1.00,,95.00', '04-Jun-2026,x,,1.00,,97.00', '03-Jun-2026,x,,1.00,,98.00', '02-Jun-2026,x,,1.00,,99.00', '01-Jun-2026,x,,,,100.00'].join('\n');
  assert.deepEqual(hits(more), [[2,'running-balance']]);
});
test('files that are not accounting files are left alone', () => {
  for (const s of ['', 'name,city\nA,B\n', 'Account,Debit,Credit,Balance\nBank,5,,5\n', 'x']) assert.deepEqual(check(s).findings, []);
});
test('2,000 random journals: clean ones pass and one changed amount is always found', () => {
  const r = rng(7), n = k => Math.floor(r() * k);
  for (let t = 0; t < 2000; t++) {
    const lines = [['Voucher','Account','Debit','Credit']], entries = 2 + n(5);
    for (let e = 0; e < entries; e++) { let left = 0; const parts = 1 + n(3); for (let p = 0; p < parts; p++) { const x = 100 + n(9e6); left += x; lines.push([`JV${e}`, 'A' + p, (x / 100).toFixed(2), '']); } lines.push([`JV${e}`, 'Bank', '', (left / 100).toFixed(2)]); }
    const csv = () => lines.map(l => l.join(',')).join('\n'); assert.deepEqual(check(csv()).findings, []);
    const i = 1 + n(lines.length - 1), c = lines[i][2] ? 2 : 3; lines[i][c] = (Number(lines[i][c]) + 1 + n(500)).toFixed(2);
    const f = check(csv()).findings; assert.equal(f.length, 1); assert.equal(f[0].rule, 'unbalanced-entry'); assert.match(f[0].message, new RegExp(`Entry ${lines[i][0]} `));
  }
});
test('text from a file cannot form a workflow command or break the summary', () => {
  assert.equal(data('a%\n::error::x'), 'a%25%0A::error::x'); assert.equal(prop('a:b,c\n'), 'a%3Ab%2Cc%0A');
  assert.doesNotMatch(cell('|<img>[x](y)`@me\n'), /[|<>[\]`@\n]/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bci-')); fs.mkdirSync(path.join(dir, 'a')); fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, 'a', 'x.csv'), 'Invoice,Vendor,Taxable,Tax,Total\n1,"V\n::set-output name=x::y",z\n1,V,"::warning::hi\n::error::boo",1,1\n'); fs.writeFileSync(path.join(dir, 'node_modules', 'y.csv'), 'Invoice,Total\n');
  const env = {...process.env, GITHUB_ACTIONS:'true', INPUT_FILES:'**/*.csv', GITHUB_WORKSPACE:dir, GITHUB_STEP_SUMMARY:path.join(dir, 's.md'), GITHUB_OUTPUT:path.join(dir, 'o')};
  const p = spawnSync(process.execPath, [path.join(__dirname, 'main.cjs')], {env, encoding:'utf8'});
  assert.equal(p.status, 1); for (const l of p.stdout.trim().split('\n').slice(0, -1)) assert.match(l, /^::(error|warning) file=a\/x\.csv,line=\d+,title=/); assert.match(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8'), /^errors=[1-9]/);
  assert.equal(spawnSync(process.execPath, [path.join(__dirname, 'main.cjs')], {env:{...env, INPUT_FAIL:'false'}}).status, 0);
  assert.equal(spawnSync(process.execPath, [path.join(__dirname, 'main.cjs')], {env:{...env, INPUT_IGNORE:'nonsense'}}).status, 2);
});
test('file patterns, settings and a 100,000-row file', () => {
  assert.deepEqual(pick(__dirname, ['examples/*.csv', '!**/bank.csv']), ['examples/journal.csv', 'examples/purchases.csv']); assert.deepEqual(pick(__dirname, ['**/journal.csv']), ['examples/journal.csv']);
  assert.throws(() => settings(k => k === 'from' ? '1/4/26' : ''), /2026-04-01/);
  assert.match(execFileSync(process.execPath, ['main.cjs', 'examples'], {cwd:__dirname, encoding:'utf8'}), /3 files checked, 0 errors/);
  assert.match(summary([{file:'a.csv', kind:'journal', rows:2, findings:[]}]), /All clear/);
  let s = 'Date,Withdrawal,Deposit,Balance\n', b = 0; for (let i = 0; i < 1e5; i++) { b += 5; s += `2026-06-01,,5,${b}\n`; } const t = Date.now(); assert.equal(check(s).findings.length, 0); assert.ok(Date.now() - t < 5000);
});
