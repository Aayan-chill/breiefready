// The rules that keep a guess from being shown as a fact. Plain code, no AI.
// The same file runs on the server (which has the final say) and in the browser (for instant feedback).
import type { Answer, Point, Source, Topic } from './types';

export const NOT_SURE = 'Not sure yet';

export const TOPIC_NAMES: Record<Topic, string> = {
  deliverables: 'What is delivered', content: 'Text, photos and files', deadline: 'Deadline', budget: 'Budget',
  revisions: 'Rounds of changes', acceptance: 'What counts as finished', style: 'Look and style', other: 'Other',
};

/** Decisions every project needs. If the client's words do not settle one, it is listed as Missing. */
export const REQUIRED: { topic: Topic; label: string; question: string; options: string[] }[] = [
  { topic: 'deliverables', label: 'What is delivered', question: 'What exactly should be delivered at the end?', options: [] },
  { topic: 'deadline', label: 'Deadline', question: 'What date do you need this by?', options: [] },
  { topic: 'content', label: 'Text, photos and files', question: 'Who will provide the text and photos?', options: ['I will send them', 'Please create them for me', 'We will split it'] },
  { topic: 'budget', label: 'Budget', question: 'What budget have you set for this?', options: [] },
  { topic: 'revisions', label: 'Rounds of changes', question: 'How many rounds of changes should be included?', options: ['1 round', '2 rounds', '3 rounds'] },
  { topic: 'acceptance', label: 'What counts as finished', question: 'What must be working or ready for you to call this finished?', options: [] },
];

// ---------- Finding a quote ----------

