import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { OrderView, Point, Status, Topic } from '../shared/types';
import { TOPIC_NAMES, byImportance, checklist, checkPoint, isOpen, toAsk } from '../shared/rules';
import { forget, remember } from './api';
import { Brief, Copy, DeleteOrder, Evidence, Gone, History, Notice, Original, STATUS, Shell, Track, WorkLink, topicName, useOrder, when } from './ui';

type Run = (action: string, body?: unknown) => Promise<boolean>;
type Tab = 'brief' | 'questions' | 'agree' | 'history';

export function Order({ k }: { k: string }) {
  const { order, error, busy, gone, run, clearError, refresh } = useOrder('f', k);
  const [tab, setTab] = useState<Tab | null>(null);
  const sorting = useRef(false);
  useEffect(() => { if (order) remember({ key: k, title: order.title, at: order.createdAt }); }, [k, order?.title]);
  useEffect(() => { if (gone) forget(k); }, [gone, k]);
  useEffect(() => { if (order?.sortedBy === 'none' && !sorting.current) { sorting.current = true; run('sort'); } }, [order?.sortedBy, run]);
  if (gone) return <Gone />;
  if (!order) return <Shell>{error ? <div className="empty"><Notice kind="error">{error.message}</Notice><button className="btn" onClick={() => { clearError(); refresh().catch(() => {}); }}>Try again</button></div> : <p className="loading">Opening your order…</p>}</Shell>;
  if (order.sortedBy === 'none') return (
    <Shell><div className="sorting">
      <h1>{error ? 'The message is saved, but not sorted yet' : 'Reading the message'}</h1>
      {error ? <><Notice kind="error">{error.message}</Notice><button className="btn primary" onClick={() => run('sort')}>Try again</button></> : <><div className="bar" role="progressbar" aria-label="Sorting" /><p>This usually takes about 10 seconds. The AI suggests how to sort it, then fixed rules check every quote against the original.</p></>}
      <Original text={order.request} points={[]} />
    </div></Shell>
  );

  const draft = order.draft!;
  const cur = order.versions.find((v) => v.n === order.currentVersion);
  const same = cur && cur.title === order.title && JSON.stringify(cur.points.map(strip)) === JSON.stringify(draft.map(strip));
  const shown: Tab = tab ?? (order.stage === 'draft' ? 'brief' : 'agree');
  const save = (points: Point[], title = order.title) => run('draft', { rev: order.rev, title, points });
  const link = `${location.origin}/client#${order.clientToken}`;
  const locked = order.stage === 'delivered' || order.stage === 'accepted';
  const tabs: [Tab, string][] = [['brief', 'Brief'], ['questions', `Questions (${toAsk(draft).length})`], ['agree', order.agreedVersion ? 'Order' : 'Share and agree'], ['history', 'History']];

  return (
    <Shell right={order.isDemo && order.currentVersion > 0 ? <a className="btn small" href={link} target="_blank" rel="noopener">Open the client’s side</a> : undefined}>
      {order.isDemo && <Notice><strong>This is a demo order.</strong> You are the freelancer here. Share the brief, then open the client’s side in a new tab and answer as the client.</Notice>}
      <Title value={order.title} disabled={locked} onSave={(t) => save(draft, t)} />
      <Track stage={order.stage} />
      <NextStep order={order} same={!!same} go={setTab} />
      {error && <Notice kind="error">{error.message} <button className="link" onClick={clearError}>Dismiss</button></Notice>}
      <nav className="tabs" aria-label="Order sections">{tabs.map(([id, name]) => <button key={id} aria-current={shown === id ? 'page' : undefined} onClick={() => setTab(id)}>{name}</button>)}</nav>
      {shown === 'brief' && <BriefTab order={order} save={save} run={run} busy={busy} locked={locked} next={() => setTab('questions')} />}
      {shown === 'questions' && <Questions order={order} save={save} busy={busy} locked={locked} next={() => setTab('agree')} />}
      {shown === 'agree' && <Agree order={order} run={run} busy={busy} link={link} same={!!same} save={save} go={setTab} />}
      {shown === 'history' && <><History order={order} side="f" /><DeleteOrder order={order} run={run} busy={busy} /></>}
    </Shell>
  );
}
const strip = ({ flags: _f, ...p }: Point) => p;

