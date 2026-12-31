import { describe, expect, it, vi } from 'vitest';
import type { Point } from '../shared/types';
import { NOT_SURE, applyAnswer, applyRules, checkPoint, checklist, findQuote, toAsk, vagueWords } from '../shared/rules';
import { basicSort } from '../shared/basic-sort';
import { demoPoints } from '../server/demo';
import { ask, basicExtra, readPoints } from '../server/ai';

const MSG = "Hi, need a modern website for my bakery. Home, menu and contact page. Online ordering also maybe. Need it ASAP, before 14 Feb if possible. I'll send the photos.";
const pt = (o: Partial<Point>): Point => ({ id: 'x', topic: 'deliverables', label: 'L', text: 'T', status: 'confirmed', source: null, question: '', options: [], ask: true, flags: [], edited: false, ...o });
const from = (quote: string) => ({ kind: 'request' as const, quote });
const near = (msg: string, q: string) => vagueWords(msg, findQuote(q, msg)!);

describe('quote rule', () => {
  it('returns the client’s own characters', () => {
    expect(findQuote('home, MENU and  contact page', MSG)?.exact).toBe('Home, menu and contact page');
    expect(findQuote('I’ll send the photos', MSG)?.exact).toBe("I'll send the photos");
  });
  it('rejects reworded, partial-word and empty quotes', () => {
    for (const q of ['Home, menu, contact', 'five pages', 'ome, menu', 'phot', '', ' ']) expect(findQuote(q, MSG)).toBeNull();
  });
  it('keeps positions right around emoji and Hindi', () => {
    const m = '🎂 नमस्ते, मुझे   लोगो चाहिए by 5 March';
    expect(findQuote('मुझे लोगो चाहिए', m)?.exact).toBe('मुझे   लोगो चाहिए');
    expect(findQuote('by 5 march', m)?.exact).toBe('by 5 March');
  });
  it('never leaves a point confirmed when its quote is invented', () => {
    const p = checkPoint(pt({ source: from('Five pages with a blog') }), MSG, []);
    expect(p.status).toBe('missing');
    expect(p.text).toBe('');
  });
  it('never leaves a point confirmed with no quote', () => expect(checkPoint(pt({}), MSG, []).status).toBe('missing'));
});

describe('vague-word rule', () => {
  it('blocks Confirmed on vague words inside the quote', () => expect(checkPoint(pt({ source: from('modern website') }), MSG, []).status).toBe('unclear'));
  it('blocks Confirmed when the quote was cut short to hide the hedge', () => {
    expect(near(MSG, 'before 14 Feb')).toContain('if possible');
    expect(near(MSG, 'Online ordering')).toContain('maybe');
  });
  it('does not spread to separate items', () => {
    expect(near(MSG, 'Home, menu and contact page')).toEqual([]);
    expect(near('I need 5 reels, maybe also a thumbnail.', '5 reels')).toEqual([]);
    expect(near('A home page and maybe a blog', 'A home page')).toEqual([]);
    expect(near('A home page and maybe a blog', 'a blog')).toContain('maybe');
  });
  it('catches a short tail after a comma', () => expect(near('Budget is 20k, approx', 'Budget is 20k')).toContain('approx'));
  it('understands common Hinglish hedges', () => expect(near('Ek logo chahiye, shayad banner bhi', 'banner')).toContain('shayad'));
  it('only matches whole words', () => expect(vagueWords('Goodwill store, Sundance')).toEqual([]));
});

describe('missing-topic rule', () => {
  it('lists every required decision that has no evidence', () => {
    const topics = applyRules([], MSG, []).map((p) => p.topic).sort();
    expect(topics).toEqual(['acceptance', 'budget', 'content', 'deadline', 'deliverables', 'revisions']);
  });
});

describe('answers', () => {
  const q = pt({ status: 'missing', label: 'Budget', topic: 'budget', question: 'Budget?' });
  it('confirms a clear answer and quotes it', () => {
    const p = applyAnswer(q, { id: 'a1', answer: '₹15,000' });
    expect([p.status, p.source?.quote, p.text]).toEqual(['confirmed', '₹15,000', 'Budget: ₹15,000']);
  });
  it('keeps a vague answer unclear', () => expect(applyAnswer(q, { id: 'a1', answer: 'maybe 15k' }).status).toBe('unclear'));
  it('keeps “Not sure yet” open', () => expect(applyAnswer(q, { id: 'a1', answer: NOT_SURE }).status).toBe('missing'));
  it('does not accept an answer that was never given', () =>
    expect(checkPoint(pt({ source: { kind: 'answer', quote: 'Yes', answerId: 'fake' } }), MSG, []).status).toBe('missing'));
});

