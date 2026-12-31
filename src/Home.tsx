import { useEffect, useState } from 'react';
import { newDemo, newOrder, recent } from './api';
import { Notice, Shell, when } from './ui';

const EXAMPLES = [
  { name: 'Bakery website', text: 'Hi, need a modern website for my bakery. Home, menu and contact page. Online ordering also maybe. Need it ASAP, before 14 Feb if possible. I’ll send the photos.' },
  { name: 'Reels, in Hinglish', text: 'Bhai 5 reels edit karni hain meri gym page ke liye, footage main bhej dunga. Thoda trendy sa chahiye, captions bhi. Budget 4000 hai. Jaldi chahiye yaar, shayad Sunday tak.' },
  { name: 'Logo', text: 'Hello, I need a logo for my tuition centre called Bright Minds. Blue and yellow colours. Please send PNG and SVG files by 20 January. 2 rounds of changes should be enough. Something simple but professional.' },
];
const KEEP = 'briefready.text';
const read = () => { try { return localStorage.getItem(KEEP) ?? ''; } catch { return ''; } };
const keep = (t: string) => { try { t ? localStorage.setItem(KEEP, t) : localStorage.removeItem(KEEP); } catch { /* private browsing */ } };

export function Home() {
  const [text, setText] = useState(read);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const mine = recent();
  useEffect(() => keep(text), [text]);
  const go = async (what: 'new' | 'demo') => {
    setBusy(what); setError('');
    try {
      const { key } = what === 'new' ? await newOrder(text) : await newDemo();
      if (what === 'new') keep('');
      location.href = `/order#${key}`;
    } catch (e) { setError((e as Error).message); setBusy(''); }
  };
  return (
    <Shell>
      <section className="hero">
        <div>
          <h1>Turn a vague request into a brief both sides agree to</h1>
          <p className="lead">Paste your client’s message. See what is confirmed, unclear and missing. Send one link, get the answers, and lock the version you both agree on.</p>
          <ol className="steps">
            <li><strong>Sort.</strong> Every point sits beside the client’s own words.</li>
            <li><strong>Ask.</strong> The client answers a few questions from a link, with no login.</li>
            <li><strong>Agree.</strong> Both sides agree to the same version, locked with the date and time.</li>
            <li><strong>Follow.</strong> Track the order until the client accepts it.</li>
          </ol>
        </div>
        <form className="card paste" onSubmit={(e) => { e.preventDefault(); go('new'); }}>
          <label htmlFor="msg">Your client’s message</label>
          <textarea id="msg" rows={9} value={text} maxLength={6000} onChange={(e) => setText(e.target.value)} placeholder="Paste it exactly as they sent it" aria-describedby="priv" />
          <p id="priv" className="hint">Take out phone numbers, addresses and other personal details first.</p>
          {error && <Notice kind="error">{error}</Notice>}
          <button className="btn primary big" disabled={!!busy || text.trim().length < 15}>{busy === 'new' ? 'Saving…' : 'Sort this message'}</button>
          <div className="try"><span>Try an example:</span>{EXAMPLES.map((x) => <button type="button" key={x.name} className="chip" onClick={() => setText(x.text)}>{x.name}</button>)}</div>
        </form>
      </section>
      <section className="demo">
        <div><h2>Just looking?</h2><p>Open a ready-made order and play both sides, the freelancer and the client. No account needed.</p></div>
        <button className="btn" disabled={!!busy} onClick={() => go('demo')}>{busy === 'demo' ? 'Opening…' : 'Open the demo order'}</button>
      </section>
      {mine.length > 0 && <section><h2>Your orders on this device</h2><ul className="recent">{mine.map((r) => <li key={r.key}><a href={`/order#${r.key}`}>{r.title}</a><span className="quiet">{when(r.at)}</span></li>)}</ul></section>}
      <section>
        <h2>Where your text goes</h2>
        <p className="narrow">Cloudflare’s AI reads the message to sort it. Cloudflare says it does not keep that text or train AI on it. We save the message with your order so both sides can see it, and you can delete the order. Anyone with a private link can open that side of the order, so share the client link only with your client.</p>
      </section>
    </Shell>
  );
}