function Title({ value, onSave, disabled }: { value: string; onSave: (t: string) => Promise<boolean>; disabled: boolean }) {
  const [edit, setEdit] = useState<string | null>(null);
  if (edit === null) return <div className="title"><h1>{value}</h1>{!disabled && <button className="link" onClick={() => setEdit(value)}>Rename</button>}</div>;
  return <form className="title" onSubmit={async (e) => { e.preventDefault(); if (!edit.trim() || edit.trim() === value || (await onSave(edit.trim()))) setEdit(null); }}><input aria-label="Order name" autoFocus maxLength={80} value={edit} onChange={(e) => setEdit(e.target.value)} /><button className="btn">Save name</button></form>;
}

function NextStep({ order, same, go }: { order: OrderView; same: boolean; go: (t: Tab) => void }) {
  const cur = order.versions.find((v) => v.n === order.currentVersion);
  const last = order.handovers.filter((h) => h.kind === 'delivery').at(-1);
  const open = toAsk(order.draft!).length;
  const change = [...order.events].reverse().find((e) => e.what === `Asked for a change to version ${order.currentVersion}`);
  let head = '', text = '', to: [Tab, string] | null = null;
  if (order.stage === 'draft') { head = 'Next: check the sorting'; text = `Read each point beside the original words and fix anything that is wrong. ${open} ${open === 1 ? 'question is' : 'questions are'} ready for your client.`; }
  else if (order.stage === 'accepted') { head = 'The client accepted the work'; text = 'This order is complete. The agreed version and its history stay here.'; }
  else if (order.stage === 'delivered') { head = 'Waiting for the client'; text = `You delivered on ${last ? when(last.created_at) : ''}. Only the client can accept. Silence never counts as yes.`; }
  else if (!same) { head = 'You have changes the client has not seen'; text = `They still see version ${order.currentVersion}. Share a new version when you are ready.`; to = ['agree', 'Share the changes']; }
  else if (cur && !cur.locked_at) {
    if (change) { head = 'The client asked for a change'; text = `“${change.detail}”`; to = ['brief', 'Edit the brief']; }
    else if (cur.client_agreed_at) { head = `The client agreed to version ${cur.n}`; text = 'Agree to the same version to lock it.'; to = ['agree', 'Review and agree']; }
    else if (cur.made_by === 'client') { head = 'The client answered'; text = `Their answers made version ${cur.n}. Check it, then agree.`; to = ['agree', 'Review and agree']; }
    else { head = `Waiting for the client on version ${cur.n}`; text = 'Send them the link. This page updates by itself when they answer.'; to = ['agree', 'Get the link']; }
  } else if (order.stage === 'agreed') { head = 'Agreed and locked'; text = 'Start the work when you are ready.'; to = ['agree', 'Go to the order']; }
  else { head = last?.result === 'changes' ? 'The client sent the work back' : 'Work in progress'; text = last?.result === 'changes' ? 'See which items are not done, then deliver again.' : 'Deliver with a link when it is done.'; to = ['agree', 'Go to the order']; }
  return <section className="next" aria-live="polite"><div><h2>{head}</h2><p>{text}</p></div>{to && <button className="btn" onClick={() => go(to![0])}>{to[1]}</button>}</section>;
}

