export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();
export const onUnauthorized = (fn: Listener) => {
  unauthorizedListeners.add(fn);
  return () => void unauthorizedListeners.delete(fn);
};

async function request<T>(method: string, url: string, body?: unknown, form?: FormData): Promise<T> {
  const headers: Record<string, string> = { 'x-bp-csrf': '1' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body: form ?? (body === undefined ? undefined : JSON.stringify(body)), credentials: 'same-origin' });
  } catch {
    // The request never reached the server (offline, dropped connection).
    throw new ApiError(0, 'network', 'No connection to B&P right now.');
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/login')) unauthorizedListeners.forEach((l) => l());
    throw new ApiError(res.status, data?.error ?? 'error', data?.message ?? 'Something went wrong.', data?.details);
  }
  return data as T;
}

export const api = {
  get: <T = any>(url: string) => request<T>('GET', url),
  post: <T = any>(url: string, body: unknown = {}) => request<T>('POST', url, body),
  put: <T = any>(url: string, body: unknown = {}) => request<T>('PUT', url, body),
  patch: <T = any>(url: string, body: unknown = {}) => request<T>('PATCH', url, body),
  del: <T = any>(url: string) => request<T>('DELETE', url),
  upload: <T = any>(url: string, file: Blob, filename: string) => {
    const fd = new FormData();
    fd.append('file', file, filename);
    return request<T>('POST', url, undefined, fd);
  },
};

export const isNetworkError = (e: unknown) => e instanceof ApiError && e.status === 0;
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
export function errorList(e: unknown): string[] {
  if (e instanceof ApiError && Array.isArray(e.details)) {
    return e.details.map((d) => (typeof d === 'string' ? d : (d?.message ?? JSON.stringify(d))));
  }
  return [errorText(e)];
}
