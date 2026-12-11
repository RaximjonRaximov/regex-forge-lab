/* Regex Forge frontend: live matching via the ReDoS-safe server API, client-side parsing for instant feedback. */
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const state = { pattern: String.raw`(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})`, flags: 'g', text: 'Releases: 2026-12-11 (v1.0), 2027-01-05 (v1.1)\nInvalid: 2026/12/11, 26-1-5\nNext sprint starts 2027-02-01.', replacement: '$<day>.$<month>.$<year>', cases: [{ input: '2026-12-11', shouldMatch: true }, { input: '2026/12/11', shouldMatch: false }], matches: [], mode: 'replace', lang: 'javascript', tab: 'matches' };
let library = [];

async function api(url, body) {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || r.statusText), { status: r.status });
  return data;
}
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2200); };
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// ---------- Pattern syntax highlight ----------
function highlightPattern(src, ast) {
  const cls = new Array(src.length).fill('');
  const mark = (s, e, c) => { for (let k = s; k < e && k < src.length; k++) cls[k] = c; };
  const walk = n => {
    if (!n) return;
    if (n.type === 'group') { mark(n.start, n.body.start, 'g'); mark(n.end - 1, n.end, 'g'); walk(n.body); }
    else if (n.type === 'quant') { walk(n.body); mark(n.body.end, n.end, 'q'); }
    else if (n.type === 'class') mark(n.start, n.end, 'c');
    else if (n.type === 'escape' || n.type === 'backref' || (n.type === 'char' && n.escaped)) mark(n.start, n.end, 'e');
    else if (n.type === 'anchor' || n.type === 'any') mark(n.start, n.end, 'a');
    else if (n.type === 'seq') n.items.forEach(walk);
    else if (n.type === 'alt') { n.options.forEach(walk); n.options.slice(0, -1).forEach(o => mark(o.end, o.end + 1, 'q')); }
  };
  if (ast) walk(ast);
  let html = '', cur = null;
  for (let k = 0; k < src.length; k++) {
    if (cls[k] !== cur) { if (cur !== null) html += '</span>'; html += `<span class="${cls[k]}">`; cur = cls[k]; }
    html += esc(src[k]);
  }
  return html + (cur !== null ? '</span>' : '');
}
function flashPattern(start, end) {
  const spans = $('#pat-hl');
  const src = state.pattern;
  spans.innerHTML = esc(src.slice(0, start)) + `<span class="flash">${esc(src.slice(start, end))}</span>` + esc(src.slice(end));
  clearTimeout(flashPattern.t); flashPattern.t = setTimeout(() => renderPatternHL(), 1200);
}
let currentAst = null;
function renderPatternHL() { $('#pat-hl').innerHTML = highlightPattern(state.pattern, currentAst); $('#pat-hl').scrollLeft = $('#pattern').scrollLeft; }

