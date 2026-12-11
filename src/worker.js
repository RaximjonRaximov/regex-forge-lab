// Runs untrusted regexes off the main thread so a catastrophic pattern can be killed by timeout.
const { parentPort } = require('worker_threads');
parentPort.on('message', ({ id, op, pattern, flags, text, cases, replacement, maxMatches }) => {
  try {
    const t0 = process.hrtime.bigint();
    let result;
    if (op === 'match') {
      const re = new RegExp(pattern, flags.includes('g') ? flags : flags + 'g');
      const global = flags.includes('g');
      const matches = [];
      let m;
      while ((m = re.exec(text)) !== null) {
        matches.push({ index: m.index, end: m.index + m[0].length, text: m[0], groups: m.slice(1).map((g, k) => g === undefined ? null : { value: g, index: m.indices ? m.indices[k + 1]?.[0] ?? null : null }), named: m.groups ? { ...m.groups } : null });
        if (m[0] === '') re.lastIndex++;
        if (!global || matches.length >= maxMatches) break;
      }
      result = { matches, truncated: matches.length >= maxMatches && global };
    } else if (op === 'replace') {
      result = { output: text.replace(new RegExp(pattern, flags), replacement) };
    } else if (op === 'split') {
      result = { parts: text.split(new RegExp(pattern, flags.replace('g', ''))) };
    } else if (op === 'test') {
      const re = new RegExp(pattern, flags.replace(/[gy]/g, ''));
      result = { results: cases.map(c => {
        const m = re.exec(c.input);
        const matched = !!m;
        let pass = matched === !!c.shouldMatch;
        if (pass && matched && typeof c.expect === 'string') pass = m[0] === c.expect;
        return { input: c.input, shouldMatch: !!c.shouldMatch, expect: c.expect ?? null, matched, got: m ? m[0] : null, pass };
      }) };
    }
    result.ms = Number(process.hrtime.bigint() - t0) / 1e6;
    parentPort.postMessage({ id, ok: true, result });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: e.message });
  }
});