function BriefTab({ order, save, run, busy, locked, next }: { order: OrderView; save: (p: Point[]) => Promise<boolean>; run: Run; busy: string; locked: boolean; next: () => void }) {
  const draft = order.draft!;
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const required = (p: Point) => p.id.startsWith('need-');
  const groups: Status[] = ['confirmed', 'unclear', 'missing', 'proposed'];
  const put = (p: Point) => save(draft.map((x) => (x.id === p.id ? p : x)));
  return (
    <>
      {order.sortedBy === 'rules' && order.currentVersion === 0 && <Notice kind="warn"><strong>The AI was not available, so basic rules sorted this message.</strong> They only copy the client’s own sentences. Please check each point, or <button className="link" disabled={!!busy} onClick={() => run('sort')}>{busy === 'sort' ? 'trying again…' : 'try the AI again'}</button>. Trying again replaces your edits.</Notice>}
      <div className="split">
        <aside><h2>Original message</h2><Original text={order.request} points={draft} /><p className="hint">Kept exactly as written. Underlined parts are quoted in the brief.</p></aside>
        <div className="groups">
          {groups.map((g) => {
            const ps = draft.filter((p) => p.status === g).sort(byImportance);
            if (!ps.length && g === 'proposed') return null;
            return (
              <section key={g} className={`group ${g}`} aria-labelledby={`g-${g}`}>
                <h2 id={`g-${g}`}><span className="tick" aria-hidden="true">{STATUS[g].mark}</span>{g === 'proposed' ? 'Your suggestions' : STATUS[g].name} <span className="count">{ps.length}</span></h2>
                {!ps.length && <p className="quiet">{g === 'confirmed' ? 'The client has not clearly settled anything yet.' : 'Nothing here.'}</p>}
                {ps.map((p) => (
                  <article key={p.id} id={`pt-${p.id}`} className="point">
                    {editing === p.id ? <Editor order={order} p={p} busy={!!busy} onCancel={() => setEditing(null)} onSave={async (n) => { if (await put(n)) setEditing(null); }}
                      onRemove={required(p) && p.status === 'missing' ? undefined : async () => { if (await save(draft.filter((x) => x.id !== p.id))) setEditing(null); }} /> : <>
                      <div className="ptop"><div><span className="topic">{topicName(p)}</span><h3>{p.label}</h3></div>{!locked && <button className="link" onClick={() => setEditing(p.id)} aria-label={`Edit ${p.label}`}>Edit</button>}</div>
                      {p.text && p.text !== p.label && p.text !== p.source?.quote && <p>{p.text}</p>}
                      <Evidence p={p} side="f" />
                      {p.flags.map((f) => <p key={f} className="flag">{f}</p>)}
                      {isOpen(p) && !p.source && <p className="quiet">The client did not mention this.</p>}
                    </>}
                  </article>
                ))}
              </section>
            );
          })}
          {!locked && (adding ? <div className="point"><Editor order={order} busy={!!busy} p={{ id: `f${Date.now()}`, topic: 'deliverables', label: '', text: '', status: 'proposed', source: null, question: '', options: [], ask: true, flags: [], edited: false }} onCancel={() => setAdding(false)} onSave={async (n) => { if (await save([...draft, n])) setAdding(false); }} /></div> : <button className="btn" onClick={() => setAdding(true)}>Add a point</button>)}
          <section className="group"><h2>Deliverables checklist</h2><p className="quiet">Built only from confirmed points{order.agreedVersion ? ' and suggestions' : ''}. The client checks the work against it.</p>
            <ul className="lines">{draft.filter((p) => p.topic === 'deliverables').map((p) => <li key={p.id}><span className="tick" aria-hidden="true">{p.status === 'confirmed' ? '☐' : '·'}</span><div>{p.status === 'confirmed' ? p.text : <>{p.label}: <span className="quiet">{p.status === 'proposed' ? 'your suggestion, needs the client’s agreement' : 'to be confirmed'}</span></>}</div></li>)}</ul>
            <div className="row"><Copy label="Copy the brief" text={briefText(order.title, draft)} />{order.stage === 'draft' && <button className="btn primary" onClick={next}>Next: check the questions</button>}</div></section>
        </div>
      </div>
    </>
  );
}

