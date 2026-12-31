// Used when the AI is slow, down or returns nonsense. It only copies the client's own sentences and never rewords them.
import type { Point, Topic } from './types';
import { REQUIRED, applyRules, findQuote, vagueWords } from './rules';

const MONTH = '(?:jan|feb|mar|apr|may(?!be)|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*';
const DAY = '(?:mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow|tonight|today|kal|month end|end of (?:the )?month|next (?:week|month)|this (?:week|weekend|month)';
/** Topics where a short piece of the sentence is enough. */
const PIECES: [Topic, string, RegExp][] = [
  ['deadline', 'Deadline', new RegExp(`(?:(?:by|before|on|till|until|within|in)\\s+)?(?:the\\s+)?(?:\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?|${DAY}|\\d+\\s+(?:days?|weeks?|months?|din|hafte))(?:\\s+(?:tak|se pehle))?|\\basap\\b|as soon as possible|\\burgent(?:ly)?\\b|\\bjaldi\\b`, 'i')],
  ['budget', 'Budget', /(?:budget[^.,;\n]{0,20}?)?(?:₹|rs\.?|inr|\$|usd|€)\s?\d[\d,.]*\d?\s?k?|\d[\d,]*\s?k?\s?(?:rs\b|rupees|inr|usd|dollars|₹)|budget[^.,;\n]{0,15}\d[\d,]*\s?k?|(?:low|small|tight|limited)\s+budget/i],
  ['revisions', 'Rounds of changes', /(?:\d+|one|two|three|unlimited)\s+(?:rounds?(?: of (?:changes|revisions|edits))?|revisions?|edits)/i],
];
const WHOLE: [Topic, string, RegExp][] = [
  ['content', 'Text, photos and files', /\b(?:i|we)(?:'ll| will|’ll)?\s+(?:can\s+)?(?:send|share|provide|give|mail|write)|\b(?:footage|photos?|text|content|files?|clips?)\b.*\b(?:ready|attached|main bhej|bhej)|\bbhej\b/i],
  ['acceptance', 'What counts as finished', /\b(?:must|should|has to|needs to)\s+(?:work|open|load|run|be able)/i],
  ['style', 'Look and style', /\b(?:style|look|feel|theme|colou?rs?|font|vibe|modern|minimal|aesthetic)\b/i],
  ['deliverables', 'What is delivered', /\b(?:website|site|page|pages|app|logo|poster|banner|video|reels?|shorts?|article|blog|post|posts|design|brochure|flyer|menu|deck|ppt|presentation|edit|thumbnail|card|invite|script|translation|store|form|need|want|chahiye|banana|banwana)\b/i],
];

export function basicSort(request: string): Point[] {
  const points: Point[] = [];
  let n = 0;
  const add = (topic: Topic, label: string, quote: string) => {
    const at = findQuote(quote, request);
    if (!at) return;
    const need = REQUIRED.find((r) => r.topic === topic);
    const open = vagueWords(request, at).length > 0;
    points.push({
      id: `b${++n}`, topic, label, text: at.exact, status: open ? 'unclear' : 'confirmed', source: { kind: 'request', quote: at.exact },
      question: open ? `You wrote “${at.exact}”. ${topic === 'deadline' ? 'Is there an exact date you need this by?' : topic === 'style' ? 'Can you name or link one example you like?' : 'Can you be more exact about this?'}` : '',
      options: need && topic === 'revisions' ? need.options : [], ask: open, flags: [], edited: false,
    });
  };
  for (const raw of request.split(/(?<=[.!?])\s+|\n+/)) {
    const sentence = raw.trim().replace(/[.!?]+$/, '');
    if (sentence.length < 4 || points.length > 20) continue;
    let piece = false;
    for (const [topic, label, re] of PIECES) {
      const m = sentence.match(re);
      if (m) { add(topic, label, m[0].trim().replace(/[,.]+$/, '')); piece = true; }
    }
    const whole = WHOLE.find(([, , re]) => re.test(sentence));
    const words = sentence.split(/\s+/).length;
    if (whole && (!piece || words > 7)) add(whole[0], whole[1], sentence.slice(0, 300));
    else if (!whole && !piece && words > 2 && !/^(?:hi|hello|hey|thanks|thank you|namaste|dear)\b/i.test(sentence)) add('other', 'Also mentioned', sentence.slice(0, 300));
  }
  return applyRules(points, request, []);
}

/** A short name for the order, taken from the message. */
export function basicTitle(request: string): string {
  const m = request.match(/\b(?:need|want|looking for|make|create|build|design)\s+(?:an?\s+|the\s+|some\s+)?([^.,!?\n]{3,50})/i);
  const t = (m?.[1] ?? request.replace(/\s+/g, ' ')).trim().slice(0, 50);
  return t.charAt(0).toUpperCase() + t.slice(1);
}
