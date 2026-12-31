import { useState } from 'react';
import type { OrderView, Version } from '../shared/types';
import { NOT_SURE, checklist, toAsk } from '../shared/rules';
import { Brief, DeleteOrder, Evidence, Gone, History, Notice, Original, Shell, Track, WorkLink, useOrder, when } from './ui';

type Run = (action: string, body?: unknown) => Promise<boolean>;

export function Client({ k }: { k: string }) {
  const { order, error, busy, gone, run, clearError } = useOrder('c', k);
  const [choice, setChoice] = useState<{ n: number; ask: boolean } | null>(null);
  if (gone) return <Gone />;
  if (!order) return <Shell>{error ? <div className="empty"><Notice kind="error">{error.message}</Notice><button className="btn" onClick={() => location.reload()}>Try again</button></div> : <p className="loading">Opening the brief…</p>}</Shell>;
  const cur = order.versions.at(-1)!;
  const deal = order.versions.find((v) => v.n === order.agreedVersion);
  const closed = order.stage === 'delivered' || order.stage === 'accepted';
  const pending = !cur.locked_at && !closed;
  // After the client answers, show them the result. They can still go back to anything they skipped.
  const wantsAsk = choice?.n === cur.n ? choice.ask : cur.made_by === 'freelancer';
  const asking = pending && !cur.client_agreed_at && wantsAsk && toAsk(cur.points).length > 0;
  const sample = order.handovers.find((h) => h.kind === 'sample' && !h.result);
  const delivery = order.handovers.filter((h) => h.kind === 'delivery').at(-1);
  return (
    <Shell>
      <div className="phone">
        {order.isDemo && <Notice><strong>This is a demo.</strong> You are the client here.</Notice>}
        <p className="kicker">Project brief for you to check</p>
        <h1>{order.title}</h1>
        {order.agreedVersion && <Track stage={order.stage} />}
        {error && <Notice kind="error">{error.message} <button className="link" onClick={clearError}>Dismiss</button></Notice>}
        {order.stage === 'delivered' && delivery && deal && <Review key={delivery.id} order={order} deal={deal} run={run} busy={busy} />}
        {order.stage === 'accepted' && delivery && <Notice kind="good"><strong>You accepted this work</strong> on {when(delivery.replied_at!)}.<WorkLink h={delivery} /></Notice>}
        {sample && (order.stage === 'agreed' || order.stage === 'in_progress') && <Sample key={sample.id} order={order} run={run} busy={busy} />}
        {asking ? <Ask key={cur.n} v={cur} run={run} busy={busy} skip={() => { setChoice({ n: cur.n, ask: false }); scrollTo(0, 0); }} /> : pending && <AgreeTo key={cur.n} order={order} v={cur} run={run} busy={busy} back={toAsk(cur.points).length ? () => { setChoice({ n: cur.n, ask: true }); scrollTo(0, 0); } : undefined} />}
        {deal && <section className="card"><h2>What you both agreed</h2><p><span className="pill good">Version {deal.n} locked</span> {when(deal.locked_at!)}</p>{!closed && <p className="quiet">{order.stage === 'agreed' ? 'The freelancer has not started yet.' : 'The freelancer is working on it.'} You can open this link any time to see the stage.</p>}<Brief points={deal.points} side="c" /></section>}
        <details className="card"><summary>Your original message</summary><Original text={order.request} points={[]} /></details>
        <details className="card"><summary>History and changes</summary><History order={order} side="c" /><DeleteOrder order={order} run={run} busy={busy} /></details>
      </div>
    </Shell>
  );
}

function Ask({ v, run, busy, skip }: { v: Version; run: Run; busy: string; skip: () => void }) {
  const qs = toAsk(v.points);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [own, setOwn] = useState<Record<string, string>>({});
  const OTHER = '\u0000other';
  const value = (id: string, has: boolean) => (!has || pick[id] === OTHER ? (pick[id] === NOT_SURE ? NOT_SURE : (own[id] ?? '').trim()) : pick[id] ?? '');
  const answers = qs.map((q) => ({ pointId: q.id, text: value(q.id, q.options.length > 0) })).filter((a) => a.text);
  return (
    <form className="ask" onSubmit={async (e) => { e.preventDefault(); if (await run('answers', { version: v.n, answers })) scrollTo(0, 0); }}>
      <h2>{qs.length} quick {qs.length === 1 ? 'question' : 'questions'}</h2>
      <p className="quiet">Your answers go into the brief in your own words. Then you can check it and agree.</p>
      {qs.map((q, i) => (
        <fieldset key={q.id} className="card">
          <legend>{i + 1}. {q.question}</legend>
          {q.source && <p className="src">You said: <q>{q.source.quote}</q></p>}
          <div className="pills">
            {q.options.map((o) => <label key={o}><input type="radio" name={q.id} checked={pick[q.id] === o} onChange={() => setPick({ ...pick, [q.id]: o })} /><span>{o}</span></label>)}
            {q.options.length > 0 && <label><input type="radio" name={q.id} checked={pick[q.id] === OTHER} onChange={() => setPick({ ...pick, [q.id]: OTHER })} /><span>Something else</span></label>}
            {q.options.length > 0 && <label><input type="radio" name={q.id} checked={pick[q.id] === NOT_SURE} onChange={() => setPick({ ...pick, [q.id]: NOT_SURE })} /><span>{NOT_SURE}</span></label>}
          </div>
          {(q.options.length === 0 || pick[q.id] === OTHER) && <input type="text" aria-label={`Your answer: ${q.question}`} maxLength={500} placeholder="Type your answer" value={pick[q.id] === NOT_SURE ? '' : own[q.id] ?? ''} disabled={pick[q.id] === NOT_SURE} onChange={(e) => setOwn({ ...own, [q.id]: e.target.value })} />}
          {q.options.length === 0 && <label className="check"><input type="checkbox" checked={pick[q.id] === NOT_SURE} onChange={(e) => setPick({ ...pick, [q.id]: e.target.checked ? NOT_SURE : '' })} />{NOT_SURE}</label>}
        </fieldset>
      ))}
      <button className="btn primary big" disabled={!!busy || !answers.length}>{busy === 'answers' ? 'Sending…' : answers.length && answers.length < qs.length ? `Send ${answers.length} of ${qs.length} answers` : 'Send answers'}</button>
      <p className="center"><button type="button" className="link" onClick={skip}>Skip to the brief</button></p>
    </form>
  );
}

