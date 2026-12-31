import type { Answer, Handover, ItemCheck, OrderView, Point, Status, Topic, Version } from '../shared/types';
import { NOT_SURE, TOPIC_NAMES, applyAnswer, applyRules, checklist, cleanText, toAsk } from '../shared/rules';
import { basicSort, basicTitle } from '../shared/basic-sort';
import { basicExtra, checkExtra, sortRequest } from './ai';
import { DEMO_REQUEST, demoPoints } from './demo';

export interface Env { DB: D1Database; AI: Ai }
type Role = 'freelancer' | 'client';
interface OrderRow {
  id: string; f_token_hash: string; c_token: string; title: string; request_text: string; sorted_by: OrderView['sortedBy']; stage: OrderView['stage'];
  draft: string; rev: number; current_version: number; agreed_version: number | null; is_demo: number; delete_requested_by: Role | null; created_at: string;
}

/** An error whose message is safe and useful to show to a person. */
class Problem extends Error {
  constructor(public status: number, message: string, public code = 'problem') { super(message); }
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const now = () => new Date().toISOString();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const token = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_');
const newId = () => crypto.randomUUID();
const changed = (r: D1Result) => (r.meta.changes ?? 0) > 0;

async function limit(env: Env, req: Request, what: string, max: number, seconds: number) {
  const slot = Math.floor(Date.now() / 1000 / seconds);
  // The address is hashed, so the database never holds anyone's IP address.
  const k = (await sha(`${what}|${slot}|${req.headers.get('cf-connecting-ip') ?? 'local'}`)).slice(0, 32);
  const [r] = await env.DB.batch<{ n: number }>([
    env.DB.prepare('INSERT INTO hits (k, n, expires) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n').bind(k, (slot + 2) * seconds),
    env.DB.prepare('DELETE FROM hits WHERE expires < ?').bind(Math.floor(Date.now() / 1000)),
  ]);
  if ((r.results[0]?.n ?? 0) > max) throw new Problem(429, 'That is a lot of requests in a short time. Please wait a few minutes and try again.', 'slow_down');
}

async function body(req: Request): Promise<any> {
  const raw = await req.text();
  if (raw.length > 100_000) throw new Problem(413, 'That is too much text to send at once.');
  try { const v = raw ? JSON.parse(raw) : {}; return v && typeof v === 'object' ? v : {}; } catch { throw new Problem(400, 'The request could not be read.'); }
}

function safeLink(v: unknown): string {
  const s = cleanText(v, 1000);
  try { const u = new URL(s); if (u.protocol === 'https:' || u.protocol === 'http:') return u.href; } catch { /* handled below */ }
  throw new Problem(400, 'Please paste a full link that starts with https://');
}

async function load(env: Env, req: Request, role: Role): Promise<OrderRow> {
  const t = req.headers.get('x-order-key') ?? '';
  const row = t.length < 20 || t.length > 64 ? null : role === 'freelancer'
    ? await env.DB.prepare('SELECT * FROM orders WHERE f_token_hash = ?').bind(await sha(t)).first<OrderRow>()
    : await env.DB.prepare('SELECT * FROM orders WHERE c_token = ? AND current_version > 0').bind(t).first<OrderRow>();
  if (!row) throw new Problem(404, 'This link does not open anything. It may be incomplete, or the order may have been deleted.', 'not_found');
  return row;
}

const readVersion = (v: any): Version => ({ ...v, points: JSON.parse(v.points) });
const getVersion = async (env: Env, id: string, n: number) => {
  const v = await env.DB.prepare('SELECT * FROM versions WHERE order_id = ? AND n = ?').bind(id, n).first();
  if (!v) throw new Problem(404, 'That version was not found.');
  return readVersion(v);
};
const getAnswers = async (env: Env, id: string) => (await env.DB.prepare('SELECT id, version, point_id, question, answer, created_at FROM answers WHERE order_id = ? ORDER BY created_at, rowid').bind(id).all<Answer>()).results;

async function view(env: Env, id: string, role: Role): Promise<OrderView> {
  const [o, v, a, e, h, x] = await env.DB.batch<any>([
    env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id),
    env.DB.prepare('SELECT * FROM versions WHERE order_id = ? ORDER BY n').bind(id),
    env.DB.prepare('SELECT id, version, point_id, question, answer, created_at FROM answers WHERE order_id = ? ORDER BY created_at, rowid').bind(id),
    env.DB.prepare('SELECT id, who, what, detail, created_at FROM events WHERE order_id = ? ORDER BY id').bind(id),
    env.DB.prepare('SELECT * FROM handovers WHERE order_id = ? ORDER BY created_at, rowid').bind(id),
    env.DB.prepare('SELECT * FROM extras WHERE order_id = ? ORDER BY created_at, rowid').bind(id),
  ]);
  const r = o.results[0] as OrderRow | undefined;
  if (!r) throw new Problem(404, 'This order was deleted.', 'not_found');
  const common: OrderView = {
    role, title: r.title, request: r.request_text, sortedBy: r.sorted_by, stage: r.stage, isDemo: !!r.is_demo, currentVersion: r.current_version,
    agreedVersion: r.agreed_version, deleteRequestedBy: r.delete_requested_by, createdAt: r.created_at, versions: v.results.map(readVersion),
    answers: a.results, events: e.results, handovers: h.results.map((i: any): Handover => ({ ...i, items: JSON.parse(i.items) })),
  };
  if (role === 'freelancer') return { ...common, draft: JSON.parse(r.draft), rev: r.rev, clientToken: r.c_token, extras: x.results };
  // The client sees the title that was shared with them, not one still being edited.
  return { ...common, title: common.versions[common.versions.length - 1]?.title ?? r.title };
}

