const BASE = import.meta.env.VITE_API_URL || "http://localhost:8000";
export const auth = {
  get token() { return localStorage.getItem("token"); },
  set(t) { localStorage.setItem("token", t); },
  clear() { localStorage.removeItem("token"); },
};
export async function api(path, opts = {}) {
  const res = await fetch(BASE + path, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json", ...(auth.token ? { Authorization: "Bearer " + auth.token } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Something went wrong");
  return data;
}