function AgreeTo({ order, v, run, busy, back }: { order: OrderView; v: Version; run: Run; busy: string; back?: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  return (
    <section className="card">
      <h2>{v.client_agreed_at ? `You agreed to version ${v.n}` : 'Check and agree'} <span className="pill">Version {v.n}</span></h2>
      {order.agreedVersion && <p>This would replace version {order.agreedVersion}, which stays in force until you both agree.</p>}
      <Brief points={v.points} side="c" />
      {v.client_agreed_at ? <Notice kind="good">You agreed on {when(v.client_agreed_at)}. The version locks when the freelancer agrees too.</Notice> : <>
        <button className="btn agree big" disabled={!!busy} onClick={() => run('agree', { version: v.n })}>{busy === 'agree' ? 'Saving…' : 'I agree'}</button>
        <p className="hint center">You agree to version {v.n} only. If anything changes, you will be asked again.</p>
        {sent && <Notice>Your message was sent. The freelancer will share a new version.</Notice>}
        {text === null ? <p className="center"><button className="link" onClick={() => { setText(''); setSent(false); }}>Something is not right</button>{back && <> · <button className="link" onClick={back}>Answer the open questions</button></>}</p>
          : <form onSubmit={async (e) => { e.preventDefault(); if (await run('change', { text })) { setText(null); setSent(true); } }}><label>What should change?<textarea rows={3} required minLength={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></label><div className="row"><button className="btn primary" disabled={!!busy}>Send to the freelancer</button><button type="button" className="btn" onClick={() => setText(null)}>Cancel</button></div></form>}
      </>}
    </section>
  );
}

function Sample({ order, run, busy }: { order: OrderView; run: Run; busy: string }) {
  const s = order.handovers.find((h) => h.kind === 'sample' && !h.result)!;
  const [reply, setReply] = useState('');
  return (
    <section className="card"><h2>A sample for you to check</h2><p>This is a small piece, not the finished work.</p><WorkLink h={s} />
      <label>What should change? (needed only if you want changes)<textarea rows={2} maxLength={1000} value={reply} onChange={(e) => setReply(e.target.value)} /></label>
      <div className="row"><button className="btn agree" disabled={!!busy} onClick={() => run('sample', { id: s.id, ok: true, reply })}>Approve the sample</button><button className="btn" disabled={!!busy || !reply.trim()} onClick={() => run('sample', { id: s.id, ok: false, reply })}>Ask for changes</button></div></section>
  );
}

function Review({ order, deal, run, busy }: { order: OrderView; deal: Version; run: Run; busy: string }) {
  const d = order.handovers.filter((h) => h.kind === 'delivery').at(-1)!;
  const items = checklist(deal.points);
  const [ok, setOk] = useState<Record<string, boolean>>({}), [note, setNote] = useState<Record<string, string>>({}), [reply, setReply] = useState('');
  const bad = items.filter((i) => ok[i.id] === false), all = items.every((i) => ok[i.id]);
  const send = (accept: boolean) => run('review', { accept, reply, items: items.map((i) => ({ pointId: i.id, ok: ok[i.id] === true, note: note[i.id] ?? '' })) });
  return (
    <section className="card"><h2>Check the finished work</h2><p>Delivered on {when(d.created_at)}. Open it, then go through what you both agreed.</p><WorkLink h={d} />
      {items.map((i) => <fieldset key={i.id} className="item"><legend>{i.text}</legend><Evidence p={i} side="c" /><div className="pills"><label><input type="radio" name={i.id} checked={ok[i.id] === true} onChange={() => setOk({ ...ok, [i.id]: true })} /><span>✓ Done</span></label><label><input type="radio" name={i.id} checked={ok[i.id] === false} onChange={() => setOk({ ...ok, [i.id]: false })} /><span>✗ Not done</span></label></div>{ok[i.id] === false && <input type="text" aria-label={`What is not done: ${i.text}`} placeholder="What is not done?" maxLength={500} value={note[i.id] ?? ''} onChange={(e) => setNote({ ...note, [i.id]: e.target.value })} />}</fieldset>)}
      <label>Message to the freelancer (optional)<textarea rows={2} maxLength={1000} value={reply} onChange={(e) => setReply(e.target.value)} /></label>
      <button className="btn agree big" disabled={!!busy || !all} onClick={() => send(true)}>Accept the work</button>
      <button className="btn big" disabled={!!busy || !(reply.trim() || bad.some((i) => note[i.id]?.trim())) || all} onClick={() => send(false)}>Send it back</button>
      <p className="hint center">{all ? 'Accepting completes the order.' : 'Mark every item as done to accept, or say what is not done to send it back.'} If you do nothing, nothing is accepted.</p></section>
  );
}
