import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { reviews } from "./data.js";

const links = [["dashboard", "Dashboard"], ["repos", "Repositories"], ["review", "Review"], ["history", "History"]];
const SAMPLE = "Sample data: real reviews arrive in Phase 5.";

export function Logo({ big }) {
  return (
    <a className={"logo" + (big ? " big" : "")} href="#/" aria-label="Pullora">
      <img src="/logo.png" alt="" />
      <span className="wm"><b className="w1">P</b><b className="w2">ull</b><i className="w3">ora</i></span>
    </a>
  );
}

export function Nav({ route, user, onSignOut }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (e.key === "Escape" || (e.type === "mousedown" && !box.current?.contains(e.target))) setOpen(false); };
    document.addEventListener("keydown", close);
    document.addEventListener("mousedown", close);
    return () => { document.removeEventListener("keydown", close); document.removeEventListener("mousedown", close); };
  }, [open]);

  return (
    <nav className="nav" aria-label="Main">
      <Logo />
      {links.map(([key, text]) => (
        <a key={key} href={`#/${key}`} className={"pill" + (route === key ? " on" : "")} aria-current={route === key ? "page" : undefined}>{text}</a>
      ))}
      <div className="acct" ref={box}>
        <button className="me" aria-label="Account menu" aria-expanded={open} onClick={() => setOpen(!open)}>
          {user.avatarUrl && !broken ? <img src={user.avatarUrl} alt="" onError={() => setBroken(true)} /> : user.login[0].toUpperCase()}
        </button>
        {open && (
          <div className="menu">
            <div><b>{user.login}</b><div className="mut">Signed in with GitHub</div></div>
            <button onClick={onSignOut}>Sign out</button>
          </div>
        )}
      </div>
    </nav>
  );
}

const MESSAGES = {
  denied: "GitHub did not approve the sign in. Try again and choose Authorize.",
  state: "The sign in check failed. Please try again.",
  failed: "Signing in failed. Please try again.",
  config: "The GitHub App is not set up yet. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET to the .env file, then restart the server.",
};

export function Login({ ended }) {
  const [error] = useState(() => new URLSearchParams(location.search).get("error"));
  const [configured, setConfigured] = useState(true);
  const shapes = "1 2 4 3 2 5 6 1 8 7 3 4 5 2 1 6 7 3 8 4".split(" ");
  useEffect(() => {
    if (location.search) history.replaceState(null, "", location.pathname + location.hash);
    fetch("/api/health").then((r) => r.json()).then((d) => setConfigured(d.githubConfigured), () => {});
  }, []);
  const message = MESSAGES[error] ?? (!configured ? MESSAGES.config : null);

  return (
    <main className="lg">
      <div className="g" aria-hidden="true">{shapes.map((k, i) => <i key={i} className={"k" + k} />)}</div>
      <div className="side">
        <Logo big />
        <h1 style={{ fontSize: 44 }}>{ended ? "Welcome back" : "Sign in to Pullora"}</h1>
        {ended && !message && (
          <div className="warn" role="status" style={{ maxWidth: 460 }}>
            <b>Your session ended.</b>
            <div className="mut" style={{ color: "#023047" }}>For your safety you were signed out. Sign in again to continue.</div>
          </div>
        )}
        {message && <div className="warn" role="alert" style={{ maxWidth: 460 }}>{message}</div>}
        {!ended && (
          <p className="mut" style={{ fontSize: 18, margin: 0, maxWidth: 460 }}>
            One click with your GitHub account. You choose which repositories your agent can see.
          </p>
        )}
        <a className="btn" href="/auth/github" style={{ fontSize: 18, padding: "18px 32px", alignSelf: "flex-start" }}>Continue with GitHub</a>
        {ended ? (
          <span className="mut">If GitHub says access was denied, try again and choose Authorize.</span>
        ) : (
          <div className="card" style={{ background: "#EEF3F4", maxWidth: 480, display: "flex", flexDirection: "column", gap: 10 }}>
            <b>What Pullora can do</b>
            <div className="ok"><i />Read pull requests in repositories you choose</div>
            <div className="ok"><i />Reply on GitHub only after you approve</div>
            <div className="ok"><i />Never change or merge your code</div>
          </div>
        )}
      </div>
    </main>
  );
}

