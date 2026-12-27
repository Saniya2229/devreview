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
export function useApi(path) {
  const [state, setState] = useState({ status: path ? "loading" : "idle" });
  const reqId = useRef(0);
  const load = useCallback(async () => {
    if (!path) {
      reqId.current += 1;
      setState({ status: "idle" });
      return;
    }
    const id = ++reqId.current;
    setState((s) => ({ ...s, status: "loading" }));
    try {
      const data = await api(path);
      if (id === reqId.current) setState({ status: "ok", data });
    } catch (e) {
      if (id === reqId.current && e.message !== "Signed out") setState({ status: "error", message: e.message });
    }
  }, [path]);
  useEffect(() => {
    load();
    return () => { reqId.current += 1; };
  }, [load]);
  return { ...state, reload: load };
}
