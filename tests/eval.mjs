// Sorts the 20 test messages on a running site and scores them. Run: node tests/eval.mjs https://your-site
import { CASES, score } from './cases.mjs';
const base = (process.argv[2] ?? '').replace(/\/$/, '');
if (!base) { console.error('Give the site address.'); process.exit(2); }
async function one(x, i) {
  const j = async (path, key) => { const r = await fetch(`${base}/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-order-key': key ?? '' }, body: JSON.stringify(key ? {} : { text: x.t }) }); const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; };
  const { key } = await j('orders');
  const at = Date.now();
  const o = await j('f/sort', key);
  const secs = (Date.now() - at) / 1000;
  await j('f/delete', key);
  return { i: i + 1, by: o.sortedBy, secs, ...score(x, o.draft) };
}
const out = [];
for (let i = 0; i < CASES.length; i += 5) out.push(...await Promise.all(CASES.slice(i, i + 5).map((x, n) => one(x, i + n).catch((e) => ({ i: i + n + 1, by: 'error', secs: 0, right: 0, total: 1, bad: [e.message], unquoted: 0, confirmed: 0 })))));
for (const r of out) console.log(`${String(r.i).padStart(2)}  ${r.right}/${r.total}  ${r.by}  ${r.secs.toFixed(1)}s${r.bad.map((b) => `\n      ${b}`).join('')}`);
const sum = (k) => out.reduce((a, r) => a + r[k], 0);
console.log(`\nLabels as expected: ${sum('right')} of ${sum('total')} (${Math.round((100 * sum('right')) / sum('total'))}%)`);
console.log(`Confirmed points without an exact client quote: ${sum('unquoted')} of ${sum('confirmed')}`);
console.log(`Sorted by AI: ${out.filter((r) => r.by === 'ai').length} of ${out.length}. Slowest: ${Math.max(...out.map((r) => r.secs)).toFixed(1)}s`);