const event = (env: Env, id: string, who: string, what: string, detail = '') =>
  env.DB.prepare('INSERT INTO events (order_id, who, what, detail, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, who, what, detail, now());

async function create(env: Env, text: string, demo: boolean) {
  const key = token(), id = newId();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO orders (id, f_token_hash, c_token, title, request_text, draft, sorted_by, is_demo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, await sha(key), token(), demo ? 'Bakery website' : basicTitle(text), text, JSON.stringify(demo ? demoPoints() : []), demo ? 'demo' : 'none', demo ? 1 : 0, now()),
    event(env, id, 'freelancer', 'Pasted the client’s message'),
  ]);
  return { key, id };
}

/** Rebuilds points from what the browser sent, keeping only known fields, then runs every rule again. */
function readDraft(raw: unknown, o: OrderRow, answers: Answer[]): Point[] {
  if (!Array.isArray(raw) || raw.length > 40) throw new Problem(400, 'A brief can have up to 40 points.');
  const old = new Map((JSON.parse(o.draft) as Point[]).map((p) => [p.id, p]));
  const points = raw.map((p: any): Point => {
    const label = cleanText(p?.label, 60);
    if (!label) throw new Problem(400, 'Every point needs a short name.');
    const id = /^[\w-]{1,40}$/.test(p.id) ? p.id : newId();
    const status: Status = ['confirmed', 'unclear', 'missing', 'proposed'].includes(p.status) ? p.status : 'unclear';
    const text = cleanText(p.text, 500);
    if (status !== 'missing' && !text) throw new Problem(400, `“${label}” needs a description.`);
    const was = old.get(id);
    const src = p.source && (p.source.kind === 'request' || p.source.kind === 'answer') ? { kind: p.source.kind, quote: cleanText(p.source.quote, 1000), answerId: cleanText(p.source.answerId, 40) || undefined } : null;
    return {
      id, topic: (p.topic in TOPIC_NAMES ? p.topic : 'other') as Topic, label, text, status, source: src, question: cleanText(p.question, 300),
      options: (Array.isArray(p.options) ? p.options : []).map((x: unknown) => cleanText(x, 80)).filter((x: string) => x && x !== NOT_SURE).slice(0, 5),
      ask: p.ask !== false, flags: [], edited: status !== 'missing' && status !== 'proposed' && (!was || was.edited || was.text !== text || was.label !== label),
    };
  });
  return applyRules(points, o.request_text, answers);
}

const fingerprint = (title: string, points: Point[]) => sha(JSON.stringify([title, points]));

