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
  assert.deepEqual(new Set([...cases.map(c => c[2]), 'gstin', 'outside-period', 'empty-line-amount', 'total-row', 'no-direction']), new Set(Object.keys(RULES)));
  assert.deepEqual(hits(p, {from:'2026-06-03', to:'2026-06-15'}), [[2,'outside-period'],[5,'outside-period']]);
  assert.deepEqual(hits('Voucher,Account,Debit,Credit\n1,Bank,,\n'), [[2,'empty-line-amount']]);
  assert.deepEqual(hits(cases[4][0], {ignore:['duplicate-invoice']}), []);
});
// Shapes that banks and accounting software really export. Each one is clean, and one changed figure in it must still be found.
const FORMATS = {
  'bank lines above the header and a summary below':['bank statement', 'Example Bank\nAccount holder,Juniper Tea\n\nDate,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance\n01/06/26,Rent,1,01/06/26,100.00,,900.00\n02/06/26,Sale,2,02/06/26,,50.00,950.00\n\nSTATEMENT SUMMARY\nOpening Balance,Debits,Credits,Closing Bal\n1000,100,50,950\n', '50.00,950.00', '50.00,960.00', 6, 'running-balance'],
  'a tab file with commas in the amounts':['bank statement', 'Statement of account, June, 2026, INR\nDate\tDebit\tCredit\tBalance\n01/06/2026\t\t1,00,000.00\t1,00,000.00\n02/06/2026\t25,000.00\t\t75,000.00\n*** End of statement ***\n', '75,000.00', '76,000.00', 4, 'running-balance'],
  'the currency in the column name':['bank statement', 'Transaction Date,Remarks,Withdrawal Amount (INR ),Deposit Amount (INR ),Balance (INR )\n01/06/2026,a,100.00,,900.00\n02/06/2026,b,10.00,,890.00\n', '890.00', '980.00', 3, 'running-balance'],
  'Cr and Dr after the balance':['bank statement', 'Date,Debit,Credit,Balance\n01/06/2026,100.00,,900.00 Cr\n02/06/2026,1000.00,,100.00 Dr\n03/06/2026,,40.00,60.00Dr\n', '100.00 Dr', '100.00 Cr', 3, 'running-balance'],
  'your own ledger of a bank account':['bank statement', 'Date,Debit,Credit,Balance\n01/06/2026,,,500\n02/06/2026,100,,600\n03/06/2026,,50,550\n04/06/2026,25,,575\n05/06/2026,5,,580\n', ',550', ',505', 4, 'running-balance'],
  'a minus sign after the amount':['journal', 'Posting Date,Journal No,Account,Debit,Credit\n01/06/2026,1,A,100.00-,\n01/06/2026,1,B,,100.00-\n', 'B,,100.00-', 'B,,100.00', 3, 'unbalanced-entry'],
  'empty rows left by a spreadsheet':['bank statement', 'Date,Debit,Credit,Balance\n01/06/2026,--,5,5\n,,,\n02/06/2026,,5,10\n,,,\n,,,\n', '5,10', '5,11', 4, 'running-balance'],
  'a total row under an invoice list':['invoice list', 'Invoice No,Date,Vendor,Taxable,GST,Total\nA1,01/06/2026,X,100,18,118\nA2,01/06/2026,X,200,36,236\nGrand Total,,,300,54,354\n', '300,54', '390,54', 4, 'total-row'],
  'subtotals and a total in a journal':['journal', 'Voucher,Account,Debit,Credit\n1,A,5,\n1,B,,5\nTotal,,5,5\n2,A,7,\n2,B,,7\nSub-total,,7,7\nTotal,,12,12\n', ',12,12', ',12,21', 8, 'total-row'],
  'the voucher number on its first line only':['journal', 'Date,Voucher No,Account,Debit,Credit\n01/06/2026,1,A,5,\n,,B,,5\n02/06/2026,2,A,7,\n,,B,,7\n', 'B,,7', 'B,,9', 5, 'unbalanced-entry'],
  'cess and freight in their own columns':['invoice list', 'Invoice No,Vendor,Taxable,CGST,SGST,Cess,Freight,Discount,Total\nA1,X,1000,140,140,120,50,,1450\nA2,X,1000,140,140,120,50,100,1400\n', '50,,1450', '50,,1540', 2, 'invoice-total'],
  'a percentage saved as a fraction':['invoice list', 'Invoice No,Vendor,Taxable,GST Rate,GST,Total\nA1,X,1000,0.18,180,1180\nA2,X,2000,0.05,100,2100\n', '0.05', '0.12', 3, 'tax-amount'],
  'numbers that only look alike without their separators':['invoice list', 'Invoice No,Vendor,Taxable,GST,Total\nINV-1/23,X,1000,180,1180\nINV-12/3,X,1000,180,1180\n', 'INV-12/3', 'inv/01-23', 3, 'duplicate-invoice'],
  'a time next to the date':['bank statement', 'Date,Debit,Credit,Balance\n01/06/2026 10:32,,5,5\n2026-06-02T11:00:00+05:30,,5,10\n"Jun 3, 2026 4:05 PM",,5,15\n', '"Jun 3, ', '"Jun 31, ', 4, 'bad-date'],
  'one invoice in two rows, one for each rate':['invoice list', 'Invoice No,Vendor,Taxable,GST Rate,GST,Total\nA1,X,1000,5,50,1050\nA1,X,1000,18,180,1180\n', 'A1,X,1000,18,180,1180', 'A1,X,1000,5,50,1050', 3, 'duplicate-invoice'],
  'two rates that each repeat the invoice value':['invoice list', 'Invoice No,Vendor,Taxable,GST Rate,GST,Invoice Value\nA1,X,1000,5,50,2230\nA1,X,1000,18,180,2230\nTotal,,2000,,230,2230\n', '5,50,2230', '5,50,2320', 2, 'invoice-total'],
  'one amount column with Dr or Cr beside it':['bank statement', 'Date,Narration,Amount,Dr/Cr,Balance\n01/06/2026,Rent,100.00,Dr,900.00\n02/06/2026,Sale,50.00,Cr,950.00\n03/06/2026,Tea,20.00,Dr,930.00\n', '50.00,Cr', '50.00,Dr', 3, 'running-balance'],
  'a Dr/Cr column for the amount and another for the balance':['bank statement', 'Date,Amount,Dr / Cr,Balance,Dr / Cr\n01/06/2026,"1,000.00",DR,"9,000.00",CR\n02/06/2026,"10,000.00",DR,"1,000.00",DR\n03/06/2026,700.00,CR,300.00,DR\n', '300.00,DR', '300.00,CR', 4, 'running-balance'],
  'an overdrawn balance marked in its own column':['bank statement', 'Date,Debit,Credit,Balance,Dr/Cr\n01/06/2026,100.00,,900.00,Cr\n02/06/2026,1000.00,,100.00,Dr\n03/06/2026,,40.00,60.00,Dr\n04/06/2026,,100.00,40.00,Cr\n', ',60.00,Dr', ',66.00,Dr', 4, 'running-balance'],
  'the words debit and credit in a type column':['bank statement', 'Date,Transaction Type,Amount,Balance\n2026-06-01,DEBIT,100.00,900.00\n2026-06-02,CREDIT,50.00,950.00\n2026-06-03,DEBIT,20.00,930.00\n', '930.00', '390.00', 4, 'running-balance'],
  'a minus sign for money going out':['bank statement', 'Date,Description,Amount,Balance\n2026-06-01,Rent,-100.00,900.00\n2026-06-02,Sale,50.00,950.00\n2026-06-03,Tea,-20.00,930.00\n', '-20.00', '-25.00', 4, 'running-balance'],
  'a minus sign and a Dr/Cr column together':['bank statement', 'Date,Amount,D/C,Balance\n2026-06-01,-100.00,D,900.00\n2026-06-02,50.00,C,950.00\n2026-06-03,-20.00,D,930.00\n', '50.00,C', '55.00,C', 3, 'running-balance'],
  'Dr and Cr written after a single amount':['bank statement', 'Date,Particulars,Amount,Balance\n01/06/2026,Rent,100.00 Dr,900.00 Cr\n02/06/2026,Sale,50.00 Cr,950.00 Cr\n03/06/2026,Tea,20.00 Dr,930.00 Cr\n', '50.00 Cr,950', '5.00 Cr,950', 3, 'running-balance'],
  'a journal with one amount column':['journal', 'Date,Voucher No,Ledger,Amount,Dr/Cr\n01/06/2026,1,Rent,100.00,Dr\n01/06/2026,1,Bank,100.00,Cr\n02/06/2026,2,Stock,80.00,Dr\n02/06/2026,2,Input GST,14.40,Dr\n02/06/2026,2,Supplier,94.40,Cr\n', '94.40', '49.40', 6, 'unbalanced-entry']
};
for (const [name, [kind, csv, from, to, line, rule]] of Object.entries(FORMATS)) test(`format: ${name}`, () => {
  const clean = check(csv); assert.equal(clean.kind, kind); assert.deepEqual(clean.findings, []); assert.deepEqual(hits(csv.replace(/\n/g, '\r\n')), []);
  const found = hits(swap(csv, from, to)); assert.ok(found.some(f => f[0] === line && f[1] === rule), JSON.stringify(found));
});
test('TCS and round-off columns count towards the invoice total', () => {
  const csv = 'Bill No,Supplier,Taxable Amt,IGST,TCS,Round Off,Total\nB1,X,100000.40,18000.07,118.00,-50.47,118068.00\n';
  assert.deepEqual(hits(csv), []); assert.deepEqual(hits(swap(csv, '118068.00', '118186.00')), [[2,'invoice-total']]);
});
test('a very long cell cannot stall the check', () => {
  const t = Date.now(), long = ['1 ', 'T ', '1,', '(', '0', 'Total '].map(x => x.repeat(300000)); for (const x of long) assert.ok(check(`Date,Debit,Credit,Balance\n"${x}","${x}",,"${x}"\n`).findings.length); assert.ok(Date.now() - t < 5000);
});
test('a leftover amount or a cut-off row at the end is not mistaken for a note', () => {
  const b = 'Date,Debit,Credit,Balance\n01/06/2026,,5,5\n';
  for (const end of ['5.00\n', '02/06/2026\n', ',,5,10\n', '\n,5,,10\n']) assert.ok(hits(b + end).length, JSON.stringify(end));
  assert.deepEqual(hits('Voucher,Account,Debit,Credit\n1,Total,5,\n1,Bank,,5\n'), []);
  assert.ok(hits('Date,Debit,Credit,Balance\n01/06/2026,5 Cr,,5\n').some(h => h[1] === 'not-a-number'));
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
test('an amount without a side is reported once and breaks nothing after it', () => {
  const s = side => `Date,Amount,Dr/Cr,Balance\n01/06/2026,100,Dr,900\n02/06/2026,50,${side},950\n03/06/2026,20,Dr,930\n04/06/2026,30,Dr,900\n`;
  assert.deepEqual(hits(s('')), [[3,'no-direction']]); assert.deepEqual(hits(s('Xr')), [[3,'no-direction']]); assert.deepEqual(hits(s('Cr')), []);
  assert.deepEqual(hits('Voucher,Account,Amount,Dr/Cr\n1,A,5,Dr\n1,B,5,\n2,A,7,Dr\n2,B,7,Cr\n'), [[3,'no-direction']]);
  // A type column may also say FEE. That is not a mistake in the file.
  assert.deepEqual(hits('Date,Type,Amount,Balance\n01/06/2026,DEBIT,100,900\n02/06/2026,CREDIT,50,950\n03/06/2026,FEE,20,930\n04/06/2026,DEBIT,30,900\n'), []);
});
test('a list with an amount and a balance is not mistaken for a statement', () => {
  for (const s of [
    'Date,Ref,Amount,Balance\n2026-06-01,1,500,200\n2026-06-02,2,-50,-50\n2026-06-03,3,700,700\n2026-06-04,4,90,10\n', 'Invoice No,Date,Customer,Amount,Balance\n1,2026-06-01,A,500,200\n2,2026-06-02,B,-50,-50\n',
    'Date,Amount,Balance\n2026-06-01,100,900\n2026-07-01,100,800\n2026-08-01,90,710\n', 'Date,Description,Amount,Transaction Type,Category,Account Name\n01/06/2026,a,10.00,debit,Food,Card\n02/06/2026,b,10.50,credit,Food,Card\n'
  ]) assert.equal(check(s).kind, 'other');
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
