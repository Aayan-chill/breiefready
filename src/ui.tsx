import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { Handover, OrderView, Point, Stage, Status, Version } from '../shared/types';
import { TOPIC_NAMES, byImportance, findQuote, isOpen } from '../shared/rules';
import { ApiError, act, getOrder } from './api';

export const STATUS: Record<Status, { name: string; mark: string }> = {
  confirmed: { name: 'Confirmed', mark: '✓' }, unclear: { name: 'Unclear', mark: '?' },
  missing: { name: 'Missing', mark: '○' }, proposed: { name: 'Freelancer’s suggestion', mark: '+' },
};
export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export function Shell({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top"><div className="wrap"><a className="brand" href="/"><img src="/favicon.svg" alt="" width="24" height="24" />BriefReady</a>{right}</div></header>
      <main id="main" className="wrap">{children}</main>
      <footer><div className="wrap">
        <p>BriefReady keeps a shared record of what two people agreed. It is not a legal contract, and a private link does not prove who someone is.</p>
        <p>Built by Bob the Builder for MeetAndHack. AI suggests how to sort a message. Fixed rules and people decide.</p>
      </div></footer>
    </>
  );
}

export function Copy({ text, label, primary, onCopied }: { text: string; label: string; primary?: boolean; onCopied?: () => void }) {
  const [state, set] = useState<'' | 'ok' | 'no'>('');
  return (
    <button type="button" className={primary ? 'btn primary' : 'btn'} onClick={async () => {
      try { await navigator.clipboard.writeText(text); set('ok'); onCopied?.(); } catch { set('no'); }
      setTimeout(() => set(''), 2500);
    }}><span aria-live="polite">{state === 'ok' ? 'Copied' : state === 'no' ? 'Copy was blocked. Select the text instead' : label}</span></button>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'error' | 'good' | 'warn'; children: ReactNode }) {
  return <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : undefined}>{children}</div>;
}

/** Loads an order, refreshes it while the page is open, and runs actions one at a time. */
export function useOrder(side: 'f' | 'c', key: string) {
  const [order, setOrder] = useState<OrderView | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState('');
  const [gone, setGone] = useState(false);
  const running = useRef(false);
  const turn = useRef(0);
  const refresh = useCallback(async () => {
    const mine = turn.current;
    try { const o = await getOrder(side, key); if (mine === turn.current && !running.current) setOrder(o); return o; }
    catch (e) { if (e instanceof ApiError && e.code === 'not_found') setGone(true); else throw e; }
  }, [side, key]);
  useEffect(() => {
    refresh().catch(setError);
    const t = setInterval(() => { if (!document.hidden && !running.current) refresh().catch(() => {}); }, 12000);
    const seen = () => { if (!document.hidden && !running.current) refresh().catch(() => {}); };
    document.addEventListener('visibilitychange', seen);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', seen); };
  }, [refresh]);
  const run = useCallback(async (action: string, body?: unknown): Promise<boolean> => {
    if (running.current) return false;
    running.current = true; turn.current++; setBusy(action); setError(null);
    try {
      const r = await act(side, key, action, body);
      if (r.deleted) setGone(true); else setOrder(r);
      return true;
    } catch (e) {
      setError(e as ApiError);
      running.current = false;
      if (['stale', 'newer_version', 'not_found'].includes((e as ApiError).code)) await refresh().catch(() => {});
      return false;
    } finally { running.current = false; setBusy(''); }
  }, [side, key, refresh]);
  return { order, error, busy, gone, run, refresh, clearError: () => setError(null) };
}

const STAGES: { id: Stage; name: string }[] = [{ id: 'shared', name: 'Brief' }, { id: 'agreed', name: 'Agreed' }, { id: 'in_progress', name: 'In progress' }, { id: 'delivered', name: 'Delivered' }, { id: 'accepted', name: 'Accepted' }];
export function Track({ stage }: { stage: Stage }) {
  const at = Math.max(0, STAGES.findIndex((s) => s.id === stage));
  return (
    <ol className="track" aria-label="Order stage">
      {STAGES.map((s, i) => <li key={s.id} className={i < at || stage === 'accepted' ? 'done' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}><span aria-hidden="true">{i < at || stage === 'accepted' ? '✓' : ''}</span>{s.name}</li>)}
    </ol>
  );
}