function Editor({ order, p, onSave, onCancel, onRemove, busy }: { order: OrderView; p: Point; onSave: (p: Point) => void; onCancel: () => void; onRemove?: () => void; busy: boolean }) {
  const [v, set] = useState(p);
  const [quote, setQuote] = useState(p.source?.kind === 'request' ? p.source.quote : '');
  const [options, setOptions] = useState(p.options.join('\n'));
  const fromAnswer = p.source?.kind === 'answer';
  const up = (o: Partial<Point>) => set({ ...v, ...o });
  const next: Point = { ...v, label: v.label.trim(), text: v.text.trim(), source: fromAnswer ? p.source : quote.trim() ? { kind: 'request', quote } : null, options: options.split('\n').map((x) => x.trim()).filter(Boolean) };
  const result = checkPoint(next, order.request, order.answers);
  const blocked = result.status !== v.status ? (v.status === 'confirmed' && result.status === 'unclear' ? result.flags[0].replace('Moved to Unclear: ', 'This cannot be Confirmed: ') : 'Copy the client’s exact words into the quote box, or choose “My suggestion”.') : '';
  const open = v.status === 'unclear' || v.status === 'missing';
  return (
    <form className="editor" onSubmit={(e: FormEvent) => { e.preventDefault(); if (!blocked) onSave(next); }}>
      <div className="two">
        <label>Name<input required maxLength={60} value={v.label} onChange={(e) => up({ label: e.target.value })} /></label>
        <label>Topic<select value={v.topic} onChange={(e) => up({ topic: e.target.value as Topic })}>{Object.entries(TOPIC_NAMES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
      </div>
      <label>Label<select value={v.status} onChange={(e) => up({ status: e.target.value as Status, ask: true })}><option value="confirmed">Confirmed</option><option value="unclear">Unclear</option><option value="missing">Missing</option><option value="proposed">My suggestion</option></select></label>
      {v.status !== 'missing' && <label>What the brief says<textarea required rows={2} maxLength={500} value={v.text} onChange={(e) => up({ text: e.target.value })} /></label>}
      {(v.status === 'confirmed' || v.status === 'unclear') && (fromAnswer ? <p className="src">Quoted from the client’s answer: <q>{p.source!.quote}</q></p> : <label>The client’s exact words<textarea rows={2} value={quote} onChange={(e) => setQuote(e.target.value)} /></label>)}
      {open && <><label>Question for the client<textarea rows={2} required maxLength={300} value={v.question} onChange={(e) => up({ question: e.target.value })} /></label>
        <label>Quick answers, one per line (optional)<textarea rows={3} value={options} onChange={(e) => setOptions(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={v.ask} onChange={(e) => up({ ask: e.target.checked })} />Ask the client this</label></>}
      {blocked && <Notice kind="warn">{blocked}</Notice>}
      <div className="row"><button className="btn primary" disabled={busy || !!blocked}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="btn" onClick={onCancel}>Cancel</button>{onRemove && <button type="button" className="link bad" onClick={onRemove}>Remove</button>}</div>
    </form>
  );
}

const questionText = (qs: Point[]) => `Hi! Before I start, a few quick questions so I get this right:\n\n${qs.map((q, i) => `${i + 1}. ${q.question}${q.options.length ? ` (${q.options.join(' / ')})` : ''}`).join('\n')}`;
const briefText = (title: string, ps: Point[]) => {
  const part = (h: string, l: string[]) => (l.length ? `\n${h}\n${l.join('\n')}\n` : '');
  return `${title}\n${part('CONFIRMED', ps.filter((p) => p.status === 'confirmed').map((p) => `- ${p.text} ("${p.source?.quote}")`))}${part('SUGGESTED BY THE FREELANCER', ps.filter((p) => p.status === 'proposed').map((p) => `- ${p.text}`))}${part('TO BE CONFIRMED', ps.filter(isOpen).map((p) => `- ${p.label}${p.source ? ` ("${p.source.quote}")` : ''}`))}`;
};

function Questions({ order, save, busy, locked, next }: { order: OrderView; save: (p: Point[]) => Promise<boolean>; busy: string; locked: boolean; next: () => void }) {
  const draft = order.draft!, qs = toAsk(draft), off = draft.filter((p) => isOpen(p) && !p.ask);
  const flip = (p: Point, ask: boolean) => save(draft.map((x) => (x.id === p.id ? { ...x, ask } : x)));
  return (
    <section className="narrow">
      <h2>Questions for your client</h2>
      <p className="quiet">The most important ones come first. To reword a question, edit its point in the brief.</p>
      {!qs.length && <Notice>There is nothing left to ask.</Notice>}
      <ol className="qs">{qs.map((p) => <li key={p.id}><div><strong>{p.question}</strong>{p.source && <p className="src"><q>{p.source.quote}</q></p>}{p.options.length > 0 && <p className="quiet">{p.options.join(' · ')}</p>}</div>{!locked && <button className="link" disabled={!!busy} onClick={() => flip(p, false)} aria-label={`Do not ask: ${p.question}`}>Don’t ask</button>}</li>)}</ol>
      {off.length > 0 && <><h3>Not asking</h3><p className="quiet">These stay in the brief as “To be confirmed”.</p><ul className="qs">{off.map((p) => <li key={p.id}><span>{p.label}</span>{!locked && <button className="link" disabled={!!busy} onClick={() => flip(p, true)}>Ask this</button>}</li>)}</ul></>}
      <div className="row">{qs.length > 0 && <Copy label="Copy the questions" text={questionText(qs)} />}{order.stage === 'draft' && <button className="btn primary" onClick={next}>Next: share with the client</button>}</div>
    </section>
  );
}

function Agree({ order, run, busy, link, same, save, go }: { order: OrderView; run: Run; busy: string; link: string; same: boolean; save: (p: Point[]) => Promise<boolean>; go: (t: Tab) => void }) {
  const cur = order.versions.find((v) => v.n === order.currentVersion);
  const deal = order.versions.find((v) => v.n === order.agreedVersion);
  const editable = order.stage !== 'delivered' && order.stage !== 'accepted';
  return (
    <div className="stack">
      {cur && <section className="card"><h2>Client link</h2><p>Your client answers questions, agrees and checks the work here. They do not need an account.</p><p className="linkbox"><code>{link}</code></p><div className="row"><Copy primary={!cur.client_agreed_at && same} label="Copy the client link" text={link} /><a className="btn" href={link} target="_blank" rel="noopener">See what they see</a></div><p className="hint">Send it only to your client. The link to this page is yours alone, so save it and do not share it.</p></section>}
      {editable && !same && <section className="card"><h2>{cur ? `Share version ${cur.n + 1}` : 'Share the brief'}</h2>
        <p>{cur ? `${deal ? `Version ${deal.n} stays as it was until both of you agree to the new one.` : 'The client will see the new version instead.'}` : 'This makes version 1 and a private link for your client. They will see the brief, what is still open, and your questions.'}</p>
        <button className="btn primary" disabled={!!busy} onClick={() => run('publish', { rev: order.rev })}>{busy === 'publish' ? 'Sharing…' : cur ? `Share version ${cur.n + 1}` : 'Create the client link'}</button></section>}
      {editable && same && cur && !cur.locked_at && <section className="card"><h2>Version {cur.n}</h2>
        <p className="sides"><span>{cur.freelancer_agreed_at ? '✓ You agreed' : '○ You have not agreed'}</span><span>{cur.client_agreed_at ? '✓ Client agreed' : '○ Client has not agreed'}</span></p>
        <Brief points={cur.points} side="f" />
        {!cur.freelancer_agreed_at ? <><button className="btn primary" disabled={!!busy} onClick={() => run('agree', { version: cur.n })}>{busy === 'agree' ? 'Saving…' : `I agree to version ${cur.n}`}</button><p className="hint">You agree to this version only. If the client’s answers change it, you will be asked again.</p></> : <p className="quiet">Waiting for the client to agree to version {cur.n}.</p>}
      </section>}
      {deal && <Work order={order} run={run} busy={busy} />}
      {deal && <section className="card"><h2>The agreed brief <span className="pill good">Version {deal.n} locked</span></h2><p className="quiet">Agreed by both sides on {when(deal.locked_at!)}.</p><Brief points={deal.points} side="f" /><Copy label="Copy the agreed brief" text={`${briefText(deal.title, deal.points)}\nAgreed by both sides on ${when(deal.locked_at!)} (version ${deal.n})`} /></section>}
      {deal && editable && <ExtraWork order={order} run={run} busy={busy} save={save} go={go} agreed={deal.points} />}
    </div>
  );
}

function LinkForm({ button, onSend, busy, note }: { button: string; onSend: (b: { link: string; note: string }) => Promise<boolean>; busy: boolean; note: string }) {
  const [link, setLink] = useState(''), [text, setText] = useState('');
  return <form onSubmit={async (e) => { e.preventDefault(); if (await onSend({ link, note: text })) { setLink(''); setText(''); } }}><label>Link to the work<input type="url" required placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} /></label><label>{note}<textarea rows={2} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} /></label><button className="btn primary" disabled={busy}>{button}</button></form>;
}

function Work({ order, run, busy }: { order: OrderView; run: Run; busy: string }) {
  const deal = order.versions.find((v) => v.n === order.agreedVersion)!;
  const samples = order.handovers.filter((h) => h.kind === 'sample'), runs = order.handovers.filter((h) => h.kind === 'delivery');
  const last = runs.at(-1);
  const name = (id: string) => { const p = order.versions.flatMap((v) => v.points).find((x) => x.id === id); return p?.text || p?.label || 'Item'; };
  const active = order.stage === 'agreed' || order.stage === 'in_progress';
  return (
    <section className="card"><h2>Work and delivery</h2>
      {order.stage === 'agreed' && <><p>The client sees when you start.</p><button className="btn primary" disabled={!!busy} onClick={() => run('start')}>Start the work</button></>}
      {last?.result === 'changes' && order.stage === 'in_progress' && <Notice kind="warn"><strong>Not done yet, according to the client</strong><ul>{last.items.filter((i) => !i.ok).map((i) => <li key={i.pointId}>{name(i.pointId)}{i.note && `: ${i.note}`}</li>)}</ul>{last.reply && <p>“{last.reply}”</p>}</Notice>}
      {order.stage === 'in_progress' && <><h3>Deliver the work</h3><p>The client will check {checklist(deal.points).length} agreed {checklist(deal.points).length === 1 ? 'item' : 'items'}.</p><LinkForm button="Mark as delivered" note="Note for the client (optional)" busy={!!busy} onSend={(b) => run('deliver', b)} /></>}
      {last && (order.stage === 'delivered' || order.stage === 'accepted') && <><p>{order.stage === 'accepted' ? `Accepted on ${when(last.replied_at!)}.` : `Delivered on ${when(last.created_at)}. Waiting for the client.`}</p><WorkLink h={last} />{last.reply && <p>Client: “{last.reply}”</p>}</>}
      {(active || samples.length > 0) && <details open={samples.some((s) => !s.result) || undefined}><summary>Early sample check (optional)</summary><p>Show a small piece first, such as a 10-second clip or one page, before you do the full work.</p>
        {samples.map((s) => <div key={s.id} className="sample"><WorkLink h={s} /><p>{s.result === 'approved' ? '✓ Approved by the client' : s.result === 'changes' ? `Client asked for changes: “${s.reply}”` : 'Waiting for the client'}</p></div>)}
        {active && samples.every((s) => s.result) && <LinkForm button="Share the sample" note="What should they look at? (optional)" busy={!!busy} onSend={(b) => run('sample', b)} />}</details>}
    </section>
  );
}

const SUGGEST = { in: 'Probably in the brief', extra: 'Probably extra work', unsure: 'Not sure' };
function ExtraWork({ order, run, busy, save, go, agreed }: { order: OrderView; run: Run; busy: string; save: (p: Point[]) => Promise<boolean>; go: (t: Tab) => void; agreed: Point[] }) {
  const [text, setText] = useState('');
  const all = order.versions.flatMap((v) => v.points);
  return (
    <section className="card"><h2>Is this extra work?</h2><p>When the client asks for something new, paste it here. BriefReady compares it with the agreed brief, and you decide.</p>
      <form onSubmit={async (e) => { e.preventDefault(); if (await run('extra', { text })) setText(''); }}><label>The new request<textarea rows={3} required minLength={5} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} /></label><button className="btn" disabled={!!busy}>{busy === 'extra' ? 'Comparing…' : 'Compare with the brief'}</button></form>
      {[...order.extras!].reverse().map((x) => {
        const p = agreed.find((q) => q.id === x.point_id) ?? all.find((q) => q.id === x.point_id);
        const added = order.draft!.some((q) => q.id === `x-${x.id.slice(0, 30)}`);
        return (
          <article key={x.id} className="extra"><blockquote>{x.text}</blockquote><p><span className={`pill ${x.suggestion}`}>{SUGGEST[x.suggestion]}</span> {x.reason}{x.checked_by === 'rules' && ' (The AI was not available.)'}</p>{p && <p className="src">Closest line in the brief: <strong>{p.text || p.label}</strong></p>}
            {!x.decision ? <div className="row"><button className="btn" disabled={!!busy} onClick={() => run('decide', { id: x.id, decision: 'in' })}>It is in the brief</button><button className="btn" disabled={!!busy} onClick={() => run('decide', { id: x.id, decision: 'extra' })}>It is extra</button></div>
              : <p>You decided: <strong>{x.decision === 'in' ? 'in the brief' : 'extra work'}</strong>. {x.decision === 'extra' && (added ? 'Added to your draft.' : <button className="link" disabled={!!busy} onClick={async () => { if (await save([...order.draft!, { id: `x-${x.id.slice(0, 30)}`, topic: 'deliverables', label: 'Extra request', text: x.text.slice(0, 480), status: 'proposed', source: null, question: '', options: [], ask: false, flags: [], edited: false }])) go('brief'); }}>Add it to a new version of the brief</button>)}</p>}
          </article>
        );
      })}
    </section>
  );
}
