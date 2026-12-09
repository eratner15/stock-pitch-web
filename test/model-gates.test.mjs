// Model-call gates for stock-pitch-web. Drives the real Worker bundle.
// Run: npm i --no-save esbuild && node test/model-gates.test.mjs
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const dir = mkdtempSync(join(tmpdir(), 'spw-'));
const stub = join(dir, 'cf.js');
writeFileSync(stub, 'export class DurableObject { constructor(s, e) { this.ctx = s; this.env = e; } }\nexport class WorkflowEntrypoint {}\nexport class WorkerEntrypoint {}\nexport class RpcTarget {}\nexport class EmailMessage {}\nexport const env = {};\nexport default {};\n');
await build({
  entryPoints: ['src/index.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'w.mjs'),
  logLevel: 'error', loader: { '.html': 'text', '.md': 'text', '.txt': 'text' },
  plugins: [{ name: 'cf', setup(b) { b.onResolve({ filter: /^cloudflare:/ }, () => ({ path: stub })); } }],
});
const worker = (await import(join(dir, 'w.mjs'))).default;

function kv() { const m = new Map(); return { async get(k) { return m.get(k) ?? null; }, async put(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); } }; }
const stmt = { bind() { return stmt; }, async first() { return null; }, async all() { return { results: [] }; }, async run() { return {}; } };
let agentCalls = 0;
const env = () => ({
  ADMIN_KEY: 'adm', REQUESTS: kv(), DB: { prepare: () => stmt, batch: async () => [] },
  ResearchAgent: { idFromName: (n) => n, get: () => ({ fetch: async () => { agentCalls++; return new Response('{"ok":true}'); } }) },
});
const ctx = { waitUntil() {}, passThroughOnException() {} };
const post = (path, headers = {}, e = env()) => worker.fetch(new Request('https://research.levincap.com' + path, {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ ticker: 'AAPL' }),
}), e, ctx);

let n = 0;
let r = await post('/stock-pitch/api/agent/research');
assert.equal(r.status, 401, 'agent research without auth'); n++;
assert.equal(agentCalls, 0, 'no agent run without auth'); n++;
r = await post('/stock-pitch/api/agent/research', { 'x-admin-key': 'wrong' });
assert.equal(r.status, 401, 'wrong admin key'); n++;
r = await post('/stock-pitch/api/agent/research', { 'x-admin-key': 'adm' });
assert.equal(r.status, 200, 'agent research with admin key'); n++;
assert.equal(agentCalls, 1); n++;

// /generate: site-wide daily cap (GENERATE_DAILY_CAP) answers 429 before any work.
const e = { ...env(), GENERATE_DAILY_CAP: '0' };
r = await worker.fetch(new Request('https://research.levincap.com/stock-pitch/generate', {
  method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '1.1.1.1' }, body: JSON.stringify({ ticker: 'AAPL' }),
}), e, ctx);
assert.equal(r.status, 429, 'generate over the daily cap'); n++;
console.log(`ok - ${n} model gate checks passed`);
