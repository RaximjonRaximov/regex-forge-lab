const { Worker } = require('worker_threads');
const path = require('path');

// Single warm worker; if a job exceeds the timeout the worker is terminated and replaced.
class RegexExecutor {
  constructor({ timeoutMs = 500 } = {}) { this.timeoutMs = timeoutMs; this.seq = 0; this.queue = Promise.resolve(); this.spawn(); }
  spawn() { this.worker = new Worker(path.join(__dirname, 'worker.js')); this.worker.unref(); }
  run(job) {
    // Serialize jobs so one runaway pattern can't starve others of their timeout budget.
    const p = this.queue.then(() => this.exec(job));
    this.queue = p.catch(() => {});
    return p;
  }
  exec(job) {
    return new Promise((resolve, reject) => {
      const id = ++this.seq, w = this.worker;
      const timer = setTimeout(() => {
        w.off('message', onMsg); w.terminate(); this.spawn();
        const err = new Error(`Execution exceeded ${this.timeoutMs}ms — likely catastrophic backtracking (ReDoS)`); err.code = 'TIMEOUT'; reject(err);
      }, this.timeoutMs);
      const onMsg = msg => {
        if (msg.id !== id) return;
        clearTimeout(timer); w.off('message', onMsg);
        if (msg.ok) resolve(msg.result); else { const err = new Error(msg.error); err.code = 'REGEX'; reject(err); }
      };
      w.on('message', onMsg);
      w.postMessage({ id, maxMatches: 1000, ...job });
    });
  }
  close() { return this.worker.terminate(); }
}
module.exports = { RegexExecutor };