// ---------- Railroad diagram (SVG) ----------
const CW = 7.4, GAP = 16;
function lay(n) {
  const box = (label, fill, stroke, round) => { const w = Math.max(30, label.length * CW + 18); return { w, h: 26, y: 13, draw: (x, y) => `<rect x="${x}" y="${y}" width="${w}" height="26" rx="${round ? 13 : 4}" fill="${fill}" stroke="${stroke}"/><text x="${x + w / 2}" y="${y + 17}" text-anchor="middle">${esc(label)}</text>` }; };
  const lbl = ch => ({ ' ': '␣', '\n': '\\n', '\t': '\\t' }[ch] || ch);
  switch (n.type) {
    case 'char': return box(`"${lbl(n.value)}"`, '#1d2230', '#3a4256', true);
    case 'any': return box('any char', '#2a1f33', '#c792ea', false);
    case 'escape': return box({ d: 'digit', D: 'non-digit', w: 'word', W: 'non-word', s: 'space', S: 'non-space', p: `\\p{${n.prop}}`, P: `\\P{${n.prop}}` }[n.code], '#2b2310', '#ffb020', false);
    case 'anchor': return box({ start: 'START', end: 'END', wordb: 'word boundary', nonwordb: 'non-boundary' }[n.kind], '#33192a', '#ff7ab6', false);
    case 'backref': return box(`back-ref ${n.ref}`, '#2b2310', '#ffb020', false);
    case 'class': {
      const items = n.items.map(it => it.type === 'range' ? `${lbl(it.from)}-${lbl(it.to)}` : it.type === 'escape' ? '\\' + it.code : lbl(it.value));
      let label = items.join(' '); if (label.length > 26) label = label.slice(0, 24) + '…';
      return box(`${n.negated ? 'NOT ' : ''}[${label}]`, '#122a22', '#3ddc97', false);
    }
    case 'seq': {
      // merge consecutive chars into a literal box
      const parts = []; let buf = '';
      for (const it of n.items) { if (it.type === 'char') { buf += lbl(it.value); continue; } if (buf) parts.push(box(`"${buf}"`, '#1d2230', '#3a4256', true)), buf = ''; parts.push(lay(it)); }
      if (buf) parts.push(box(`"${buf}"`, '#1d2230', '#3a4256', true));
      if (!parts.length) return { w: 20, h: 10, y: 5, draw: (x, y) => `<path d="M${x} ${y + 5}h20"/>` };
      const up = Math.max(...parts.map(p => p.y)), down = Math.max(...parts.map(p => p.h - p.y));
      const w = parts.reduce((s, p) => s + p.w, 0) + GAP * (parts.length - 1);
      return { w, h: up + down, y: up, draw: (x, y) => { let out = '', cx = x; parts.forEach((p, k) => { out += p.draw(cx, y + up - p.y); cx += p.w; if (k < parts.length - 1) { out += `<path d="M${cx} ${y + up}h${GAP}"/>`; cx += GAP; } }); return out; } };
    }
    case 'alt': {
      const opts = n.options.map(lay), inner = Math.max(...opts.map(o => o.w)), w = inner + 48;
      const h = opts.reduce((s, o) => s + o.h, 0) + 12 * (opts.length - 1);
      return { w, h, y: opts[0].y, draw: (x, y) => {
        let out = '', cy = y; const by = y + opts[0].y;
        opts.forEach(o => { const oy = cy + o.y, ox = x + 24 + (inner - o.w) / 2;
          out += `<path d="M${x} ${by} C${x + 16} ${by} ${x + 8} ${oy} ${x + 24} ${oy} H${ox}"/>` + o.draw(ox, cy) + `<path d="M${ox + o.w} ${oy} H${x + w - 24} C${x + w - 8} ${oy} ${x + w - 16} ${by} ${x + w} ${by}"/>`;
          cy += o.h + 12; });
        return out; } };
    }
    case 'group': {
      const b = lay(n.body), label = { capture: n.name ? `${n.name} #${n.index}` : `group #${n.index}`, noncapture: '', lookahead: 'followed by', neglookahead: 'NOT followed by', lookbehind: 'preceded by', neglookbehind: 'NOT preceded by' }[n.kind];
      const pad = 10, w = b.w + pad * 2, top = label ? 16 : 6;
      const color = n.kind === 'capture' ? '#c792ea' : n.kind === 'noncapture' ? '#3a4256' : '#ff7ab6';
      return { w, h: b.h + top + 8, y: b.y + top, draw: (x, y) => `<rect x="${x}" y="${y + top - 6}" width="${w}" height="${b.h + 12}" rx="8" fill="none" stroke="${color}" stroke-dasharray="4 3"/>` + (label ? `<text class="lbl" x="${x + 4}" y="${y + top - 9}">${esc(label)}</text>` : '') + `<path d="M${x} ${y + b.y + top}h${pad}"/>` + b.draw(x + pad, y + top) + `<path d="M${x + pad + b.w} ${y + b.y + top}h${pad}"/>` };
    }
    case 'quant': {
      const b = lay(n.body), w = b.w + 40, skip = n.min === 0, loop = n.max > 1;
      const top = skip ? 18 : 0, bottom = loop ? 26 : 4;
      const label = n.min === n.max ? `${n.min}×` : `${n.min}..${n.max === Infinity ? '∞' : n.max}${n.lazy ? ' lazy' : ''}`;
      return { w, h: b.h + top + bottom, y: b.y + top, draw: (x, y) => {
        const by = y + top + b.y; let out = `<path d="M${x} ${by}h20"/>` + b.draw(x + 20, y + top) + `<path d="M${x + 20 + b.w} ${by}h20"/>`;
        if (skip) out += `<path d="M${x} ${by} q10 0 10 -10 V${y + 8} q0 -6 6 -6 H${x + w - 16} q6 0 6 6 V${by - 10} q0 10 10 10" stroke="#8a90a3"/>`;
        if (loop) { const ly = y + top + b.h + 12; out += `<path d="M${x + w - 20} ${by} q10 0 10 10 V${ly - 6} q0 6 -6 6 H${x + 16} q-6 0 -6 -6 V${by + 10} q0 -10 10 -10" stroke="#4cc9f0"/><text class="lbl" x="${x + w / 2}" y="${ly + 12}" text-anchor="middle">${esc(label)}</text>`; }
        else if (n.min !== 0 || n.max !== 1) out += `<text class="lbl" x="${x + w / 2}" y="${y + top + b.h + 12}" text-anchor="middle">${esc(label)}</text>`;
        return out; } };
    }
  }
  return { w: 10, h: 10, y: 5, draw: () => '' };
}
function renderDiagram(ast) {
  if (!ast) { $('#diagram').innerHTML = '<p class="muted">Fix the pattern to see its diagram.</p>'; return; }
  const l = lay(ast), m = 24, W = l.w + m * 2 + 20, H = l.h + m * 2;
  const by = m + l.y;
  $('#diagram').innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" fill="none" stroke="#5b6378" stroke-width="1.6"><circle cx="${m - 6}" cy="${by}" r="5" fill="#ffb020" stroke="none"/><path d="M${m} ${by}h10"/>${l.draw(m + 10, m)}<path d="M${m + 10 + l.w} ${by}h10"/><circle cx="${m + 26 + l.w}" cy="${by}" r="5" fill="#ffb020" stroke="none"/></svg>`;
}

