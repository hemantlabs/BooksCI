#!/usr/bin/env node
// Runs in a GitHub workflow or from the command line: node main.cjs [--from=2026-04-01] [--to=2027-03-31] files or folders
const fs = require('node:fs'), path = require('node:path');
const {check, RULES} = require('./rules.cjs');
const LIMIT = 20 * 1024 * 1024;

function globToRegExp(g) {
  let r = ''; g = g.replace(/^\.\//, '');
  for (let i = 0; i < g.length; i++) {
    if (g.startsWith('**/', i)) { r += '(?:[^/]+/)*'; i += 2; } else if (g.startsWith('**', i)) { r += '.*'; i++; }
    else if (g[i] === '*') r += '[^/]*'; else if (g[i] === '?') r += '[^/]'; else r += g[i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${r}$`, 'i');
}
function walk(dir, out = []) { for (const e of fs.readdirSync(dir, {withFileTypes:true})) { if (e.name === '.git' || e.name === 'node_modules') continue; const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else if (e.isFile()) out.push(p); } return out; }
function pick(root, patterns) {
  const yes = patterns.filter(p => p[0] !== '!').map(globToRegExp), no = patterns.filter(p => p[0] === '!').map(p => globToRegExp(p.slice(1)));
  return walk(root).map(p => path.relative(root, p).split(path.sep).join('/')).filter(p => yes.some(r => r.test(p)) && !no.some(r => r.test(p))).sort();
}
// Values from the file must not be able to form a workflow command or break the summary table.
const data = s => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A'), prop = s => data(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
const cell = s => String(s).replace(/[\r\n]+/g, ' ').replace(/[\\`*_{}[\]<>|#@~]/g, c => `&#${c.charCodeAt(0)};`);

function run(root, patterns, options) {
  return pick(root, patterns).map(file => { const p = path.join(root, file); return fs.statSync(p).size > LIMIT ? {file, kind:'skipped, over 20 MB', findings:[], rows:0} : {file, ...check(fs.readFileSync(p, 'utf8'), options)}; });
}
function summary(results) {
  const read = results.filter(r => !['other','empty'].includes(r.kind)), all = read.flatMap(r => r.findings.map(f => ({file:r.file, ...f})));
  const lines = ['## BooksCI', '', all.length ? `**${all.length} ${all.length === 1 ? 'problem' : 'problems'}** in ${new Set(all.map(a => a.file)).size} of ${read.length} files.` : read.length ? `**All clear.** ${read.length} ${read.length === 1 ? 'file' : 'files'}, ${read.reduce((t, r) => t + r.rows, 0)} rows.` : 'No accounting files found. Check the `files` setting and the column names.', ''];
  if (read.length) lines.push('| File | Read as | Rows | Problems |', '| --- | --- | ---: | ---: |', ...read.map(r => `| ${cell(r.file)} | ${r.kind} | ${r.rows} | ${r.findings.length || '✓'} |`), '');
  if (all.length) lines.push('| Where | Rule | What is wrong |', '| --- | --- | --- |', ...all.slice(0, 200).map(a => `| ${cell(a.file)}:${a.line} | ${a.rule} | ${cell(a.message)} |`), all.length > 200 ? `\n${all.length - 200} more are in the log.` : '');
  return lines.join('\n') + '\n';
}
const list = s => (s || '').split(/[\n,]/).map(x => x.trim()).filter(Boolean);
function settings(get) {
  const o = {from:get('from'), to:get('to'), monthFirst:get('date-order') === 'month-first', ignore:list(get('ignore'))};
  for (const k of ['from','to']) if (o[k] && !/^\d{4}-\d{2}-\d{2}$/.test(o[k])) throw new Error(`"${k}" must look like 2026-04-01.`);
  for (const r of o.ignore) if (!RULES[r]) throw new Error(`"${r}" is not a rule. The rules are ${Object.keys(RULES).join(', ')}.`);
  if (get('round-off')) { const n = Number(get('round-off')); if (!(n >= 0 && n <= 1000)) throw new Error('"round-off" must be a number from 0 to 1000.'); o.roundOff = Math.round(n * 100); }
  return o;
}
function main() {
  const action = process.env.GITHUB_ACTIONS === 'true' && process.env.INPUT_FILES !== undefined;
  const flags = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => a.slice(2).split(/=(.*)/s).slice(0, 2)));
  const get = k => (action ? process.env['INPUT_' + k.toUpperCase()] : flags[k]) || '';
  const options = settings(get), root = action ? process.env.GITHUB_WORKSPACE : process.cwd();
  const patterns = action ? list(get('files')) : process.argv.slice(2).filter(a => !a.startsWith('--')).map(p => { const rel = path.relative(root, path.resolve(p)).split(path.sep).join('/'); return fs.existsSync(p) && fs.statSync(p).isDirectory() ? (rel ? rel + '/' : '') + '**/*.csv' : rel; });
  const results = run(root, patterns.length ? patterns : ['**/*.csv'], options), all = results.flatMap(r => r.findings.map(f => ({file:r.file, ...f})));
  for (const f of all) console.log(action ? `::${f.level} file=${prop(f.file)},line=${f.line},title=${prop(RULES[f.rule])}::${data(f.message)}` : `${f.file}:${f.line}  ${f.level}  ${f.message}  [${f.rule}]`);
  const errors = all.filter(f => f.level === 'error').length;
  console.log(`${results.filter(r => !['other','empty'].includes(r.kind)).length} files checked, ${errors} errors, ${all.length - errors} warnings`);
  if (action && process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(results));
  if (action && process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `errors=${errors}\nwarnings=${all.length - errors}\n`);
  if (errors && get('fail') !== 'false') process.exitCode = 1;
}
if (require.main === module) try { main(); } catch (e) { console.log(process.env.GITHUB_ACTIONS === 'true' ? `::error::${data(e.message)}` : e.message); process.exitCode = 2; }
module.exports = {pick, run, summary, data, prop, cell, globToRegExp, settings};