/** The client's message, unchanged, with each quoted part underlined in the colour of its label. */
export function Original({ text, points }: { text: string; points: Point[] }) {
  const marks = points.flatMap((p) => { const f = p.source?.kind === 'request' ? findQuote(p.source.quote, text) : null; return f ? [{ ...f, p }] : []; }).sort((a, b) => a.start - b.start || b.end - a.end);
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of marks) {
    if (m.start < at) continue;
    out.push(text.slice(at, m.start), <a key={m.p.id} href={`#${m.p.id}`} className={`mark ${m.p.status}`} title={`${STATUS[m.p.status].name}: ${m.p.label}`} onClick={(e) => { e.preventDefault(); document.getElementById(`pt-${m.p.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}>{text.slice(m.start, m.end)}</a>);
    at = m.end;
  }
  out.push(text.slice(at));
  return <blockquote className="original">{out}</blockquote>;
}

export function Evidence({ p, side }: { p: Point; side: 'f' | 'c' }) {
  if (p.status === 'proposed') return <p className="src">{side === 'c' ? 'Suggested by the freelancer. Not from your message.' : 'Added by you. Not the client’s words until they agree.'}</p>;
  if (!p.source) return null;
  return <p className="src"><q>{p.source.quote}</q> {p.source.kind === 'request' ? (side === 'c' ? 'from your message' : 'from the message') : (side === 'c' ? 'from your answer' : 'from the client’s answer')}{p.edited && <em> · wording edited by the freelancer</em>}</p>;
}

/** A shared version, as both sides read it. */
export function Brief({ points, side }: { points: Point[]; side: 'f' | 'c' }) {
  const settled = points.filter((p) => p.status === 'confirmed').sort(byImportance);
  const mine = points.filter((p) => p.status === 'proposed').sort(byImportance);
  const open = points.filter(isOpen).sort(byImportance);
  const list = (ps: Point[]) => <ul className="lines">{ps.map((p) => <li key={p.id} className={p.status}><span className="tick" aria-hidden="true">{STATUS[p.status].mark}</span><div><strong>{p.text || p.label}</strong><Evidence p={p} side={side} /></div></li>)}</ul>;
  return (
    <div className="brief">
      <h3>Confirmed</h3>
      {settled.length ? list(settled) : <p className="quiet">Nothing is confirmed yet.</p>}
      {mine.length > 0 && <><h3>Suggested by the freelancer</h3>{list(mine)}</>}
      <h3>To be confirmed</h3>
      {open.length ? <><p className="quiet">These are still open. Agreeing does not settle them.</p><ul className="lines">{open.map((p) => <li key={p.id} className={p.status}><span className="tick" aria-hidden="true">{STATUS[p.status].mark}</span><div><strong>{p.label}</strong>{p.source ? <Evidence p={p} side={side} /> : <p className="src">Not mentioned yet</p>}</div></li>)}</ul></> : <p className="quiet">Nothing is left open.</p>}
    </div>
  );
}

export function changes(a: Version, b: Version): string[] {
  const old = new Map(a.points.map((p) => [p.id, p])), out: string[] = [];
  if (a.title !== b.title) out.push(`Name changed to “${b.title}”`);
  const say = (p: Point) => `${p.text || p.label} (${STATUS[p.status].name})`;
  for (const p of b.points) {
    const was = old.get(p.id);
    if (!was) out.push(`Added: ${say(p)}`);
    else if (was.text !== p.text || was.status !== p.status || was.label !== p.label) out.push(`${was.label}: ${was.text && was.status !== 'missing' ? `“${was.text}”` : 'not settled'} is now “${p.text || p.label}” (${STATUS[p.status].name})`);
    else if (was.question !== p.question || was.ask !== p.ask) out.push(`${p.label}: the question was updated`);
    old.delete(p.id);
  }
  for (const p of old.values()) out.push(`Removed: ${p.text || p.label}`);
  return out;
}

export function History({ order, side }: { order: OrderView; side: 'f' | 'c' }) {
  const vs = [...order.versions].reverse();
  const who = (w: string) => (w === 'system' ? 'BriefReady' : w === order.role ? 'You' : w === 'client' ? 'Client' : 'Freelancer');
  return (
    <section aria-labelledby="hist">
      <h2 id="hist">History</h2>
      <p className="quiet">Agreed versions are locked. A change always makes a new version that both sides must agree to again.</p>
      {vs.map((v) => {
        const prev = order.versions.find((x) => x.n === v.n - 1);
        const diff = prev ? changes(prev, v) : [];
        return (
          <details key={v.n} className="version">
            <summary><strong>Version {v.n}</strong> <span className={v.locked_at ? 'pill good' : 'pill'}>{v.locked_at ? 'Agreed and locked' : v.n === order.currentVersion ? 'Waiting for agreement' : 'Replaced'}</span><span className="quiet">{when(v.created_at)}</span></summary>
            <p>{v.made_by === 'client' ? 'Made from the client’s answers.' : 'Shared by the freelancer.'}</p>
            <dl className="facts"><dt>Freelancer agreed</dt><dd>{v.freelancer_agreed_at ? when(v.freelancer_agreed_at) : 'Not yet'}</dd><dt>Client agreed</dt><dd>{v.client_agreed_at ? when(v.client_agreed_at) : 'Not yet'}</dd><dt>Fingerprint</dt><dd><code>{v.fingerprint.slice(0, 16)}</code></dd></dl>
            {prev && <><h3>What changed from version {prev.n}</h3><ul className="diff">{diff.length ? diff.map((d) => <li key={d}>{d}</li>) : <li>No visible change</li>}</ul></>}
            <Brief points={v.points} side={side} />
          </details>
        );
      })}
      <h3>Everything that happened</h3>
      <ol className="log">{[...order.events].reverse().map((e) => <li key={e.id}><time dateTime={e.created_at}>{when(e.created_at)}</time><div><strong>{who(e.who)}</strong> {e.what.charAt(0).toLowerCase() + e.what.slice(1)}{e.detail && <p className="quiet">{e.detail}</p>}</div></li>)}</ol>
    </section>
  );
}

export function WorkLink({ h }: { h: Handover }) {
  return <p className="worklink"><a href={h.link} target="_blank" rel="noopener noreferrer nofollow">{h.link}</a>{h.note && <span>{h.note}</span>}</p>;
}

export function DeleteOrder({ order, run, busy }: { order: OrderView; run: (a: string, b?: unknown) => Promise<boolean>; busy: string }) {
  const [sure, setSure] = useState(false);
  const asked = order.deleteRequestedBy, solo = !order.agreedVersion;
  if (solo && order.role === 'client') return null;
  if (asked === order.role) return <Notice>You asked to delete this order. It will be removed when the other side confirms. <button className="link" onClick={() => run('delete', { cancel: true })}>Cancel the request</button></Notice>;
  return (
    <div className="danger">
      {asked && <p><strong>The other side asked to delete this order.</strong> If you confirm, the brief, answers and history are removed for both of you.</p>}
      {sure ? <><p>{solo || asked ? 'This removes everything for good.' : 'The order is agreed, so the other side must confirm before it is deleted.'}</p><button className="btn bad" disabled={!!busy} onClick={() => run('delete')}>{solo || asked ? 'Delete for good' : 'Ask to delete'}</button> <button className="btn" onClick={() => setSure(false)}>Keep it</button></>
        : <button className="link quiet" onClick={() => setSure(true)}>{asked ? 'Review the delete request' : 'Delete this order'}</button>}
    </div>
  );
}

export function Gone() {
  return <Shell><div className="empty"><h1>This link does not open anything</h1><p>The link may be incomplete, or the order may have been deleted. Check that you copied the whole link.</p><a className="btn primary" href="/">Go to the start page</a></div></Shell>;
}
export const topicName = (p: Point) => TOPIC_NAMES[p.topic];
