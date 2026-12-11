/* Regex Forge — JS regex parser, explainer and ReDoS analyzer (UMD: browser + Node).
 * AST node types: alt{options}, seq{items}, group{kind,name,index,body}, quant{min,max,lazy,body},
 * class{negated,items}, char{value}, escape{code}, any, anchor{kind}, backref{ref}.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RegexAST = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  class ParseError extends Error { constructor(msg, pos) { super(`${msg} at position ${pos}`); this.pos = pos; } }

  function parse(src) {
    let i = 0, groupIndex = 0;
    const peek = () => src[i], eof = () => i >= src.length;
    const eat = ch => { if (src[i] === ch) { i++; return true; } return false; };

    function parseAlt() {
      const start = i, options = [parseSeq()];
      while (eat('|')) options.push(parseSeq());
      return options.length === 1 ? options[0] : { type: 'alt', options, start, end: i };
    }
    function parseSeq() {
      const start = i, items = [];
      while (!eof() && peek() !== '|' && peek() !== ')') {
        const atom = parseAtom();
        items.push(parseQuant(atom));
      }
      return { type: 'seq', items, start, end: i };
    }
    function parseQuant(atom) {
      const start = atom.start;
      let min, max;
      const c = peek();
      if (c === '*') { i++; min = 0; max = Infinity; }
      else if (c === '+') { i++; min = 1; max = Infinity; }
      else if (c === '?') { i++; min = 0; max = 1; }
      else if (c === '{') {
        const m = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(i));
        if (!m) return atom;
        i += m[0].length; min = +m[1]; max = m[2] ? (m[3] === '' ? Infinity : +m[3]) : min;
        if (max < min) throw new ParseError('Numbers out of order in {} quantifier', start);
      } else return atom;
      if (atom.type === 'anchor' && (atom.kind === 'start' || atom.kind === 'end')) throw new ParseError('Nothing to repeat', start);
      if (atom.type === 'quant') throw new ParseError('Nothing to repeat', i - 1);
      const lazy = eat('?');
      return parseQuant({ type: 'quant', min, max, lazy, body: atom, start, end: i });
    }
    function parseAtom() {
      const start = i, c = src[i++];
      if (c === '(') {
        let kind = 'capture', name = null;
        if (src.startsWith('?:', i)) { kind = 'noncapture'; i += 2; }
        else if (src.startsWith('?=', i)) { kind = 'lookahead'; i += 2; }
        else if (src.startsWith('?!', i)) { kind = 'neglookahead'; i += 2; }
        else if (src.startsWith('?<=', i)) { kind = 'lookbehind'; i += 3; }
        else if (src.startsWith('?<!', i)) { kind = 'neglookbehind'; i += 3; }
        else if (src.startsWith('?<', i)) {
          const m = /^\?<([A-Za-z_$][\w$]*)>/.exec(src.slice(i));
          if (!m) throw new ParseError('Invalid group name', i);
          name = m[1]; i += m[0].length;
        } else if (peek() === '?') throw new ParseError('Invalid group', i);
        const index = kind === 'capture' ? ++groupIndex : null;
        const body = parseAlt();
        if (!eat(')')) throw new ParseError('Unterminated group', start);
        return { type: 'group', kind, name, index, body, start, end: i };
      }
      if (c === ')') throw new ParseError('Unmatched )', start);
      if (c === '[') return parseClass(start);
      if (c === '.') return { type: 'any', start, end: i };
      if (c === '^') return { type: 'anchor', kind: 'start', start, end: i };
      if (c === '$') return { type: 'anchor', kind: 'end', start, end: i };
      if (c === '*' || c === '+' || c === '?') throw new ParseError('Nothing to repeat', start);
      if (c === '\\') return parseEscape(start, false);
      return { type: 'char', value: c, start, end: i };
    }
    function parseEscape(start, inClass) {
      if (eof()) throw new ParseError('\\ at end of pattern', start);
      const c = src[i++];
      if ('dDwWsS'.includes(c)) return { type: 'escape', code: c, start, end: i };
      if (!inClass && (c === 'b' || c === 'B')) return { type: 'anchor', kind: c === 'b' ? 'wordb' : 'nonwordb', start, end: i };
      if (!inClass && /[1-9]/.test(c)) { let n = c; while (/\d/.test(peek() || '')) n += src[i++]; return { type: 'backref', ref: +n, start, end: i }; }
      if (!inClass && c === 'k' && peek() === '<') { const m = /^<([A-Za-z_$][\w$]*)>/.exec(src.slice(i)); if (m) { i += m[0].length; return { type: 'backref', ref: m[1], start, end: i }; } }
      const named = { n: '\n', t: '\t', r: '\r', f: '\f', v: '\v', 0: '\0' };
      if (c in named) return { type: 'char', value: named[c], start, end: i, escaped: true };
      if (c === 'x') { const m = /^[0-9a-fA-F]{2}/.exec(src.slice(i)); if (m) { i += 2; return { type: 'char', value: String.fromCharCode(parseInt(m[0], 16)), start, end: i, escaped: true }; } }
      if (c === 'u') {
        let m = /^[0-9a-fA-F]{4}/.exec(src.slice(i));
        if (m) { i += 4; return { type: 'char', value: String.fromCharCode(parseInt(m[0], 16)), start, end: i, escaped: true }; }
        m = /^\{([0-9a-fA-F]{1,6})\}/.exec(src.slice(i));
        if (m) { i += m[0].length; return { type: 'char', value: String.fromCodePoint(parseInt(m[1], 16)), start, end: i, escaped: true }; }
      }
      if ((c === 'p' || c === 'P') && peek() === '{') { const m = /^\{([\w=]+)\}/.exec(src.slice(i)); if (m) { i += m[0].length; return { type: 'escape', code: c, prop: m[1], start, end: i }; } }
      if (inClass && c === 'b') return { type: 'char', value: '\b', start, end: i, escaped: true };
      return { type: 'char', value: c, start, end: i, escaped: true };
    }
    function parseClass(start) {
      const negated = eat('^'), items = [];
      while (!eof() && peek() !== ']') {
        const s = i;
        let a = src[i] === '\\' ? (i++, parseEscape(s, true)) : { type: 'char', value: src[i++], start: s, end: i };
        if (peek() === '-' && src[i + 1] !== ']' && src[i + 1] !== undefined && a.type === 'char') {
          i++;
          const s2 = i;
          const b = src[i] === '\\' ? (i++, parseEscape(s2, true)) : { type: 'char', value: src[i++], start: s2, end: i };
          if (b.type !== 'char') { items.push(a, { type: 'char', value: '-' }, b); continue; }
          if (b.value.codePointAt(0) < a.value.codePointAt(0)) throw new ParseError('Range out of order in character class', s);
          items.push({ type: 'range', from: a.value, to: b.value, start: s, end: i });
        } else items.push(a);
      }
      if (!eat(']')) throw new ParseError('Unterminated character class', start);
      return { type: 'class', negated, items, start, end: i };
    }

    const ast = parseAlt();
    if (!eof()) throw new ParseError('Unmatched )', i);
    ast.groups = groupIndex;
    return ast;
  }

  // ---------- Explanation ----------
  const ESC = { d: 'a digit (0-9)', D: 'any non-digit', w: 'a word character (letter, digit or _)', W: 'any non-word character', s: 'a whitespace character', S: 'any non-whitespace character' };
  const show = ch => ({ '\n': '\\n (newline)', '\t': '\\t (tab)', '\r': '\\r (carriage return)', ' ': '" " (space)', '\0': '\\0 (null)' }[ch] || `"${ch}"`);
  function quantText(q) {
    const { min, max } = q;
    let t;
    if (min === 0 && max === Infinity) t = 'zero or more times';
    else if (min === 1 && max === Infinity) t = 'one or more times';
    else if (min === 0 && max === 1) t = 'optionally (zero or one time)';
    else if (max === Infinity) t = `${min} or more times`;
    else if (min === max) t = `exactly ${min} time${min === 1 ? '' : 's'}`;
    else t = `between ${min} and ${max} times`;
    return t + (q.lazy ? ', as few as possible (lazy)' : (min !== max ? ', as many as possible (greedy)' : ''));
  }
  function classItemText(it) {
    if (it.type === 'range') return `${show(it.from)}–${show(it.to)}`;
    if (it.type === 'escape') return it.prop ? `Unicode property ${it.prop}` : ESC[it.code];
    return show(it.value);
  }
  function describe(node) {
    switch (node.type) {
      case 'char': return `the character ${show(node.value)}`;
      case 'any': return 'any character (except newline unless the s flag is set)';
      case 'escape': return node.prop ? `a character ${node.code === 'P' ? 'NOT ' : ''}with Unicode property ${node.prop}` : ESC[node.code];
      case 'anchor': return { start: 'the start of the string (or line with m flag)', end: 'the end of the string (or line with m flag)', wordb: 'a word boundary', nonwordb: 'a position that is not a word boundary' }[node.kind];
      case 'backref': return `the same text previously matched by group ${typeof node.ref === 'number' ? '#' + node.ref : '"' + node.ref + '"'}`;
      case 'class': return `${node.negated ? 'any character NOT in' : 'one character from'} the set: ${node.items.map(classItemText).join(', ')}`;
      case 'group': return { capture: node.name ? `named capture group "${node.name}" (#${node.index})` : `capture group #${node.index}`, noncapture: 'a non-capturing group', lookahead: 'a lookahead: followed by', neglookahead: 'a negative lookahead: NOT followed by', lookbehind: 'a lookbehind: preceded by', neglookbehind: 'a negative lookbehind: NOT preceded by' }[node.kind];
      case 'quant': return `${describe(node.body)}, ${quantText(node)}`;
      case 'alt': return `one of ${node.options.length} alternatives`;
      case 'seq': return 'a sequence';
    }
    return node.type;
  }
  // Collapse runs of literal chars into one "the text" line.
  function explain(ast) {
    const lines = [];
    const walk = (node, depth) => {
      if (node.type === 'seq') {
        let buf = '', bufStart = null;
        const flush = () => { if (buf) { lines.push({ depth, text: buf.length === 1 ? `the character ${show(buf)}` : `the literal text "${buf}"`, start: bufStart }); buf = ''; } };
        for (const it of node.items) {
          if (it.type === 'char' && !/[\n\t\r\0]/.test(it.value)) { if (!buf) bufStart = it.start; buf += it.value; continue; }
          flush(); walk(it, depth);
        }
        flush();
        if (!node.items.length) lines.push({ depth, text: 'nothing (empty match)', start: node.start });
        return;
      }
      if (node.type === 'alt') {
        lines.push({ depth, text: describe(node), start: node.start });
        node.options.forEach((o, k) => { lines.push({ depth: depth + 1, text: `Option ${k + 1}:`, start: o.start }); walk(o, depth + 2); });
        return;
      }
      if (node.type === 'group') { lines.push({ depth, text: describe(node), start: node.start }); walk(node.body, depth + 1); return; }
      if (node.type === 'quant' && (node.body.type === 'group')) { lines.push({ depth, text: `Repeat ${quantText(node)}:`, start: node.start }); walk(node.body, depth + 1); return; }
      lines.push({ depth, text: describe(node), start: node.start });
    };
    walk(ast, 0);
    return lines.map(l => ({ ...l, text: l.text[0].toUpperCase() + l.text.slice(1) }));
  }

  // ---------- ReDoS heuristics ----------
  const canRepeatUnbounded = n => n.type === 'quant' ? n.max === Infinity || n.max > 10 : false;
  function containsUnboundedQuant(n) {
    if (!n) return false;
    if (n.type === 'quant' && n.max === Infinity) return true;
    if (n.type === 'quant' || n.type === 'group') return containsUnboundedQuant(n.body);
    if (n.type === 'seq') return n.items.some(containsUnboundedQuant);
    if (n.type === 'alt') return n.options.some(containsUnboundedQuant);
    return false;
  }
  // A repeated group is usually safe when each iteration must consume a mandatory delimiter, e.g. ([a-z]+\.)+
  function hasSeparator(n) {
    while (n.type === 'group') n = n.body;
    if (n.type !== 'seq') return false;
    return n.items.length > 1 && n.items.some(it => it.type === 'char' || (it.type === 'quant' && it.min >= 1 && it.max !== Infinity && it.body.type === 'char'));
  }
  const sig = n => JSON.stringify(n, (k, v) => (k === 'start' || k === 'end' ? undefined : v));
  function analyzeRisk(ast) {
    const warnings = [];
    const visit = n => {
      if (!n) return;
      if (n.type === 'quant' && canRepeatUnbounded(n)) {
        if (containsUnboundedQuant(n.body) && !hasSeparator(n.body)) warnings.push({ level: 'high', start: n.start, message: 'Nested quantifier (e.g. (a+)+) can cause catastrophic backtracking.' });
        const inner = n.body.type === 'group' ? n.body.body : n.body;
        if (inner.type === 'alt') {
          const s = inner.options.map(sig);
          if (new Set(s).size < s.length) warnings.push({ level: 'high', start: n.start, message: 'Repeated alternation with duplicate options (e.g. (a|a)*) is exponential.' });
          else if (inner.options.some(o => o.type === 'seq' && o.items.length === 0)) warnings.push({ level: 'medium', start: n.start, message: 'Repeated alternation with an empty option may loop.' });
        }
      }
      if (n.type === 'seq') {
        for (let k = 0; k + 1 < n.items.length; k++) {
          const a = n.items[k], b = n.items[k + 1];
          if (a.type === 'quant' && b.type === 'quant' && a.max === Infinity && b.max === Infinity && sig(a.body) === sig(b.body))
            warnings.push({ level: 'medium', start: a.start, message: 'Adjacent identical unbounded quantifiers (e.g. \\d+\\d+) cause polynomial backtracking.' });
        }
      }
      if (n.type === 'quant' || n.type === 'group') visit(n.body);
      if (n.type === 'seq') n.items.forEach(visit);
      if (n.type === 'alt') n.options.forEach(visit);
    };
    visit(ast);
    const score = warnings.some(w => w.level === 'high') ? 'high' : warnings.length ? 'medium' : 'low';
    return { score, warnings };
  }

  // ---------- Code generation ----------
  function codegen(pattern, flags, lang) {
    const jsLit = `/${pattern.replace(/\//g, '\\/')}/${flags}`;
    const pyFlags = [...flags].map(f => ({ i: 're.IGNORECASE', m: 're.MULTILINE', s: 're.DOTALL', u: '', g: '' }[f])).filter(Boolean);
    const py = pattern.replace(/\(\?<([A-Za-z_]\w*)>/g, '(?P<$1>').replace(/\\k<([A-Za-z_]\w*)>/g, '(?P=$1)');
    const goFlags = [...flags].filter(f => 'ims'.includes(f)).join('');
    const quote = s => JSON.stringify(s);
    switch (lang) {
      case 'javascript': return `const re = ${jsLit};\n${flags.includes('g') ? 'for (const m of text.matchAll(re)) {\n  console.log(m.index, m[0], m.groups);\n}' : 'const m = text.match(re);\nif (m) console.log(m[0], m.groups);'}`;
      case 'python': return `import re\n\npattern = re.compile(r${quote(py).replace(/\\\\/g, '\\')}${pyFlags.length ? ', ' + pyFlags.join(' | ') : ''})\nfor m in pattern.finditer(text):\n    print(m.start(), m.group(0), m.groupdict())`;
      case 'go': return `package main\n\nimport (\n\t"fmt"\n\t"regexp"\n)\n\nfunc main() {\n\tre := regexp.MustCompile(\`${goFlags ? `(?${goFlags})` : ''}${pattern.replace(/\(\?<([A-Za-z_]\w*)>/g, '(?P<$1>')}\`)\n\tfor _, m := range re.FindAllStringSubmatchIndex(text, -1) {\n\t\tfmt.Println(m)\n\t}\n}`;
      case 'php': return `<?php\n$pattern = '/${pattern.replace(/'/g, "\\'").replace(/\//g, '\\/')}/${flags.replace(/[gy]/g, '')}';\npreg_match_all($pattern, $text, $matches, PREG_SET_ORDER);\nprint_r($matches);`;
      default: throw new Error('Unsupported language');
    }
  }

  return { parse, explain, analyzeRisk, codegen, ParseError, quantText };
});
