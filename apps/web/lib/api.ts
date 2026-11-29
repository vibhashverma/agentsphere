export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public requestId?: string) { super(message); }
}

const store = {
  get: (k: string) => (typeof window === "undefined" ? null : window.localStorage.getItem(k)),
  set: (k: string, v: string) => window.localStorage.setItem(k, v),
  clear: () => { window.localStorage.removeItem("access"); window.localStorage.removeItem("refresh"); },
};
export const session = {
  isLoggedIn: () => !!store.get("access"),
  save: (a: string, r: string) => { store.set("access", a); store.set("refresh", r); },
  clear: store.clear,
};

async function refresh(): Promise<boolean> {
  const rt = store.get("refresh");
  if (!rt) return false;
  const r = await fetch("/api/v1/auth/refresh", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: rt }) });
  if (!r.ok) { store.clear(); return false; }
  const j = await r.json();
  session.save(j.accessToken, j.refreshToken);
  return true;
}

export async function api<T = any>(path: string, init: { method?: string; body?: unknown; form?: FormData; headers?: Record<string, string> } = {}, retried = false): Promise<T> {
  const headers: Record<string, string> = { ...init.headers };
  const token = store.get("access");
  if (token) headers.authorization = `Bearer ${token}`;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`/api/v1${path}`, { method: init.method ?? "GET", headers, body: init.form ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined) });
  if (res.status === 401 && !retried && token && (await refresh())) return api<T>(path, init, true);
  if (res.status === 204) return undefined as T;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? "error", json?.error?.message ?? "Request failed", json?.error?.request_id);
  return json as T;
}
