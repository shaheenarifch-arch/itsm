import { createMock, HttpError } from './mock';
export { HttpError };

export const API_URL: string = import.meta.env.VITE_API_URL || 'https://itsm-api.getservices.ai';
export const USE_MOCK: boolean = !!import.meta.env.VITE_MOCK;

const TOKEN_KEY = 'itsm.token';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export type Transport = (method: string, path: string, body?: unknown) => Promise<any>;

const http: Transport = async (method, path, body) => {
  const token = getToken();
  const res = await fetch(API_URL + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new HttpError(res.status, data?.message || data?.error || res.statusText);
  return data;
};

let transport: Transport = USE_MOCK ? createMock() : http;
/** Tests (or alternative backends) can swap the transport. */
export const setTransport = (t: Transport) => { transport = t; };
export const useFreshMock = () => { transport = createMock(0); };

export const api = {
  get: <T,>(path: string) => transport('GET', path) as Promise<T>,
  post: <T,>(path: string, body: unknown) => transport('POST', path, body) as Promise<T>,
  patch: <T,>(path: string, body: unknown) => transport('PATCH', path, body) as Promise<T>,
};

export const qs = (params: Record<string, string | undefined>) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : '';
};
