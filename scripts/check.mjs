// One-command pre-commit check: run the harness, rebuild amped3.html, confirm the built page's
// script is valid JavaScript, print one summary line.
// Usage: node scripts/check.mjs   (exit code 1 on any failure)
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
const t = run(['tests/run-tests.mjs']);
const out = t.stdout + t.stderr;
const pick = (k) => (out.match(new RegExp('^\\S+ ' + k + ' (\\d+)', 'm')) || [])[1] ?? "?";
const b = run(['build.mjs']);
// The UI modules are not loaded by the tests, so a typo there would only show up in the browser.
let syntax = '';
if (b.status === 0) {
  const html = readFileSync('amped3.html', 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  try { scripts.forEach((s) => new Script(s)); } catch (e) { syntax = e.message; }
}
const ok = t.status === 0 && b.status === 0 && !syntax;
console.log(`${ok ? 'OK' : 'FAIL'} tests ${pick('pass')}/${pick('tests')} pass, build ${b.status === 0 ? 'ok' : 'FAILED'}, page script ${syntax ? 'INVALID' : 'valid'}`);
if (!ok) console.log((t.status ? out.split('\n').filter(l => /not ok|Error|expected|actual/i.test(l)).slice(0, 20).join('\n') : '') + (b.status ? b.stderr : '') + (syntax ? `page script: ${syntax}` : ''));
process.exit(ok ? 0 : 1);
