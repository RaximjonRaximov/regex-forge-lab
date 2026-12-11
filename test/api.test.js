const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../server');

const dataFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rxf-')), 'db.json');
const app = createApp({ dataFile, timeoutMs: 300 });
let server, base;
const post = (u, b) => fetch(base + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });

test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => { server.close(); app.locals.close(); });

test('health and library', async () => {
  assert.strictEqual((await (await fetch(base + '/api/health')).json()).status, 'ok');
  const lib = (await (await fetch(base + '/api/library')).json()).library;
  assert.ok(lib.length >= 8);
  // every library pattern must compile and pass its own cases
  for (const p of lib) {
    const r = await (await post('/api/test', { pattern: p.pattern, flags: p.flags, cases: p.cases })).json();
    assert.strictEqual(r.failed, 0, `${p.id} has failing cases`);
  }
});

test('match returns positions, groups and named groups', async () => {
  const r = await (await post('/api/match', { pattern: String.raw`(?<y>\d{4})-(\d\d)`, flags: 'g', text: 'a 2026-12 b 2027-01' })).json();
  assert.strictEqual(r.count, 2);
  assert.deepStrictEqual([r.matches[1].index, r.matches[1].end], [12, 19]);
  assert.strictEqual(r.matches[0].named.y, '2026');
  assert.strictEqual(r.matches[0].groups[1].value, '12');
});

test('empty matches do not loop forever', async () => {
  const r = await (await post('/api/match', { pattern: 'x*', flags: 'g', text: 'abc' })).json();
  assert.strictEqual(r.count, 4);
});

test('rejects invalid patterns and flags', async () => {
  assert.strictEqual((await post('/api/match', { pattern: '(a', text: '' })).status, 400);
  assert.strictEqual((await post('/api/match', { pattern: 'a', flags: 'gg', text: '' })).status, 400);
  assert.strictEqual((await post('/api/match', { pattern: 'a', flags: 'z', text: '' })).status, 400);
});

test('catastrophic backtracking is killed by timeout and the server stays healthy', async () => {
  const res = await post('/api/match', { pattern: '^(a+)+$', flags: '', text: 'a'.repeat(40) + 'b' });
  assert.strictEqual(res.status, 422);
  assert.strictEqual((await res.json()).timeout, true);
  const ok = await (await post('/api/match', { pattern: 'b', flags: 'g', text: 'abc' })).json();
  assert.strictEqual(ok.count, 1);
  assert.strictEqual((await (await fetch(base + '/api/stats')).json()).timeouts, 1);
});

test('replace and split', async () => {
  const r = await (await post('/api/replace', { pattern: String.raw`(\d{4})-(\d\d)-(\d\d)`, flags: 'g', text: '2026-12-11', replacement: '$3.$2.$1' })).json();
  assert.strictEqual(r.output, '11.12.2026');
  const s = await (await post('/api/split', { pattern: String.raw`\s*,\s*`, flags: 'g', text: 'a , b,c' })).json();
  assert.deepStrictEqual(s.parts, ['a', 'b', 'c']);
});

test('test cases report pass/fail including expected match text', async () => {
  const r = await (await post('/api/test', { pattern: String.raw`\d+`, cases: [{ input: 'a12', shouldMatch: true, expect: '12' }, { input: 'abc', shouldMatch: true }, { input: 'xyz', shouldMatch: false }] })).json();
  assert.deepStrictEqual([r.passed, r.failed], [2, 1]);
  assert.strictEqual(r.results[1].pass, false);
});

test('explain and codegen endpoints', async () => {
  const e = await (await post('/api/explain', { pattern: '(a+)+' })).json();
  assert.strictEqual(e.risk.score, 'high');
  const c = await (await post('/api/codegen', { pattern: 'a/b', flags: 'g' })).json();
  assert.deepStrictEqual(Object.keys(c.code), ['javascript', 'python', 'go', 'php']);
  assert.match(c.code.javascript, /\/a\\\/b\/g/);
});

test('saved patterns are shareable and persisted to disk', async () => {
  const res = await post('/api/patterns', { title: '<b>Dates</b>', pattern: String.raw`\d+`, flags: 'g', text: '1 2', cases: [{ input: '5', shouldMatch: true }] });
  assert.strictEqual(res.status, 201);
  const { id } = await res.json();
  const p = await (await fetch(`${base}/api/patterns/${id}`)).json();
  assert.strictEqual(p.title, 'bDates/b');
  assert.strictEqual(p.views, 1);
  assert.strictEqual((await fetch(base + '/api/patterns/nope')).status, 404);
  await new Promise(r => setTimeout(r, 250));
  assert.ok(JSON.parse(fs.readFileSync(dataFile, 'utf8')).patterns[id]);
});
