const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const RX = require('./public/regex-ast');
const LIBRARY = require('./src/library');
const { RegexExecutor } = require('./src/executor');

const VALID_FLAGS = /^(?!.*(.).*\1)[dgimsuy]*$/;
const LIMITS = { pattern: 2000, text: 100000, cases: 100 };

function createApp({ dataFile, timeoutMs = 500, now = () => Date.now() } = {}) {
  const exec = new RegexExecutor({ timeoutMs });
  let db = { patterns: {}, runs: 0, timeouts: 0 };
  if (dataFile && fs.existsSync(dataFile)) { try { db = { ...db, ...JSON.parse(fs.readFileSync(dataFile, 'utf8')) }; } catch (_) {} }
  let t;
  const save = () => { if (!dataFile) return; clearTimeout(t); t = setTimeout(() => { fs.mkdirSync(path.dirname(dataFile), { recursive: true }); fs.writeFileSync(dataFile + '.tmp', JSON.stringify(db)); fs.renameSync(dataFile + '.tmp', dataFile); }, 100); };

  const app = express();
  app.use(express.json({ limit: '300kb' }));
  app.use(express.static(path.join(__dirname, 'public')));

  // Validate common inputs; returns { error } or normalized values.
  function input(body, needText = true) {
    const pattern = body?.pattern, flags = body?.flags ?? '';
    if (typeof pattern !== 'string' || !pattern.length) return { error: 'pattern is required' };
    if (pattern.length > LIMITS.pattern) return { error: `pattern longer than ${LIMITS.pattern} characters` };
    if (typeof flags !== 'string' || !VALID_FLAGS.test(flags)) return { error: 'flags must be a unique combination of d g i m s u y' };
    try { new RegExp(pattern, flags); } catch (e) { return { error: e.message.replace(/^Invalid regular expression: /, '') }; }
    const text = body.text ?? '';
    if (needText && typeof text !== 'string') return { error: 'text must be a string' };
    if (text.length > LIMITS.text) return { error: `text longer than ${LIMITS.text} characters` };
    return { pattern, flags, text };
  }
  const analysis = pattern => {
    try { const ast = RX.parse(pattern); return { groups: ast.groups, explanation: RX.explain(ast), risk: RX.analyzeRisk(ast), ast }; }
    catch (e) { return { groups: null, explanation: [], risk: { score: 'unknown', warnings: [] }, parseError: e.message }; }
  };
  async function run(res, job) {
    db.runs++;
    try { const r = await exec.run(job); save(); return r; }
    catch (e) {
      if (e.code === 'TIMEOUT') { db.timeouts++; save(); res.status(422).json({ error: e.message, timeout: true }); } // 422, not 408: browsers silently retry 408 responses
      else res.status(400).json({ error: e.message });
      return null;
    }
  }

  app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'regex-forge-lab', saved: Object.keys(db.patterns).length }));
  app.get('/api/library', (req, res) => res.json({ library: LIBRARY }));

  app.post('/api/explain', (req, res) => {
    const v = input(req.body, false); if (v.error) return res.status(400).json({ error: v.error });
    const a = analysis(v.pattern);
    res.json({ groups: a.groups, explanation: a.explanation, risk: a.risk, parseError: a.parseError, ast: req.query.ast ? a.ast : undefined });
  });

  app.post('/api/match', async (req, res) => {
    const v = input(req.body); if (v.error) return res.status(400).json({ error: v.error });
    const r = await run(res, { op: 'match', ...v }); if (!r) return;
    const a = analysis(v.pattern);
    res.json({ ...r, count: r.matches.length, groups: a.groups, risk: a.risk });
  });

  app.post('/api/replace', async (req, res) => {
    const v = input(req.body); if (v.error) return res.status(400).json({ error: v.error });
    if (typeof req.body.replacement !== 'string') return res.status(400).json({ error: 'replacement must be a string' });
    const r = await run(res, { op: 'replace', ...v, replacement: req.body.replacement }); if (r) res.json(r);
  });

  app.post('/api/split', async (req, res) => {
    const v = input(req.body); if (v.error) return res.status(400).json({ error: v.error });
    const r = await run(res, { op: 'split', ...v }); if (r) res.json(r);
  });

  app.post('/api/test', async (req, res) => {
    const v = input(req.body, false); if (v.error) return res.status(400).json({ error: v.error });
    const cases = req.body.cases;
    if (!Array.isArray(cases) || !cases.length || cases.length > LIMITS.cases) return res.status(400).json({ error: `cases must be 1..${LIMITS.cases} items` });
    if (cases.some(c => typeof c?.input !== 'string' || c.input.length > 5000)) return res.status(400).json({ error: 'each case needs a string input (max 5000 chars)' });
    const r = await run(res, { op: 'test', ...v, cases }); if (!r) return;
    const passed = r.results.filter(x => x.pass).length;
    res.json({ ...r, passed, failed: r.results.length - passed, total: r.results.length });
  });

  app.post('/api/codegen', (req, res) => {
    const v = input(req.body, false); if (v.error) return res.status(400).json({ error: v.error });
    const langs = ['javascript', 'python', 'go', 'php'];
    const lang = req.body.lang;
    if (lang && !langs.includes(lang)) return res.status(400).json({ error: `lang must be one of ${langs.join(', ')}` });
    const out = {}; for (const l of lang ? [lang] : langs) out[l] = RX.codegen(v.pattern, v.flags, l);
    res.json({ code: out });
  });

  // ----- Shareable saved patterns -----
  app.post('/api/patterns', (req, res) => {
    const v = input(req.body); if (v.error) return res.status(400).json({ error: v.error });
    const title = typeof req.body.title === 'string' ? req.body.title.replace(/[<>]/g, '').trim().slice(0, 80) : '';
    const cases = Array.isArray(req.body.cases) ? req.body.cases.slice(0, LIMITS.cases).filter(c => typeof c?.input === 'string').map(c => ({ input: c.input.slice(0, 5000), shouldMatch: !!c.shouldMatch, ...(typeof c.expect === 'string' ? { expect: c.expect } : {}) })) : [];
    const replacement = typeof req.body.replacement === 'string' ? req.body.replacement.slice(0, 1000) : '';
    let id; do { id = crypto.randomBytes(5).toString('base64url'); } while (db.patterns[id]);
    db.patterns[id] = { id, title: title || 'Untitled pattern', pattern: v.pattern, flags: v.flags, text: v.text, replacement, cases, createdAt: now(), views: 0 };
    save();
    res.status(201).json({ id, url: `/?p=${id}` });
  });
  app.get('/api/patterns/:id', (req, res) => {
    const p = db.patterns[req.params.id];
    if (!p) return res.status(404).json({ error: 'Pattern not found' });
    p.views++; save(); res.json(p);
  });
  app.get('/api/patterns', (req, res) => {
    res.json({ patterns: Object.values(db.patterns).sort((a, b) => b.createdAt - a.createdAt).slice(0, 20).map(({ id, title, pattern, flags, views, createdAt }) => ({ id, title, pattern, flags, views, createdAt })) });
  });

  app.get('/api/stats', (req, res) => res.json({ runs: db.runs, timeouts: db.timeouts, saved: Object.keys(db.patterns).length }));

  app.locals.close = () => exec.close();
  return app;
}

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  createApp({ dataFile: process.env.DATA_FILE || path.join(__dirname, 'data', 'db.json'), timeoutMs: Number(process.env.REGEX_TIMEOUT_MS) || 500 })
    .listen(PORT, () => console.log(`Regex Forge running at http://localhost:${PORT}`));
}
module.exports = { createApp };