// ---------- Matching & rendering ----------
function renderBackdrop() {
  const text = state.text; let html = '', last = 0;
  state.matches.forEach((m, k) => {
    if (m.index < last) return;
    html += esc(text.slice(last, m.index));
    html += m.text === '' ? `<mark class="zero" data-k="${k}"></mark>` : `<mark class="${k % 2 ? 'alt' : ''}" data-k="${k}">${esc(m.text)}</mark>`;
    last = m.end;
  });
  $('#backdrop').innerHTML = html + esc(text.slice(last)) + '\n';
}
function renderMatches(groupNames) {
  const box = $('#matches');
  if (!state.matches.length) { box.innerHTML = '<p class="muted">No matches.</p>'; return; }
  box.innerHTML = state.matches.slice(0, 300).map((m, k) => {
    const named = m.named ? Object.entries(m.named) : [];
    const rows = m.groups.map((g, gi) => { const nm = named.find(([, v]) => g && v === g.value); return `<tr><td>${gi + 1}${nm ? ' · ' + esc(nm[0]) : ''}</td><td>${g ? esc(g.value) : '<span class="null">undefined</span>'}</td></tr>`; }).join('');
    return `<div class="match" data-k="${k}"><div class="hd"><span>Match ${k + 1}</span><span>${m.index}–${m.end}</span></div><div class="val">${m.text ? esc(m.text) : '<span class="null">(empty)</span>'}</div>${rows ? `<table>${rows}</table>` : ''}</div>`;
  }).join('') + (state.matches.length > 300 ? `<p class="muted small">+${state.matches.length - 300} more</p>` : '');
}
function setError(msg) { $('#error').textContent = msg || ''; $('#error').classList.toggle('hidden', !msg); $('#pattern-box').classList.toggle('invalid', !!msg); }

let refreshSeq = 0;
async function refresh() {
  const seq = ++refreshSeq;
  state.pattern = $('#pattern').value; state.text = $('#text').value;
  const info = `${state.text.length} chars · ${state.text.split('\n').length} lines`; $('#text-info').textContent = info;
  // instant client-side parse
  let risk = { score: 'low', warnings: [] };
  try { new RegExp(state.pattern, state.flags); currentAst = state.pattern ? RegexAST.parse(state.pattern) : null; setError(''); if (currentAst) risk = RegexAST.analyzeRisk(currentAst); }
  catch (e) { currentAst = null; setError(e.message.replace(/^Invalid regular expression: /, '')); }
  renderPatternHL();
  $('#risk').textContent = `ReDoS risk: ${currentAst ? risk.score : '—'}`; $('#risk').className = 'badge ' + (currentAst ? risk.score : '');
  $('#warnings').innerHTML = risk.warnings.map(w => `<div class="${w.level}">⚠ ${esc(w.message)}</div>`).join('');
  renderExplain(); renderDiagram(currentAst); renderCode();
  updateUrlHash();
  if (!currentAst) { state.matches = []; renderBackdrop(); renderMatches(); $('#count').textContent = '0 matches'; return; }
  let timedOut = false;
  try {
    const r = await api('/api/match', { pattern: state.pattern, flags: state.flags, text: state.text });
    if (seq !== refreshSeq) return; // a newer edit superseded this response
    state.matches = r.matches; $('#count').textContent = `${r.count}${r.truncated ? '+' : ''} match${r.count === 1 ? '' : 'es'}`; $('#perf').textContent = `${r.ms.toFixed(2)} ms`;
  } catch (e) { if (seq !== refreshSeq) return; timedOut = e.status === 422 && /exceeded/.test(e.message); state.matches = []; setError(e.message); $('#count').textContent = timedOut ? '⏱ timeout' : '0 matches'; }
  renderBackdrop(); renderMatches();
  // don't queue more runs of a pattern that already blew the time budget
  if (timedOut) { $('#replace-out').textContent = '⏱ skipped — pattern timed out'; $('#test-summary').textContent = '⏱ skipped — pattern timed out'; return; }
  runReplace(); runTests();
}
const refreshSoon = debounce(refresh, 180);