const PrName = ({ r }) => (r.link ? <a href="#/review"><b>{r.pr}</b></a> : <b>{r.pr}</b>);

export function Dashboard({ user }) {
  const tiles = [["Repositories", 4, "#1B7F99", "#fff"], ["Reviews this week", 27, "#023047", "#fff"], ["Critical issues", 3, "#FB8500", "#023047"], ["Waiting for review", 2, "#FFB703", "#023047"]];
  return (
    <main style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div className="row">
        <div><h1>Welcome back, {user.login}</h1><div className="mut">{SAMPLE}</div></div>
        <a className="btn" href="#/repos">Connect repository</a>
      </div>
      <div className="tiles">
        {tiles.map(([label, n, bg, color]) => (
          <div key={label} className="tile" style={{ background: bg, color }}><span>{label}</span><b>{n}</b></div>
        ))}
      </div>
      <section className="card">
        <h2>Recent reviews</h2>
        {reviews.slice(0, 4).map((r) => (
          <div key={r.pr} className="rv">
            <PrName r={r} /><span className="mut">{r.repo}</span>
            <span><span className={"tag " + r.tone}>{r.tag}</span></span><span className="mut">{r.status}</span>
          </div>
        ))}
      </section>
    </main>
  );
}

const PREFS = "pullora.autoReview";
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS)) ?? {}; } catch { return {}; } };

function Connect({ user, installUrl }) {
  const steps = [["Install the Pullora app on GitHub", "GitHub asks which account to use."], ["Choose the repositories to review", "Pick all of them, or only a few."], ["Come back here", "Your repositories appear automatically."]];
  return (
    <main style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div><h1>Connect your first repository</h1><div className="mut">Signed in as {user.login}. No repositories are connected yet.</div></div>
      <div className="cn">
        <section className="card">
          {steps.map(([title, text], i) => (
            <div key={title} className="st"><i>{i + 1}</i><div><b>{title}</b><div className="mut">{text}</div></div></div>
          ))}
          <div style={{ paddingTop: 12 }}>
            {installUrl
              ? <a className="btn" href={installUrl} style={{ fontSize: 18, padding: "16px 30px" }}>Install on GitHub</a>
              : <p role="alert" className="warn" style={{ margin: 0 }}>Add GITHUB_APP_SLUG to the .env file (the name in your app’s GitHub address), then restart the server.</p>}
          </div>
        </section>
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div className="card" style={{ background: "#8ECAE6" }}><b>You stay in control</b><p style={{ margin: "8px 0 0" }}>Remove access at any time in your GitHub settings.</p></div>
          <div className="card" style={{ background: "#FFB703" }}><b>Tip: add CodeRabbit too</b><p style={{ margin: "8px 0 0" }}>Install CodeRabbit on the same repositories. It writes the reviews that your agent explains.</p></div>
        </div>
      </div>
    </main>
  );
}

