import { useCallback, useEffect, useRef, useState } from "react";

export async function api(path, options = {}) {
  const res = await fetch(path, { ...options, headers: { "X-Requested-With": "pullora", ...options.headers } });
  if (res.status === 401) {
    window.dispatchEvent(new Event("pullora:unauthorized"));
    throw new Error("Signed out");
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Server answered ${res.status}`);
  return res.status === 204 ? null : res.json();
}

// Loads a path and tells the page whether it is loading, failed or done.
// Pass null to load nothing. An older, slower answer can never replace a newer one.
export function useApi(path) {
  const [state, setState] = useState({ path, status: path ? "loading" : "idle" });
  const latest = useRef(0);
  const load = useCallback(async () => {
    const id = ++latest.current;
    if (!path) { setState({ path, status: "idle" }); return; }
    setState((s) => ({ path, status: "loading", data: s.path === path ? s.data : undefined }));
    try {
      const data = await api(path);
      if (id === latest.current) setState({ path, status: "ok", data });
    } catch (e) {
      if (id === latest.current && e.message !== "Signed out") setState({ path, status: "error", message: e.message });
    }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  // Anything left over from another path is hidden at once.
  const mine = state.path === path;
  return { status: mine ? state.status : path ? "loading" : "idle", data: mine ? state.data : undefined, message: mine ? state.message : undefined, reload: load };
}
