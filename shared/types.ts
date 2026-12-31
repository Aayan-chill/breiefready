export type Topic = 'deliverables' | 'content' | 'deadline' | 'budget' | 'revisions' | 'acceptance' | 'style' | 'other';
/** "proposed" is anything the freelancer added. It is theirs until the client agrees to the version. */
export type Status = 'confirmed' | 'unclear' | 'missing' | 'proposed';

export interface Source {
  kind: 'request' | 'answer';
  quote: string;
  answerId?: string;
}
export interface Point {
  id: string;
  topic: Topic;
  label: string;
  text: string;
  status: Status;
  source: Source | null;
  question: string;
  options: string[];
  ask: boolean;
  /** Plain-language notes on what our own rules did to this point. */
  flags: string[];
  /** The freelancer changed the wording. Shown to the client. */
  edited: boolean;
}
export interface Answer { id: string; version: number; point_id: string; question: string; answer: string; created_at: string }
export interface Version {
  n: number; title: string; points: Point[]; fingerprint: string; made_by: 'freelancer' | 'client'; created_at: string;
  freelancer_agreed_at: string | null; client_agreed_at: string | null; locked_at: string | null;
}
export interface ItemCheck { pointId: string; ok: boolean; note: string }
export interface Handover {
  id: string; kind: 'sample' | 'delivery'; link: string; note: string; created_at: string;
  result: 'approved' | 'changes' | null; reply: string; items: ItemCheck[]; replied_at: string | null;
}
export interface Extra {
  id: string; text: string; suggestion: 'in' | 'extra' | 'unsure'; point_id: string | null; reason: string;
  checked_by: 'ai' | 'rules'; decision: 'in' | 'extra' | null; created_at: string;
}
export interface OrderEvent { id: number; who: string; what: string; detail: string; created_at: string }
export type Stage = 'draft' | 'shared' | 'agreed' | 'in_progress' | 'delivered' | 'accepted';

export interface OrderView {
  role: 'freelancer' | 'client';
  title: string; request: string; sortedBy: 'none' | 'ai' | 'rules' | 'demo'; stage: Stage; isDemo: boolean;
  currentVersion: number; agreedVersion: number | null; deleteRequestedBy: string | null; createdAt: string;
  versions: Version[]; answers: Answer[]; events: OrderEvent[]; handovers: Handover[];
  /** Freelancer only */
  draft?: Point[]; rev?: number; clientToken?: string; extras?: Extra[];
}