const fold = (c: string) => (/[‘’‛`´]/.test(c) ? "'" : /[“”„]/.test(c) ? '"' : /[–—]/.test(c) ? '-' : c.toLowerCase());

/** Letters only, quotes and dashes made alike, runs of spaces made one. Keeps a map back to the original positions. */
function normalise(s: string): { text: string; map: number[] } {
  let text = '';
  const map: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s[i];
    if (/\s/.test(c)) {
      if (text === '' || text.endsWith(' ')) continue;
      c = ' ';
    } else c = fold(c);
    // Some letters grow when lowercased, so record one position per output character.
    for (const ch of c) { text += ch; for (let k = 0; k < ch.length; k++) map.push(i); }
  }
  return { text, map };
}

/**
 * Finds a quote in the client's text and returns the client's own characters, or null.
 * Only spacing, capitals and curly quotes may differ. Different words never match, and neither does part of a word.
 */
export function findQuote(quote: string, text: string): { start: number; end: number; exact: string } | null {
  const q = normalise(quote.trim()).text.trim();
  if (q.length < 2) return null;
  const t = normalise(text);
  const word = /[\p{L}\p{N}]/u;
  for (let at = t.text.indexOf(q); at !== -1; at = t.text.indexOf(q, at + 1)) {
    const before = t.text[at - 1], after = t.text[at + q.length];
    if ((before && word.test(before) && word.test(q[0])) || (after && word.test(after) && word.test(q[q.length - 1]))) continue;
    const start = t.map[at], end = t.map[at + q.length - 1] + 1;
    return { start, end, exact: text.slice(start, end) };
  }
  return null;
}

// ---------- Vague words ----------

/** Words that leave a decision open. They count when they sit beside the quote, even if the quote was cut short. */
const HEDGES = ['maybe', 'may be', 'perhaps', 'possibly', 'probably', 'if possible', 'if you can', 'might', 'not sure', 'not decided', 'i think', 'i guess',
  'or something', 'something like', 'or so', 'approx', 'approximately', 'roughly', 'around', 'more or less', 'ideally', 'preferably', 'hopefully', 'tbd', 'etc',
  'shayad', 'ho sake to', 'ho sake toh', 'agar possible', 'agar ho sake', 'lagbhag', 'karib', 'pakka nahi', 'pata nahi', 'dekh lena', 'dekhte hain',
  'शायद', 'लगभग', 'अगर हो सके', 'पता नहीं'];
/** Words that mean different things to different people. They count only inside the quote itself. */
const FUZZY = ['asap', 'as soon as possible', 'soon', 'urgent', 'urgently', 'quickly', 'quick', 'modern', 'simple', 'clean', 'nice', 'cool', 'good', 'great', 'best', 'better',
  'attractive', 'beautiful', 'professional', 'premium', 'classy', 'trendy', 'stylish', 'aesthetic', 'minimal', 'catchy', 'fancy', 'basic', 'standard', 'normal',
  'some', 'few', 'several', 'couple of', 'cheap', 'affordable', 'reasonable', 'low budget', 'small budget', 'flexible', 'next month', 'whatever', 'anything', 'stuff', 'as needed',
  'user friendly', 'user-friendly', 'high quality', 'eye-catching',
  'jaldi', 'jald', 'accha', 'acha', 'achha', 'badhiya', 'mast', 'sasta', 'thoda', 'thode', 'kuch', 'जल्दी', 'अच्छा', 'बढ़िया', 'थोड़ा', 'कुछ'];

const boundary = (w: string) => new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}\\p{M}])`, 'iu');
const HEDGE_RE = HEDGES.map((w) => [w, boundary(w)] as const);
const FUZZY_RE = FUZZY.map((w) => [w, boundary(w)] as const);
const hits = (list: readonly (readonly [string, RegExp])[], s: string) => list.filter(([, re]) => re.test(s)).map(([w]) => w);
/** "and maybe a blog" is about what comes next, so it does not reach back to the words before it. */
const NEW_THOUGHT = /(?:^|\s)(?:and|but|or|also|plus|aur|lekin|par)\s+(?:also\s+)?(?:maybe|perhaps|possibly|probably|might|shayad)(?=\s)/i;
const STOP = /[.!?](?=\s|$)|[\n;]|,(?=\s|$)/;

/** Vague words in a quote, plus hedges the client wrote right next to it in the same part of the sentence. */
export function vagueWords(text: string, at?: { start: number; end: number }): string[] {
  if (!at) return dedupe([...hits(FUZZY_RE, text), ...hits(HEDGE_RE, text)]);
  const quote = text.slice(at.start, at.end);
  let after = text.slice(at.end);
  let before = text.slice(0, at.start);
  // What follows, up to the next stop. A short tail such as ", if possible" still belongs to the quote.
  if (!/[.!?;\n]\s*$/.test(quote)) {
    const stop = after.search(STOP);
    let own = stop === -1 ? after : after.slice(0, stop);
    if (stop !== -1 && after[stop] === ',') {
      const rest = after.slice(stop + 1);
      const next = rest.search(STOP);
      const tail = next === -1 ? rest : rest.slice(0, next);
      if (tail.trim().split(/\s+/).length <= 3 && hits(HEDGE_RE, tail).some((h) => tail.trim().toLowerCase().replace(/\s+/g, ' ').length - h.length <= 4)) own += ' ' + tail;
    }
    const cut = own.search(NEW_THOUGHT);
    after = cut === -1 ? own : own.slice(0, cut);
  } else after = '';
  const parts = before.split(/[.!?]\s|[\n;]|,\s/);
  before = parts[parts.length - 1] ?? '';
  // "maybe a blog and a contact page": the hedge stays with its own item.
  const joins = before.split(/\s(?:and|but|aur|lekin)\s/i);
  before = joins[joins.length - 1];
  return dedupe([...hits(FUZZY_RE, quote), ...hits(HEDGE_RE, quote), ...hits(HEDGE_RE, before), ...hits(HEDGE_RE, after)]);
}
const dedupe = (a: string[]) => [...new Set(a)];

// ---------- Applying the rules ----------

export const cleanText = (s: unknown, max: number) => (typeof s === 'string' ? s.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

/** Checks one point. Whatever label it arrives with, it leaves with one the evidence supports. */
export function checkPoint(p: Point, request: string, answers: Pick<Answer, 'id' | 'answer'>[]): Point {
  const out: Point = { ...p, flags: [] };
  if (p.status === 'proposed') return { ...out, source: null, ask: false };

  let source: Source | null = null;
  let vague: string[] = [];
  if (p.source?.kind === 'answer') {
    const a = answers.find((x) => x.id === p.source!.answerId);
    if (a) {
      source = { kind: 'answer', quote: a.answer, answerId: a.id };
      vague = vagueWords(a.answer);
      if (a.answer === NOT_SURE) vague = ['not sure'];
    }
  } else if (p.source?.kind === 'request' && p.source.quote) {
    const found = findQuote(p.source.quote, request);
    if (found) {
      source = { kind: 'request', quote: found.exact };
      vague = vagueWords(request, found);
    }
  }

  if (!source) {
    if (p.status !== 'missing') out.flags.push('No matching words found in the client’s message, so this cannot be shown as something they said.');
    return { ...out, status: 'missing', source: null, text: '' };
  }
  if (p.status === 'missing') return { ...out, source: null, text: '' };
  if (vague.length && p.status === 'confirmed') out.flags.push(`Moved to Unclear: “${vague[0]}” leaves this open.`);
  else if (vague.length) out.flags.push(`Vague wording: ${vague.map((w) => `“${w}”`).join(', ')}`);
  return { ...out, source, status: vague.length ? 'unclear' : p.status };
}

const RANK: Topic[] = ['deliverables', 'other', 'deadline', 'content', 'style', 'budget', 'revisions', 'acceptance'];
export const byImportance = (a: Point, b: Point) => RANK.indexOf(a.topic) - RANK.indexOf(b.topic);

/** Runs every rule over the whole brief: quote rule, vague-word rule, then the missing-topic rule. */
export function applyRules(points: Point[], request: string, answers: Pick<Answer, 'id' | 'answer'>[]): Point[] {
  const seen = new Set<string>();
  const out = points.map((p) => checkPoint(p, request, answers)).filter((p) => !seen.has(p.id) && seen.add(p.id));
  for (const need of REQUIRED) {
    if (out.some((p) => p.topic === need.topic)) continue;
    out.push({ id: `need-${need.topic}`, topic: need.topic, label: need.label, text: '', status: 'missing', source: null, question: need.question, options: need.options, ask: true, flags: [], edited: false });
  }
  for (const p of out) {
    if ((p.status === 'unclear' || p.status === 'missing') && !p.question) p.question = REQUIRED.find((r) => r.topic === p.topic)?.question ?? `Can you tell us more about: ${p.label}?`;
  }
  return out;
}

/** Turns a client's answer into a point that quotes it. "Not sure yet" never settles anything. */
export function applyAnswer(p: Point, a: Pick<Answer, 'id' | 'answer'>): Point {
  if (a.answer === NOT_SURE) return { ...p, ask: false, flags: ['The client is not sure yet.'] };
  return checkPoint({ ...p, status: 'confirmed', text: `${p.label}: ${a.answer}`, source: { kind: 'answer', quote: a.answer, answerId: a.id }, ask: false, edited: false }, '', [a]);
}

export const isOpen = (p: Point) => p.status === 'unclear' || p.status === 'missing';
export const toAsk = (points: Point[]) => points.filter((p) => isOpen(p) && p.ask && p.question).sort(byImportance);
/** What the client checks at delivery: settled deliverables, including the freelancer's once both have agreed. */
export const checklist = (points: Point[]) => {
  // An answer such as "No" settles a point but leaves nothing to deliver.
  const settled = points.filter((p) => !isOpen(p) && !(p.source?.kind === 'answer' && /^(?:no|nope|nahi|nahin|not needed)(?![\p{L}\p{N}])/iu.test(p.source.quote)));
  return settled.filter((p) => p.topic !== 'budget' && p.topic !== 'content' && p.topic !== 'revisions' && p.topic !== 'deadline');
};
