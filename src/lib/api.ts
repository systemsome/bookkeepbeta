const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '');

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers, credentials: 'include' });
  let body: any = null;
  try { body = await res.json(); } catch {}
  if (!res.ok) throw new ApiError(body?.message || `请求失败 (${res.status})`, res.status, body?.code);
  return body as T;
}

export const api = {
  me: () => request<any>('/auth/me'),
  login: (username: string, password: string) =>
    request<any>('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  register: (payload: any) =>
    request<any>('/auth/register', { method: 'POST', body: JSON.stringify(payload) }),
  demo: () => request<any>('/auth/demo', { method: 'POST' }),
  logout: () => request<any>('/auth/logout', { method: 'POST' }),
  unlock: (password: string) =>
    request<any>('/auth/verify-password', { method: 'POST', body: JSON.stringify({ password }) }),
  changePassword: (oldPassword: string, newPassword: string) =>
    request<any>('/auth/change-password', { method: 'POST', body: JSON.stringify({ oldPassword, newPassword }) }),
  changePin: (pinCode: string) =>
    request<any>('/auth/change-pin', { method: 'POST', body: JSON.stringify({ pinCode }) }),
  updateProfile: (updates: any) =>
    request<any>('/auth/profile', { method: 'PATCH', body: JSON.stringify(updates) }),
  getData: () => request<any>('/data'),
  putAccounts: (accounts: any[]) =>
    request<any>('/data/accounts', { method: 'PUT', body: JSON.stringify({ accounts }) }),
  putTransactions: (transactions: any[]) =>
    request<any>('/data/transactions', { method: 'PUT', body: JSON.stringify({ transactions }) }),
  clearData: () => request<any>('/data', { method: 'DELETE' }),
  migrate: (payload: any) =>
    request<any>('/auth/migrate', { method: 'POST', body: JSON.stringify(payload) }),
};
