import type { Point } from '../shared/types';
import { applyRules } from '../shared/rules';

export const DEMO_REQUEST = `Hi, need a modern website for my bakery. Home, menu and contact page. Online ordering also maybe. Need it ASAP, before 14 Feb if possible. I'll send the photos.`;

const p = (id: string, topic: Point['topic'], label: string, status: Point['status'], text: string, quote: string, question = '', options: string[] = []): Point =>
  ({ id, topic, label, status, text, source: quote ? { kind: 'request', quote } : null, question, options, ask: status !== 'confirmed', flags: [], edited: false });

/** A prepared example, so the demo works even when the AI does not. It passes through the same rules. */
export const demoPoints = () => applyRules([
  p('d1', 'deliverables', 'Three pages', 'confirmed', 'A home page, a menu page and a contact page.', 'Home, menu and contact page'),
  p('d2', 'content', 'Photos', 'confirmed', 'The client sends the photos.', "I'll send the photos"),
  p('d3', 'deliverables', 'Online ordering', 'unclear', 'Online ordering might be included.', 'Online ordering also maybe', 'Should online ordering be included?', ['Yes, include it', 'No']),
  p('d4', 'deadline', 'Deadline', 'unclear', 'Wanted before 14 February.', 'before 14 Feb if possible', 'Is 14 February a fixed date?', ['Yes, before 14 February', 'No, any time in February']),
  p('d5', 'style', 'Style', 'unclear', 'The client wants it to look modern.', 'modern website', 'Can you name or link one website whose look you like?'),
  p('d6', 'content', 'Menu text', 'missing', '', '', 'Who will write the menu text and prices?', ['I will send it', 'Please write it for me']),
], DEMO_REQUEST, []);
