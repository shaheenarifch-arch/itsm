import { createMock, HttpError } from './mock';
import { createApiAdapter } from './adapter';
export { HttpError };

export const API_URL: string = import.meta.env.VITE_API_URL || 'https://itsm-api.getservices.ai';
export const USE_MOCK: boolean = !!import.meta.env.VITE_MOCK;

const TOKEN_KEY = 'itsm.token';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export type Transport = (method: string, path: string, body?: unknown) => Promise<any>;

// The ITSM API uses an httpOnly session cookie (no token in JS), so requests
// carry credentials. itsm.getservices.ai and itsm-api.getservices.ai are the
// same site, so the SameSite=Lax cookie is sent.
const http: Transport = async (method, path, body) => {
  let res: Response;
  try {
    res = await fetch(API_URL + path, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    // Only a real network failure lands here; the API's own errors keep their own message below.
    throw new HttpError(0, "Can't reach the service desk. Check your connection and try again.");
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const e = data?.error;
    throw new HttpError(res.status, (typeof e === 'object' ? e?.message : e) || data?.message || res.statusText || 'Request failed');
  }
  return data;
};

let transport: Transport = USE_MOCK ? createMock() : createApiAdapter(http);
/** Tests (or alternative backends) can swap the transport. */
export const setTransport = (t: Transport) => { transport = t; };
export const useFreshMock = () => { transport = createMock(0); };

export const api = {
  get: <T,>(path: string) => transport('GET', path) as Promise<T>,
  post: <T,>(path: string, body: unknown) => transport('POST', path, body) as Promise<T>,
  patch: <T,>(path: string, body: unknown) => transport('PATCH', path, body) as Promise<T>,
  del: <T,>(path: string) => transport('DELETE', path) as Promise<T>,
};

export const qs = (params: Record<string, string | undefined>) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : '';
};