describe('AI reply', () => {
  it('is checked before use', () => {
    const pts = readPoints({ points: [
      { topic: 'deliverables', label: 'Pages', text: 'Five pages', status: 'confirmed', quote: 'five pages', options: [] },
      { topic: 'deadline', label: 'Deadline', text: 'By 14 Feb', status: 'confirmed', quote: 'before 14 Feb', options: ['soon', '14 Feb'] },
      { topic: 'nonsense', label: 'Photos', text: 'Client sends photos', status: 'confirmed', quote: "I'll send the photos" },
    ] }, MSG);
    expect(pts[0].status).toBe('missing');
    expect(pts[1].status).toBe('unclear');
    expect(pts[1].options).toEqual(['14 Feb']);
    expect([pts[2].topic, pts[2].status]).toEqual(['other', 'confirmed']);
  });
  it('is refused when nothing matches', () => {
    expect(() => readPoints({ points: [{ label: 'a', status: 'confirmed', quote: 'zzz' }] }, MSG)).toThrow();
    expect(() => readPoints('sorry', MSG)).toThrow();
  });
});

describe('sorting without the AI', () => {
  it('sorts the bakery message', () => {
    const pts = basicSort(MSG);
    const get = (s: string) => pts.filter((p) => p.status === s).map((p) => p.text);
    expect(get('confirmed')).toEqual(['Home, menu and contact page', "I'll send the photos"]);
    expect(get('unclear').join('|')).toMatch(/modern website.*Online ordering also maybe/);
    expect(pts.find((p) => p.topic === 'deadline')?.status).toBe('unclear');
    expect(pts.filter((p) => p.status === 'missing').map((p) => p.topic)).toEqual(['budget', 'revisions', 'acceptance']);
  });
  it('copes with odd input', () => { for (const s of ['hi', '????', 'x'.repeat(4000), '\n\n.', '😀😀😀']) expect(basicSort(s).length).toBeGreaterThan(4); });
  it('never claims a request is extra', () => expect(basicExtra('add a blog', demoPoints()).suggestion).toBe('unsure'));
});

it('a “No” answer is settled but is not something to deliver', () => {
  const p = applyAnswer(pt({ status: 'unclear', question: 'Blog?' }), { id: 'a', answer: 'No' });
  expect(p.status).toBe('confirmed');
  expect(checklist([p])).toEqual([]);
});

it('demo passes the rules', () => {
  expect(demoPoints().filter((p) => p.status === 'confirmed').length).toBe(2);
  expect(toAsk(demoPoints()).length).toBe(7);
});

describe('AI backup', () => {
  const go = (run: (m: string) => Promise<unknown>) => { const calls: string[] = []; return { calls, p: ask({ run: (m: string) => { calls.push(m); return run(m); } } as any, 's', 'u', {}, (r) => { if (!r.ok) throw new Error('bad'); return r.from; }) }; };
  const good = (from: string) => ({ response: { ok: true, from } });
  it('uses one model when the first answers well', async () => { const x = go(async () => good('a')); expect(await x.p).toBe('a'); expect(x.calls.length).toBe(1); });
  it('moves to the second model on an error or a bad reply', async () => {
    for (const first of [async () => { throw new Error('down'); }, async () => ({ response: 'not json' }), async () => ({ response: { ok: false } })]) { let n = 0; const x = go(() => (n++ ? Promise.resolve(good('b')) : first())); expect(await x.p).toBe('b'); }
  });
  it('gives up when both fail', async () => { await expect(go(async () => { throw new Error('down'); }).p).rejects.toThrow('down'); });
  it('starts the second when the first is slow, and stops waiting in the end', async () => {
    vi.useFakeTimers();
    let n = 0; const x = go(() => (n++ ? Promise.resolve(good('b')) : new Promise(() => {})));
    await vi.advanceTimersByTimeAsync(6100); expect(await x.p).toBe('b');
    const y = go(() => new Promise(() => {})); const end = expect(y.p).rejects.toThrow('too long');
    await vi.advanceTimersByTimeAsync(29000); await end;
    vi.useRealTimers();
  });
});
