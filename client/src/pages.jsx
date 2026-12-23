import { useState } from "react";
import { reviews, repoList } from "./data.js";

const links = [["dashboard", "Dashboard"], ["repos", "Repositories"], ["review", "Review"], ["history", "History"]];
const SOON = "Connecting repositories arrives in Phase 3, with the GitHub App.";

export function Nav({ route }) {
  return (
    <nav className="nav" aria-label="Main">
      <span className="logo">DevReview</span>
      {links.map(([key, text]) => (
        <a key={key} href={`#/${key}`} className={"pill" + (route === key ? " on" : "")} aria-current={route === key ? "page" : undefined}>{text}</a>
      ))}
      <span className="me" title="Saniya2229">S</span>
    </nav>
  );
}

export function Login() {
  const shapes = "1 2 4 3 2 5 6 1 8 7 3 4 5 2 1 6 7 3 8 4".split(" ");
  return (
    <main className="lg">
      <div className="g" aria-hidden="true">{shapes.map((k, i) => <i key={i} className={"k" + k} />)}</div>
      <div className="side">
        <span className="logo">DevReview</span>
        <h1 style={{ fontSize: 44 }}>Sign in to DevReview</h1>
        <p className="mut" style={{ fontSize: 18, margin: 0, maxWidth: 440 }}>
          Connect GitHub and let your review agent explain every pull request, one finding at a time.
        </p>
        <button className="btn" style={{ fontSize: 18, padding: "18px 32px", alignSelf: "flex-start" }}
          onClick={() => { location.hash = "#/dashboard"; }}>Continue with GitHub</button>
        <span className="mut">Your agent only reads the repositories you choose. It posts to GitHub only after you approve.</span>
      </div>
    </main>
  );
}

const PrName = ({ r }) => (r.link ? <a href="#/review"><b>{r.pr}</b></a> : <b>{r.pr}</b>);

export function Dashboard({ notify }) {
  const tiles = [["Repositories", 4, "#1B7F99", "#fff"], ["Reviews this week", 27, "#023047", "#fff"], ["Critical issues", 3, "#FB8500", "#023047"], ["Waiting for review", 2, "#FFB703", "#023047"]];
  return (
    <main style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div className="row">
        <div><h1>Welcome back</h1><div className="mut">Here is what your agent reviewed this week.</div></div>
        <button className="btn" onClick={() => notify(SOON)}>Connect repository</button>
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

export function Repos({ notify }) {
  const [repos, setRepos] = useState(repoList);
  const [q, setQ] = useState("");
  const shown = repos.filter((r) => r.name.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (name) => setRepos((list) => list.map((r) => (r.name === name ? { ...r, on: !r.on } : r)));
  const note = (r) => (r.on ? "Reviews every new pull request" : r.manual ? "Needs a manual trigger: fewer than 10 stars" : "Paused");
  return (
    <main style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div className="row">
        <div><h1>Repositories</h1><div className="mut">Choose where your agent reviews pull requests.</div></div>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <input className="inp" type="search" placeholder="Search repositories" aria-label="Search repositories" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn" onClick={() => notify(SOON)}>Connect repository</button>
        </div>
      </div>
      <section className="card">
        {shown.length === 0 && <p className="empty mut">No repositories match “{q}”.</p>}
        {shown.map((r) => (
          <div key={r.name} className="rp">
            <div><b>{r.name}</b><div className="mut">{note(r)}</div></div>
            <span><span className={"tag " + r.tone}>{r.lang}</span></span>
            <span className="mut">{r.count} {r.count === 1 ? "review" : "reviews"}</span>
            <span className="mut">Auto review</span>
            <button className={"sw" + (r.on ? " on" : "")} role="switch" aria-checked={r.on} aria-label={`Auto review for ${r.name}`} onClick={() => toggle(r.name)} />
          </div>
        ))}
      </section>
    </main>
  );
}

export function History() {
  const [filter, setFilter] = useState("All");
  const rows = reviews.filter((r) => filter === "All" || r.status === filter);
  return (
    <main style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div className="row">
        <div><h1>Review history</h1><div className="mut">Every review your agent has seen.</div></div>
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