function renderExplain() {
  const ul = $('#explain');
  if (!currentAst) { ul.innerHTML = '<li class="muted">Enter a valid pattern.</li>'; return; }
  ul.innerHTML = RegexAST.explain(currentAst).map(l => `<li style="padding-left:${10 + l.depth * 20}px" data-s="${l.start}">${esc(l.text)}</li>`).join('');
}
function renderCode() {
  try { $('#code').textContent = state.pattern ? RegexAST.codegen(state.pattern, state.flags, state.lang) : ''; } catch (_) {}
}
const runReplace = debounce(async () => {
  if (!currentAst) { $('#replace-out').textContent = ''; return; }
  try {
    if (state.mode === 'replace') { const r = await api('/api/replace', { pattern: state.pattern, flags: state.flags, text: state.text, replacement: state.replacement }); $('#replace-out').textContent = r.output; }
    else { const r = await api('/api/split', { pattern: state.pattern, flags: state.flags, text: state.text }); $('#replace-out').innerHTML = `<span class="muted small">${r.parts.length} parts</span>\n` + r.parts.map(p => `<span class="part">${esc(p ?? 'undefined')}</span>`).join(''); }
  } catch (e) { $('#replace-out').textContent = '⚠ ' + e.message; }
}, 200);
const runTests = debounce(async () => {
  const badge = $('#test-badge');
  if (!state.cases.length || !currentAst) { $('#cases').innerHTML = state.cases.map((c, k) => caseRow(c, null, k)).join(''); badge.textContent = ''; badge.className = ''; $('#test-summary').textContent = state.cases.length ? '' : 'Add inputs that should and should not match — they re-run on every edit.'; return; }
  try {
    const r = await api('/api/test', { pattern: state.pattern, flags: state.flags, cases: state.cases });
    $('#cases').innerHTML = r.results.map((x, k) => caseRow(state.cases[k], x, k)).join('');
    badge.textContent = `${r.passed}/${r.total}`; badge.className = r.failed ? 'fail' : 'pass';
    $('#test-summary').textContent = r.failed ? `${r.failed} failing` : 'All tests pass ✓';
  } catch (e) { $('#test-summary').textContent = '⚠ ' + e.message; }
}, 200);
function caseRow(c, r, k) {
  const st = r ? (r.pass ? '✅' : '❌') : '⏺';
  return `<div class="case ${r ? (r.pass ? 'pass' : 'fail') : ''}"><span class="st">${st}</span><span class="in">${esc(c.input)}<br><small>${c.shouldMatch ? 'should match' : 'should NOT match'}${r && r.got !== null ? ` · got "${esc(r.got)}"` : ''}</small></span><button data-del="${k}" title="Remove">✕</button></div>`;
}

// ---------- URL state (hash) & sharing ----------
function updateUrlHash() {
  if (location.search.includes('p=')) return;
  try { history.replaceState(null, '', '#' + btoa(unescape(encodeURIComponent(JSON.stringify({ p: state.pattern, f: state.flags }))))); } catch (_) {}
}
function load(p) {
  state.pattern = p.pattern; state.flags = p.flags || ''; if (typeof p.text === 'string') state.text = p.text || p.sample || state.text;
  if (p.sample) state.text = p.sample; if (Array.isArray(p.cases)) state.cases = p.cases.map(c => ({ ...c })); if (typeof p.replacement === 'string') state.replacement = p.replacement;
  syncInputs(); refresh();
}
function syncInputs() { $('#pattern').value = state.pattern; $('#text').value = state.text; $('#replacement').value = state.replacement; renderFlags(); }

