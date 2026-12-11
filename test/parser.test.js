const test = require('node:test');
const assert = require('node:assert');
const RX = require('../public/regex-ast');

test('parses groups, named groups and counts captures', () => {
  const ast = RX.parse(String.raw`(?<y>\d{4})-(\d\d)(?:x)?`);
  assert.strictEqual(ast.groups, 2);
  assert.strictEqual(ast.items[0].name, 'y');
});

test('reports syntax errors with positions', () => {
  for (const [p, msg] of [['(a', /Unterminated group/], ['a)', /Unmatched/], ['*a', /Nothing to repeat/], ['[z-a]', /Range out of order/], ['a{3,1}', /out of order/]])
    assert.throws(() => RX.parse(p), msg);
});

test('explains literals, classes and quantifiers in plain English', () => {
  const lines = RX.explain(RX.parse(String.raw`^abc[0-9]+$`)).map(l => l.text);
  assert.deepStrictEqual(lines[1], 'The literal text "abc"');
  assert.match(lines[2], /one or more times/);
});

test('ReDoS analyzer flags nested and duplicated quantifiers but not delimited repeats', () => {
  assert.strictEqual(RX.analyzeRisk(RX.parse('(a+)+b')).score, 'high');
  assert.strictEqual(RX.analyzeRisk(RX.parse(String.raw`(\w|\w)*`)).score, 'high');
  assert.strictEqual(RX.analyzeRisk(RX.parse(String.raw`\d+\d+`)).score, 'medium');
  assert.strictEqual(RX.analyzeRisk(RX.parse(String.raw`([a-z0-9-]+\.)+[a-z]{2,}`)).score, 'low');
});

test('codegen converts named groups for Python and Go', () => {
  assert.match(RX.codegen(String.raw`(?<y>\d+)`, 'gi', 'python'), /\(\?P<y>.*re\.IGNORECASE/);
  assert.match(RX.codegen(String.raw`(?<y>\d+)`, 'i', 'go'), /\(\?i\)\(\?P<y>/);
});
