import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Login, Dashboard, Repos, History, Nav } from "./pages.jsx";
import Review from "./Review.jsx";
import "./index.css";

const PUBLIC = ["login", "ended"];
const PAGES = { dashboard: Dashboard, repos: Repos, review: Review, history: History };
const getRoute = () => location.hash.replace(/^#\/?/, "") || "login";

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

  const known = PUBLIC.includes(route) || route in PAGES;
  useEffect(() => {
    if (user === undefined) return;
    if (user && (!known || PUBLIC.includes(route))) location.hash = "#/dashboard";
    else if (!user && !PUBLIC.includes(route)) location.hash = expired.current ? "#/ended" : "#/login";
    if (user) expired.current = false;
  }, [user, route, known]);

  async function signOut() {
    await fetch("/auth/logout", { method: "POST", headers: { "X-Requested-With": "pullora" } }).catch(() => {});
    setUser(null);
    location.hash = "#/login";
  }

  if (user === undefined) return <p className="boot" role="status">Loading…</p>;
  if (!user) return PUBLIC.includes(route) ? <Login ended={route === "ended"} /> : null;
  const Page = PAGES[route];
  if (!Page) return null;
  return (
    <div className="pg">
      <Nav route={route} user={user} onSignOut={signOut} />
      <Page user={user} />
    </div>
  );
}

createRoot(document.getElementById("root")).render(<StrictMode><App /></StrictMode>);