const FLAGS = [['g', 'global'], ['i', 'ignore case'], ['m', 'multiline'], ['s', 'dotAll'], ['u', 'unicode'], ['y', 'sticky']];
function renderFlags() {
  $('#flags').innerHTML = FLAGS.map(([f, t]) => `<button class="flag ${state.flags.includes(f) ? 'on' : ''}" data-f="${f}" title="${t}">${f}</button>`).join('');
}

// ---------- Events ----------
$('#pattern').addEventListener('input', refreshSoon);
$('#pattern').addEventListener('scroll', () => { $('#pat-hl').scrollLeft = $('#pattern').scrollLeft; });
$('#text').addEventListener('input', refreshSoon);
$('#text').addEventListener('scroll', () => { $('#backdrop').scrollTop = $('#text').scrollTop; });
$('#flags').addEventListener('click', e => { const f = e.target.dataset.f; if (!f) return; state.flags = state.flags.includes(f) ? state.flags.replace(f, '') : FLAGS.map(x => x[0]).filter(x => state.flags.includes(x) || x === f).join(''); renderFlags(); refresh(); });
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('on', x === b)); document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.id === 't-' + b.dataset.tab)); });
$('#matches').addEventListener('click', e => { const m = e.target.closest('.match'); if (!m) return; const x = state.matches[m.dataset.k]; const ta = $('#text'); ta.focus(); ta.setSelectionRange(x.index, x.end); document.querySelectorAll('mark').forEach(mk => mk.classList.toggle('active', mk.dataset.k === m.dataset.k)); });
$('#explain').addEventListener('click', e => { const li = e.target.closest('li[data-s]'); if (!li || !currentAst) return; const s = +li.dataset.s; const find = n => { if (!n) return null; if (n.start === s) return n; for (const c of [n.body, ...(n.items || []), ...(n.options || [])]) { const r = c && find(c); if (r) return r; } return null; }; const node = find(currentAst); flashPattern(s, node ? node.end : s + 1); });
$('#replacement').addEventListener('input', e => { state.replacement = e.target.value; runReplace(); });
document.querySelector('#t-replace .seg').addEventListener('click', e => { const m = e.target.dataset.mode; if (!m) return; state.mode = m; e.currentTarget.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.mode === m)); $('#replacement').disabled = m === 'split'; runReplace(); });
$('#langs').addEventListener('click', e => { const l = e.target.dataset.lang; if (!l) return; state.lang = l; e.currentTarget.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.lang === l)); renderCode(); });
$('#copy-code').addEventListener('click', () => navigator.clipboard.writeText($('#code').textContent).then(() => toast('Code copied')));
const addCase = () => { const v = $('#case-input').value; if (!v) return; state.cases.push({ input: v, shouldMatch: $('#case-should').value === '1' }); $('#case-input').value = ''; runTests(); };
$('#case-add').addEventListener('click', addCase);
$('#case-input').addEventListener('keydown', e => { if (e.key === 'Enter') addCase(); });
$('#cases').addEventListener('click', e => { const d = e.target.dataset.del; if (d === undefined) return; state.cases.splice(+d, 1); runTests(); });
$('#library').addEventListener('change', e => { const p = library.find(x => x.id === e.target.value); if (p) { load(p); toast(`Loaded: ${p.name}`); } e.target.value = ''; });
$('#btn-share').addEventListener('click', async () => {
  try {
    const title = prompt('Title for this pattern:', 'My pattern'); if (title === null) return;
    const r = await api('/api/patterns', { title, pattern: state.pattern, flags: state.flags, text: state.text, replacement: state.replacement, cases: state.cases });
    const url = location.origin + r.url; history.replaceState(null, '', r.url);
    await navigator.clipboard.writeText(url).catch(() => {}); toast('Share link copied: ' + url);
  } catch (e) { toast('⚠ ' + e.message); }
});

// ---------- Boot ----------
(async function init() {
  try { library = (await api('/api/library')).library; $('#library').innerHTML += library.map(p => `<option value="${p.id}">${esc(p.category)} · ${esc(p.name)}</option>`).join(''); } catch (_) {}
  const id = new URLSearchParams(location.search).get('p');
  if (id) { try { return load(await api('/api/patterns/' + encodeURIComponent(id))); } catch (_) { toast('Shared pattern not found'); } }
  if (location.hash.length > 1) { try { const h = JSON.parse(decodeURIComponent(escape(atob(location.hash.slice(1))))); state.pattern = h.p; state.flags = h.f; } catch (_) {} }
  syncInputs(); refresh();
})();