async function agree(env: Env, o: OrderRow, role: Role, n: unknown) {
  if (n !== o.current_version) throw new Problem(409, `A newer version of this brief exists (version ${o.current_version}). Please read it before agreeing.`, 'newer_version');
  if (o.stage === 'delivered' || o.stage === 'accepted') throw new Problem(409, 'The brief cannot change while a delivery is being checked.');
  const col = role === 'freelancer' ? 'freelancer_agreed_at' : 'client_agreed_at';
  const t = now();
  const live = 'AND n = (SELECT current_version FROM orders WHERE id = ?1)';
  // One transaction. Each step repeats the version check, so an agreement can never land on a version that was just replaced.
  const [mine, lock] = await env.DB.batch([
    env.DB.prepare(`UPDATE versions SET ${col} = ?3 WHERE order_id = ?1 AND n = ?2 AND ${col} IS NULL AND locked_at IS NULL ${live}`).bind(o.id, n, t),
    env.DB.prepare(`UPDATE versions SET locked_at = ?3 WHERE order_id = ?1 AND n = ?2 AND locked_at IS NULL AND freelancer_agreed_at IS NOT NULL AND client_agreed_at IS NOT NULL ${live}`).bind(o.id, n, t),
    env.DB.prepare(`UPDATE orders SET agreed_version = ?2, stage = CASE WHEN stage IN ('draft', 'shared') THEN 'agreed' ELSE stage END
      WHERE id = ?1 AND current_version = ?2 AND EXISTS (SELECT 1 FROM versions WHERE order_id = ?1 AND n = ?2 AND locked_at IS NOT NULL)`).bind(o.id, n),
  ]);
  if (!changed(mine)) {
    const v = await getVersion(env, o.id, Number(n));
    const fresh = await env.DB.prepare('SELECT current_version FROM orders WHERE id = ?').bind(o.id).first<number>('current_version');
    if (fresh !== n) throw new Problem(409, `A newer version of this brief exists (version ${fresh}). Please read it before agreeing.`, 'newer_version');
    if (v[col]) return; // a double tap is harmless
    throw new Problem(409, 'This version could not be agreed. Please reload the page.');
  }
  await env.DB.batch([event(env, o.id, role, `Agreed to version ${n}`), ...(changed(lock) ? [event(env, o.id, 'system', `Version ${n} locked`, 'Both sides agreed to the same version.')] : [])]);
}