export function Repos({ user }) {
  const [state, setState] = useState({ status: "loading" });
  const [prefs, setPrefs] = useState(loadPrefs);
  const [imp, setImp] = useState({ busy: false, text: "" });
  const load = useCallback(async () => {
    setState((s) => ({ ...s, status: "loading" }));
    try {
      setState({ status: "ok", ...(await api("/api/repos")) });
    } catch (e) {
      if (e.message !== "Signed out") setState({ status: "error", message: e.message });
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function importReviews() {
    setImp({ busy: true, text: "" });
    try {
      const r = await api("/api/backfill", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true }) });
      const problem = r.errors.length ? ` Could not import ${r.errors[0].repo}: ${r.errors[0].message}` : "";
      setImp({ busy: false, text: `Imported ${r.imported} CodeRabbit ${r.imported === 1 ? "comment" : "comments"} from ${r.pulls} pull ${r.pulls === 1 ? "request" : "requests"}.${problem}` });
    } catch (e) {
      if (e.message !== "Signed out") setImp({ busy: false, text: e.message });
    }
  }

  const manual = (r) => !r.private && r.stars < 10;
  const isOn = (r) => prefs[r.id] ?? !manual(r);
  const toggle = (r) => {
    const next = { ...prefs, [r.id]: !isOn(r) };
    setPrefs(next);
    try { localStorage.setItem(PREFS, JSON.stringify(next)); } catch { /* storage may be blocked */ }
  };
  const note = (r) => (isOn(r) ? "Reviews every new pull request" : manual(r) ? "Needs a manual trigger: fewer than 10 stars" : "Paused");

  if (state.status === "ok" && state.repos.length === 0) return <Connect user={user} installUrl={state.installUrl} />;
  const syncedAt = state.syncedAt && new Date(state.syncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <main style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div className="row">
        <div>
          <h1>Repositories</h1>
          <div className="mut">
            {state.status === "ok" ? `${state.repos.length} ${state.repos.length === 1 ? "repository" : "repositories"} synced from GitHub at ${syncedAt}.` : "Choose where your agent reviews pull requests."}
          </div>
        </div>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <button className="btn alt" onClick={load} disabled={state.status === "loading"}>Sync from GitHub</button>
          {state.status === "ok" && <button className="btn alt" onClick={importReviews} disabled={imp.busy}>{imp.busy ? "Importing…" : "Import reviews"}</button>}
          {state.installUrl && <a className="btn" href={state.installUrl}>Add or remove on GitHub</a>}
        </div>
      </div>
      {imp.text && <p role="status" className="warn" style={{ margin: 0 }}>{imp.text} <a href="/api/reviews" target="_blank" rel="noreferrer"><b>View saved data</b></a></p>}
      {state.status === "loading" && !state.repos && <p className="card empty mut" role="status">Loading repositories from GitHub…</p>}
      {state.status === "error" && (
        <p className="warn" role="alert" style={{ margin: 0 }}>{state.message} <button className="btn sm" onClick={load}>Try again</button></p>
      )}
      {state.repos && (
        <section className="card">
          {state.repos.map((r) => (
            <div key={r.id} className="rp">
              <div><b>{r.name}</b><div className="mut">{note(r)}</div></div>
              <span><span className={"tag " + (r.private ? "t4" : "t3")}>{r.private ? "Private" : "Public"}</span></span>
              <span className="mut">{r.owner}</span>
              <span className="mut">Auto review</span>
              <button className={"sw" + (isOn(r) ? " on" : "")} role="switch" aria-checked={isOn(r)} aria-label={`Auto review for ${r.name}`} onClick={() => toggle(r)} />
            </div>
          ))}
        </section>
      )}
    </main>
  );
}

export function History() {
  const [filter, setFilter] = useState("All");
  const rows = reviews.filter((r) => filter === "All" || r.status === filter);
  return (
    <main style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div className="row">
        <div><h1>Review history</h1><div className="mut">{SAMPLE}</div></div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {["All", "Done", "Running", "Failed"].map((f) => (
            <button key={f} className={"pill" + (filter === f ? " on" : "")} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>
          ))}
        </div>
      </div>
      <section className="card tw">
        <table>
          <thead><tr><th>Date</th><th>Repository</th><th>Pull request</th><th>Status</th><th>Issues</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.pr}><td>{r.date}</td><td>{r.repo}</td><td><PrName r={r} /></td><td>{r.status}</td><td><span className={"tag " + r.tone}>{r.tag}</span></td></tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="empty mut">No reviews with this status.</p>}
      </section>
    </main>
  );
}
