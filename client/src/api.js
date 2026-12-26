import { useCallback, useEffect, useState } from "react";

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
export function useApi(path) {
  const [state, setState] = useState({ status: "loading" });
  const load = useCallback(async () => {
    setState((s) => ({ ...s, status: "loading" }));
    try {
      setState({ status: "ok", data: await api(path) });
    } catch (e) {
      if (e.message !== "Signed out") setState({ status: "error", message: e.message });
    }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}
