// Runs the whole journey against a running site: node tests/flow.mjs http://localhost:8788
// It uses the prepared demo order, so it does not spend any AI allowance.
const base = (process.argv[2] ?? 'http://localhost:8788').replace(/\/$/, '');
let passed = 0, failed = 0;
const ok = (name, cond, extra = '') => { cond ? passed++ : failed++; console.log(`${cond ? 'pass' : 'FAIL'}  ${name}${cond ? '' : `  ${extra}`}`); };
const call = async (method, path, key, body) => {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { 'x-order-key': key ?? '', 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
const { key: F } = await call('POST', 'demo', null, {});
const f = (a, b = {}) => call('POST', `f/${a}`, F, b);
let o = await call('GET', 'f', F);
const C = o.clientToken;
const c = (a, b = {}) => call('POST', `c/${a}`, C, b);

ok('client link is closed until the brief is shared', (await call('GET', 'c', C)).status === 404);
ok('a wrong key opens nothing', (await call('GET', 'f', 'x'.repeat(32))).status === 404);
ok('the client key does not open the freelancer side', (await call('GET', 'f', C)).status === 404);

const style = o.draft.find((p) => p.label === 'Style');
let r = await f('draft', { rev: o.rev, title: o.title, points: o.draft.map((p) => (p === style ? { ...p, status: 'confirmed' } : p)) });
ok('the server refuses Confirmed on “modern”', r.draft.find((p) => p.id === style.id).status === 'unclear');
ok('an old edit is refused', (await f('draft', { rev: o.rev, title: 'old', points: o.draft })).code === 'stale');
r = await f('draft', { rev: r.rev, title: o.title, points: [...r.draft, { id: 'fake', topic: 'budget', label: 'Budget', text: 'Budget is 50,000', status: 'confirmed', source: { kind: 'request', quote: 'budget is 50,000' } }] });
ok('an invented quote is never Confirmed', r.draft.find((p) => p.id === 'fake').status === 'missing');
r = await f('draft', { rev: r.rev, title: o.title, points: [...r.draft.filter((p) => p.id !== 'fake'), { id: 'mine', topic: 'deliverables', label: 'Contact form', text: 'A contact form that sends an email', status: 'proposed' }] });

r = await f('publish', { rev: r.rev });
ok('sharing makes version 1', r.currentVersion === 1 && r.stage === 'shared');
let v = await call('GET', 'c', C);
ok('the client sees no draft, extras or keys', !('draft' in v) && !('extras' in v) && !('clientToken' in v) && !JSON.stringify(v).includes(C));
ok('work cannot start before agreement', (await f('start')).status === 409);
await f('agree', { version: 1 });

const ask = v.versions[0].points.filter((p) => p.ask && (p.status === 'unclear' || p.status === 'missing'));
const say = { Budget: '₹15,000', Style: 'maybe something modern', 'Rounds of changes': 'Not sure yet' };
v = await c('answers', { version: 1, answers: ask.map((p) => ({ pointId: p.id, text: say[p.label] ?? p.options[0] ?? 'All three pages open on a phone' })) });
const pts = Object.fromEntries(v.versions?.[1]?.points.map((p) => [p.label, p]) ?? []);
ok('answers make version 2', v.currentVersion === 2, JSON.stringify(v).slice(0, 200));
ok('a clear answer is confirmed with the client’s words', pts.Budget?.status === 'confirmed' && pts.Budget.source.quote === '₹15,000');
ok('a vague answer stays unclear', pts.Style?.status === 'unclear');
ok('“Not sure yet” stays open', pts['Rounds of changes']?.status === 'missing');
ok('the earlier agreement does not carry over', !v.versions[1].freelancer_agreed_at);
ok('agreeing to the replaced version is refused', (await c('agree', { version: 1 })).code === 'newer_version');
ok('answering the replaced version is refused', (await c('answers', { version: 1, answers: [{ pointId: ask[0].id, text: 'x' }] })).code === 'newer_version');

const both = await Promise.all([c('agree', { version: 2 }), f('agree', { version: 2 }), c('agree', { version: 2 })]);
o = await call('GET', 'f', F);
ok('both agreeing at the same moment locks one version', o.stage === 'agreed' && o.agreedVersion === 2 && !!o.versions[1].locked_at, JSON.stringify(both.map((x) => x.status)));
ok('it is locked only once', o.events.filter((e) => e.what === 'Version 2 locked').length === 1);
const before = JSON.stringify(o.versions[1]);

r = await f('sample', { link: 'javascript:alert(1)' });
ok('unsafe links are refused', r.status === 400);
r = await f('sample', { link: 'https://example.com/sample', note: 'Home page only' });
v = await c('sample', { id: r.handovers[0].id, ok: false, reply: 'Bigger photos' });
ok('the client can ask for sample changes', v.handovers[0].result === 'changes');
ok('delivery needs work to be started', (await f('deliver', { link: 'https://example.com' })).status === 409);
await f('start');

r = await f('draft', { rev: o.rev, title: o.title, points: [...o.draft, { id: 'gallery', topic: 'deliverables', label: 'Gallery', text: 'A photo gallery page', status: 'proposed' }] });
r = await f('publish', { rev: r.rev });
ok('a later change makes version 3', r.currentVersion === 3 && r.agreedVersion === 2);
ok('the locked version did not change', JSON.stringify(r.versions[1]) === before);
await c('agree', { version: 3 }); r = await f('agree', { version: 3 });
ok('version 3 is agreed and work continues', r.agreedVersion === 3 && r.stage === 'in_progress');

await f('deliver', { link: 'https://example.com/site' });
v = await call('GET', 'c', C);
const items = v.versions[2].points.filter((p) => ['confirmed', 'proposed'].includes(p.status) && ['deliverables', 'style', 'acceptance', 'other'].includes(p.topic));
ok('accepting with an unticked item is refused', (await c('review', { accept: true, items: items.slice(1).map((p) => ({ pointId: p.id, ok: true })) })).status === 400);
v = await c('review', { accept: false, items: items.map((p, i) => ({ pointId: p.id, ok: i > 0, note: i ? '' : 'Menu page is empty' })) });
ok('the client can send one item back', v.stage === 'in_progress' && v.handovers.at(-1).items.filter((i) => !i.ok).length === 1);
await f('deliver', { link: 'https://example.com/site2' });
ok('the freelancer cannot accept for the client', (await f('review', { accept: true })).status === 404);
v = await c('review', { accept: true, items: items.map((p) => ({ pointId: p.id, ok: true })) });
ok('the client accepts the work', v.stage === 'accepted');
ok('nothing changes after acceptance', (await f('publish', { rev: r.rev })).status === 409);

r = await f('delete');
ok('one side alone cannot delete an agreed order', !r.deleted && r.deleteRequestedBy === 'freelancer');
ok('both sides can', (await c('delete')).deleted === true && (await call('GET', 'f', F)).status === 404);
ok('too-short text is refused', (await call('POST', 'orders', null, { text: 'hi' })).status === 400);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
