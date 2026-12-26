import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Login, Dashboard, Repos, History, Nav } from "./pages.jsx";
import Review from "./Review.jsx";
import "./index.css";

const PUBLIC = ["login", "ended"];
const PAGES = { dashboard: Dashboard, repos: Repos, review: Review, history: History };
const getRoute = () => {
  const [name, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  return { name: name || "login", params: new URLSearchParams(query) };
};

function App() {
  const [route, setRoute] = useState(getRoute);
  const [user, setUser] = useState(undefined); // undefined = still checking
  const expired = useRef(false);

  useEffect(() => {
    fetch("/api/me").then((r) => r.json()).then((d) => setUser(d.user), () => setUser(null));
    const onHash = () => { setRoute(getRoute()); window.scrollTo(0, 0); };
    const onUnauthorized = () => { expired.current = true; setUser(null); };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("pullora:unauthorized", onUnauthorized);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("pullora:unauthorized", onUnauthorized);
    };
  }, []);

  const name = route.name;
  const known = PUBLIC.includes(name) || name in PAGES;
  useEffect(() => {
    if (user === undefined) return;
    if (user && (!known || PUBLIC.includes(name))) location.hash = "#/dashboard";
    else if (!user && !PUBLIC.includes(name)) location.hash = expired.current ? "#/ended" : "#/login";
    if (user) expired.current = false;
  }, [user, name, known]);

  async function signOut() {
    await fetch("/auth/logout", { method: "POST", headers: { "X-Requested-With": "pullora" } }).catch(() => {});
    setUser(null);
    location.hash = "#/login";
  }

  if (user === undefined) return <p className="boot" role="status">Loading…</p>;
  if (!user) return PUBLIC.includes(name) ? <Login ended={name === "ended"} /> : null;
  const Page = PAGES[name];
  if (!Page) return null;
  return (
    <div className="pg">
      <Nav route={name} user={user} onSignOut={signOut} />
      <Page user={user} params={route.params} />
    </div>
  );
}

createRoot(document.getElementById("root")).render(<StrictMode><App /></StrictMode>);
