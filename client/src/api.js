export async function api(path, options = {}) {
  const res = await fetch(path, { ...options, headers: { "X-Requested-With": "pullora", ...options.headers } });
  if (res.status === 401) {
    window.dispatchEvent(new Event("pullora:unauthorized"));
    throw new Error("Signed out");
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Server answered ${res.status}`);
  return res.status === 204 ? null : res.json();
}