async function freelancer(env: Env, req: Request, action: string, o: OrderRow, b: any) {
  const editable = () => { if (o.stage === 'delivered' || o.stage === 'accepted') throw new Problem(409, 'The brief cannot change while a delivery is being checked or after it is accepted.'); };
  switch (action) {
    case 'sort': {
      if (o.current_version > 0) throw new Problem(409, 'This brief was already shared, so it cannot be sorted again.');
      await limit(env, req, 'ai', 40, 3600);
      let title = basicTitle(o.request_text), points: Point[], by: 'ai' | 'rules' = 'ai';
      try {
        const r = await sortRequest(env.AI, o.request_text);
        points = r.points; title = r.title || title;
      } catch (e) {
        console.error('AI sort failed:', e instanceof Error ? e.message.slice(0, 200) : 'unknown');
        by = 'rules'; points = basicSort(o.request_text);
      }
      const r = await env.DB.prepare('UPDATE orders SET draft = ?, title = ?, sorted_by = ?, rev = rev + 1 WHERE id = ? AND rev = ? AND current_version = 0').bind(JSON.stringify(points), title, by, o.id, o.rev).run();
      if (!changed(r)) throw new Problem(409, 'The brief changed while it was being sorted. Your changes were kept.', 'stale');
      return;
    }
    case 'draft': {
      editable();
      const points = readDraft(b.points, o, await getAnswers(env, o.id));
      const title = cleanText(b.title, 80) || o.title;
      const r = await env.DB.prepare("UPDATE orders SET draft = ?, title = ?, rev = rev + 1 WHERE id = ? AND rev = ? AND stage NOT IN ('delivered', 'accepted')").bind(JSON.stringify(points), title, o.id, b.rev ?? -1).run();
      if (!changed(r)) throw new Problem(409, 'The brief was updated somewhere else, for example by the client’s answers. The latest version is now shown. Please make your change again.', 'stale');
      return;
    }
    case 'publish': {
      editable();
      if (b.rev !== o.rev) throw new Problem(409, 'The brief was updated somewhere else. Please check it again before sharing.', 'stale');
      const points = applyRules(JSON.parse(o.draft), o.request_text, await getAnswers(env, o.id));
      const print = await fingerprint(o.title, points);
      const n = o.current_version + 1;
      if (o.current_version > 0 && (await getVersion(env, o.id, o.current_version)).fingerprint === print) throw new Problem(409, 'Nothing has changed since the last version you shared.');
      const [ins] = await env.DB.batch([
        env.DB.prepare(`INSERT INTO versions (order_id, n, title, points, fingerprint, made_by, created_at)
          SELECT id, ?2, title, ?3, ?4, 'freelancer', ?5 FROM orders WHERE id = ?1 AND rev = ?6 AND current_version = ?2 - 1`).bind(o.id, n, JSON.stringify(points), print, now(), o.rev),
        env.DB.prepare(`UPDATE orders SET current_version = ?2, draft = ?3, rev = rev + 1, stage = CASE stage WHEN 'draft' THEN 'shared' ELSE stage END WHERE id = ?1 AND rev = ?4 AND current_version = ?2 - 1`).bind(o.id, n, JSON.stringify(points), o.rev),
      ]);
      if (!changed(ins)) throw new Problem(409, 'The brief was updated somewhere else. Please check it again before sharing.', 'stale');
      await event(env, o.id, 'freelancer', `Shared version ${n}`).run();
      return;
    }
    case 'agree': return agree(env, o, 'freelancer', b.version);
    case 'start': {
      const r = await env.DB.prepare("UPDATE orders SET stage = 'in_progress' WHERE id = ? AND stage = 'agreed'").bind(o.id).run();
      if (!changed(r)) throw new Problem(409, 'Work can start once both sides have agreed to the brief.');
      await event(env, o.id, 'freelancer', 'Started the work').run();
      return;
    }
    case 'sample': {
      if (o.stage !== 'agreed' && o.stage !== 'in_progress') throw new Problem(409, 'A sample can be shared after the brief is agreed and before delivery.');
      if (await env.DB.prepare("SELECT 1 FROM handovers WHERE order_id = ? AND kind = 'sample' AND result IS NULL").bind(o.id).first()) throw new Problem(409, 'The client has not replied to the last sample yet.');
      await env.DB.batch([
        env.DB.prepare("INSERT INTO handovers (id, order_id, kind, link, note, created_at) VALUES (?, ?, 'sample', ?, ?, ?)").bind(newId(), o.id, safeLink(b.link), cleanText(b.note, 500), now()),
        event(env, o.id, 'freelancer', 'Shared a sample'),
      ]);
      return;
    }
    case 'deliver': {
      const link = safeLink(b.link), t = now();
      const [r] = await env.DB.batch([
        env.DB.prepare(`INSERT INTO handovers (id, order_id, kind, link, note, created_at) SELECT ?, id, 'delivery', ?, ?, ? FROM orders WHERE id = ? AND stage = 'in_progress'`).bind(newId(), link, cleanText(b.note, 500), t, o.id),
        env.DB.prepare("UPDATE orders SET stage = 'delivered' WHERE id = ? AND stage = 'in_progress'").bind(o.id),
      ]);
      if (!changed(r)) throw new Problem(409, 'Mark the work as in progress before you deliver it.');
      await event(env, o.id, 'freelancer', 'Delivered the work', link).run();
      return;
    }
    case 'extra': {
      if (!o.agreed_version) throw new Problem(409, 'Extra work can be checked once a brief is agreed.');
      const text = cleanText(b.text, 2000);
      if (text.length < 5) throw new Problem(400, 'Paste the client’s new request first.');
      await limit(env, req, 'ai', 40, 3600);
      const agreed = (await getVersion(env, o.id, o.agreed_version)).points;
      let by = 'ai', r;
      try { r = await checkExtra(env.AI, text, agreed); } catch (e) {
        console.error('AI extra check failed:', e instanceof Error ? e.message.slice(0, 200) : 'unknown');
        by = 'rules'; r = basicExtra(text, agreed);
      }
      await env.DB.prepare('INSERT INTO extras (id, order_id, text, suggestion, point_id, reason, checked_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(newId(), o.id, text, r.suggestion, r.pointId, r.reason, by, now()).run();
      return;
    }
    case 'decide': {
      if (b.decision !== 'in' && b.decision !== 'extra') throw new Problem(400, 'Choose “in the brief” or “extra”.');
      const r = await env.DB.prepare('UPDATE extras SET decision = ? WHERE id = ? AND order_id = ? AND decision IS NULL').bind(b.decision, cleanText(b.id, 40), o.id).run();
      if (!changed(r)) throw new Problem(409, 'This request was already decided.');
      await event(env, o.id, 'freelancer', b.decision === 'extra' ? 'Marked a new request as extra work' : 'Marked a new request as already in the brief').run();
      return;
    }
  }
  throw new Problem(404, 'Unknown action.');
}

async function client(env: Env, action: string, o: OrderRow, b: any) {
  switch (action) {
    case 'answers': {
      if (o.stage === 'delivered' || o.stage === 'accepted') throw new Problem(409, 'The brief cannot change while a delivery is being checked.');
      if (b.version !== o.current_version) throw new Problem(409, 'The freelancer just shared a newer version. Please check the questions again.', 'newer_version');
      const cur = await getVersion(env, o.id, o.current_version);
      if (cur.locked_at) throw new Problem(409, 'This version is already agreed.');
      const open = new Map(toAsk(cur.points).map((p) => [p.id, p]));
      const t = now();
      const given = new Map<string, Answer>();
      for (const a of (Array.isArray(b.answers) ? b.answers : []).slice(0, 40)) {
        const p = open.get(a?.pointId), answer = cleanText(a?.text, 500);
        if (p && answer) given.set(p.id, { id: newId(), version: cur.n, point_id: p.id, question: p.question, answer, created_at: t });
      }
      if (!given.size) throw new Problem(400, 'Please answer at least one question.');
      const points = cur.points.map((p) => (given.has(p.id) ? applyAnswer(p, given.get(p.id)!) : p));
      const print = await fingerprint(cur.title, points);
      const n = cur.n + 1;
      // The freelancer may be editing their draft at the same time. Try again with the fresh draft if so.
      for (let i = 0; i < 4; i++) {
        const f = (await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(o.id).first<OrderRow>())!;
        if (f.current_version !== cur.n) break;
        const draft = (JSON.parse(f.draft) as Point[]).map((p) => (given.has(p.id) && (p.status === 'unclear' || p.status === 'missing') ? applyAnswer(p, given.get(p.id)!) : p));
        const won = '(SELECT 1 FROM orders WHERE id = ?1 AND rev = ?2 + 1 AND current_version = ?3)';
        const [up] = await env.DB.batch([
          env.DB.prepare('UPDATE orders SET current_version = ?3, rev = rev + 1, draft = ?4 WHERE id = ?1 AND rev = ?2 AND current_version = ?3 - 1').bind(o.id, f.rev, n, JSON.stringify(draft)),
          env.DB.prepare(`INSERT INTO versions (order_id, n, title, points, fingerprint, made_by, created_at) SELECT ?1, ?3, ?4, ?5, ?6, 'client', ?7 WHERE EXISTS ${won} AND NOT EXISTS (SELECT 1 FROM versions WHERE order_id = ?1 AND n = ?3)`)
            .bind(o.id, f.rev, n, cur.title, JSON.stringify(points), print, t),
        ]);
        if (!changed(up)) continue;
        await env.DB.batch([
          ...[...given.values()].map((a) => env.DB.prepare('INSERT INTO answers (id, order_id, version, point_id, question, answer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(a.id, o.id, a.version, a.point_id, a.question, a.answer, t)),
          event(env, o.id, 'client', `Answered ${given.size} ${given.size === 1 ? 'question' : 'questions'}`, `This made version ${n}.`),
        ]);
        return;
      }
      throw new Problem(409, 'The brief changed while you were answering. Please check the questions again.', 'newer_version');
    }
    case 'agree': return agree(env, o, 'client', b.version);
    case 'change': {
      const text = cleanText(b.text, 1000);
      if (text.length < 3) throw new Problem(400, 'Please write what should change.');
      if (o.stage === 'delivered' || o.stage === 'accepted') throw new Problem(409, 'The brief cannot change at this stage.');
      await event(env, o.id, 'client', `Asked for a change to version ${o.current_version}`, text).run();
      return;
    }
    case 'sample': {
      const ok = b.ok === true, reply = cleanText(b.reply, 1000);
      if (!ok && !reply) throw new Problem(400, 'Please write what should change.');
      const r = await env.DB.prepare("UPDATE handovers SET result = ?, reply = ?, replied_at = ? WHERE id = ? AND order_id = ? AND kind = 'sample' AND result IS NULL").bind(ok ? 'approved' : 'changes', reply, now(), cleanText(b.id, 40), o.id).run();
      if (!changed(r)) throw new Problem(409, 'You already replied to this sample.');
      await event(env, o.id, 'client', ok ? 'Approved the sample' : 'Asked for changes to the sample', reply).run();
      return;
    }
    case 'review': {
      if (o.stage !== 'delivered' || !o.agreed_version) throw new Problem(409, 'There is no delivery waiting for you to check.');
      const need = checklist((await getVersion(env, o.id, o.agreed_version)).points);
      const got = new Map((Array.isArray(b.items) ? b.items : []).map((i: any) => [i?.pointId, i]));
      const items: ItemCheck[] = need.map((p) => { const i: any = got.get(p.id); return { pointId: p.id, ok: i?.ok === true, note: cleanText(i?.note, 500) }; });
      const reply = cleanText(b.reply, 1000);
      const accept = b.accept === true;
      if (accept && items.some((i) => !i.ok)) throw new Problem(400, 'Tick every item before you accept, or send back what is not done.');
      if (!accept && !reply && !items.some((i) => !i.ok && i.note)) throw new Problem(400, 'Please write what is not done yet.');
      const t = now();
      const [r] = await env.DB.batch([
        env.DB.prepare("UPDATE handovers SET result = ?, reply = ?, items = ?, replied_at = ? WHERE order_id = ? AND kind = 'delivery' AND result IS NULL").bind(accept ? 'approved' : 'changes', reply, JSON.stringify(items), t, o.id),
        env.DB.prepare("UPDATE orders SET stage = ? WHERE id = ? AND stage = 'delivered'").bind(accept ? 'accepted' : 'in_progress', o.id),
      ]);
      if (!changed(r)) throw new Problem(409, 'This delivery was already answered.');
      await event(env, o.id, 'client', accept ? 'Accepted the work' : 'Sent the work back', reply).run();
      return;
    }
  }
  throw new Problem(404, 'Unknown action.');
}

/** Before agreement the freelancer can delete. After it, one side asks and the other confirms. */
async function remove(env: Env, o: OrderRow, role: Role, b: any): Promise<boolean> {
  if (b.cancel === true) {
    await env.DB.prepare('UPDATE orders SET delete_requested_by = NULL WHERE id = ?').bind(o.id).run();
    return false;
  }
  if (!o.agreed_version && role === 'client') throw new Problem(403, 'Only the freelancer can delete a brief that is not agreed yet.');
  if (!o.agreed_version || (o.delete_requested_by && o.delete_requested_by !== role)) {
    await env.DB.batch(['versions', 'answers', 'events', 'handovers', 'extras'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE order_id = ?`).bind(o.id)).concat(env.DB.prepare('DELETE FROM orders WHERE id = ?').bind(o.id)));
    return true;
  }
  await env.DB.batch([env.DB.prepare('UPDATE orders SET delete_requested_by = ? WHERE id = ?').bind(role, o.id), event(env, o.id, role, 'Asked to delete this order')]);
  return false;
}

export async function handle(req: Request, env: Env): Promise<Response> {
  try {
    const [, , area, action] = new URL(req.url).pathname.split('/');
    if (req.method === 'POST' && area === 'orders') {
      await limit(env, req, 'new', 40, 3600);
      const b = await body(req);
      const text = typeof b.text === 'string' ? b.text : '';
      if (text.trim().length < 15) throw new Problem(400, 'Please paste the client’s full message. This one is too short to sort.');
      if (text.length > 6000) throw new Problem(400, 'Please keep the message under 6,000 characters.');
      return json({ key: (await create(env, text, false)).key }, 201);
    }
    if (req.method === 'POST' && area === 'demo') {
      await limit(env, req, 'new', 40, 3600);
      return json({ key: (await create(env, DEMO_REQUEST, true)).key }, 201);
    }
    if (area === 'f' || area === 'c') {
      const role: Role = area === 'f' ? 'freelancer' : 'client';
      const o = await load(env, req, role);
      if (req.method === 'GET' && !action) return json(await view(env, o.id, role));
      if (req.method === 'POST' && action) {
        await limit(env, req, 'write', 300, 600);
        const b = await body(req);
        if (action === 'delete') { if (await remove(env, o, role, b)) return json({ deleted: true }); }
        else if (role === 'freelancer') await freelancer(env, req, action, o, b);
        else await client(env, action, o, b);
        return json(await view(env, o.id, role));
      }
    }
    throw new Problem(404, 'Not found.');
  } catch (e) {
    if (e instanceof Problem) return json({ error: e.message, code: e.code }, e.status);
    console.error('Unexpected error:', e instanceof Error ? e.message : e);
    return json({ error: 'Something went wrong on our side. Your work up to the last save is safe. Please try again.', code: 'server' }, 500);
  }
}
