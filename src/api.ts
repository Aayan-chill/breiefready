import type { OrderView } from '../shared/types';

export class ApiError extends Error { constructor(message: string, public code: string) { super(message); } }

async function call<T>(method: string, path: string, key: string | null, body?: unknown): Promise<T> {
  let res: Response;
  try {
    // The private key travels in a header and the page keeps it after "#", so it never lands in a web address log.
    res = await fetch(`/api/${path}`, { method, headers: { ...(key ? { 'x-order-key': key } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new ApiError('We could not reach BriefReady. Check your internet connection and try again.', 'offline'); }
  const data: any = await res.json().catch(() => null);
  if (!res.ok || !data) throw new ApiError(data?.error ?? 'Something went wrong. Please try again.', data?.code ?? 'server');
  return data;
}
export const newOrder = (text: string) => call<{ key: string }>('POST', 'orders', null, { text });
export const newDemo = () => call<{ key: string }>('POST', 'demo', null, {});
export const getOrder = (side: 'f' | 'c', key: string) => call<OrderView>('GET', side, key);
export const act = (side: 'f' | 'c', key: string, action: string, body: unknown = {}) => call<OrderView & { deleted?: boolean }>('POST', `${side}/${action}`, key, body);

export interface Recent { key: string; title: string; at: string }
const STORE = 'briefready.orders';
export function recent(): Recent[] { try { const v = JSON.parse(localStorage.getItem(STORE) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
export function remember(r: Recent) { try { localStorage.setItem(STORE, JSON.stringify([r, ...recent().filter((x) => x.key !== r.key)].slice(0, 12))); } catch { /* private browsing */ } }
export function forget(key: string) { try { localStorage.setItem(STORE, JSON.stringify(recent().filter((x) => x.key !== key))); } catch { /* private browsing */ } }
