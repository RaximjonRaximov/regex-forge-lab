# ⚒ Regex Forge Lab

**A regex playground and debugger.** Type a pattern and see matches highlighted live. It also explains the pattern in plain English, draws a railroad diagram, runs unit tests on it, warns about **ReDoS** (catastrophic backtracking) and exports code for 4 languages.

The backend runs untrusted regexes in an isolated **worker thread** with a hard timeout. A pattern like `^(a+)+$` cannot freeze the server: the worker is killed and replaced.

![stack](https://img.shields.io/badge/frontend-vanilla%20JS%20%2B%20SVG-ffb020) ![stack](https://img.shields.io/badge/backend-Node.js%20%2F%20Express-3ddc97) ![tests](https://img.shields.io/badge/tests-14%20passing-4cc9f0)

## Features

| | |
|---|---|
| 🎯 **Live matching** | Match highlighting in the editor, a match list with positions, numbered and named groups, and click-to-select |
| 🎨 **Syntax-coloured pattern** | Groups, quantifiers, classes, escapes and anchors are coloured as you type |
| 🗣 **Explain** | An indented plain-English breakdown. Click a line to flash that part of the pattern |
| 🛤 **Railroad diagram** | An SVG diagram of sequences, alternatives, loops, optional paths and lookarounds |
| 🔁 **Replace / Split** | Supports `$1`, `$<name>` and `$&` |
| ✅ **Tests** | Add "should match" and "should NOT match" inputs. They re-run on every keystroke and show a pass/fail badge |
| ⚠️ **ReDoS analyzer** | Static warnings for nested quantifiers `(a+)+`, duplicate alternations `(a\|a)*` and adjacent quantifiers `\d+\d+`, plus a runtime timeout |
| 💻 **Code export** | JavaScript, Python (named groups become `(?P<name>)`), Go (RE2) and PHP |
| 📚 **Library** | Email, URL, Uzbek phone (+998), ISO date, IPv4, hex colour, strong password, UUID and log-line parser. Each comes with self-checking test cases |
| 🔗 **Share** | Save the pattern, text, replacement and tests to a short link (`/?p=abc123`). The pattern and flags are also kept in the URL hash |

## Quick start

```bash
git clone https://github.com/RaximjonRaximov/regex-forge-lab.git
cd regex-forge-lab
npm install
npm test
npm start          # → http://localhost:3000
```

### Docker

```bash
docker build -t regex-forge-lab .
docker run -p 3000:3000 -v regex-data:/app/data regex-forge-lab
```

| Env var | Default | |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DATA_FILE` | `./data/db.json` | Where shared patterns are saved |
| `REGEX_TIMEOUT_MS` | `500` | Execution budget per regex job |

## REST API

All `POST` bodies are JSON with `pattern` (string) and `flags` (any unique combination of `dgimsuy`).

| Method | Endpoint | Body / notes |
|---|---|---|
| GET | `/api/health` | Service status |
| GET | `/api/library` | Curated patterns with sample text and test cases |
| POST | `/api/match` | `text` → `{ matches:[{index,end,text,groups,named}], count, ms, risk }` |
| POST | `/api/replace` | `text`, `replacement` → `{ output }` |
| POST | `/api/split` | `text` → `{ parts }` |
| POST | `/api/test` | `cases:[{input, shouldMatch, expect?}]` → per-case results with `passed` and `failed` |
| POST | `/api/explain` | → `{ explanation, risk, groups }` (add `?ast=1` for the parse tree) |
| POST | `/api/codegen` | `lang?` = `javascript` / `python` / `go` / `php` |
| POST | `/api/patterns` | Save and share → `{ id, url }` |
| GET | `/api/patterns/:id` | Load a shared pattern (counts views) |
| GET | `/api/stats` | Total runs, timeouts and saved patterns |

Errors: `400` for an invalid pattern or input. `422` with `{ timeout: true }` when execution goes over the time budget. 422 is used instead of 408 on purpose, because browsers silently retry 408 responses.

```bash
curl -s localhost:3000/api/match -H 'Content-Type: application/json' \
  -d '{"pattern":"(?<y>\\d{4})-(\\d\\d)","flags":"g","text":"2026-12 and 2027-01"}'
```

## Architecture

```
public/
  regex-ast.js   # UMD: parser → AST, explainer, ReDoS heuristics, codegen (shared by browser + server)
  app.js         # UI, SVG railroad renderer, live highlighting
src/
  executor.js    # warm worker_thread, serialized jobs, terminate + respawn on timeout
  worker.js      # match / replace / split / test inside the sandboxed thread
  library.js     # curated patterns
server.js        # Express API + atomic JSON persistence
test/            # node:test suites for the parser and the HTTP API (including a real ReDoS timeout)
```

## License

MIT © Raximjon Raximov
