import { useEffect, useRef, useState } from "react";
import { HttpAgent } from "@ag-ui/client";
import { api, useApi } from "./api.js";
import { reviewLink, total } from "./util.js";

const uid = () => crypto.randomUUID();
const blank = { messages: [], steps: [], running: false, draft: "idle", draftText: null };
const cls = (level) => (level === "Critical" ? "crit" : level === "Major" ? "maj" : "min");
const group = (level) => (level === "Critical" || level === "Major" ? level : "Other");

function Rich({ text }) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("`") && part.length > 2 ? <code key={i}>{part.slice(1, -1)}</code>
      : part.startsWith("**") && part.length > 4 ? <b key={i}>{part.slice(2, -2)}</b> : part);
}

export default function Review({ params }) {
  const list = useApi("/api/reviews");
  const prs = list.data?.reviews ?? [];
  const wantRepo = params.get("repo"), wantNumber = Number(params.get("number"));
  const chosen = prs.find((p) => p.repo === wantRepo && p.number === wantNumber) ?? prs.find((p) => total(p) > 0) ?? prs[0] ?? null;
  const detail = useApi(chosen ? `/api/reviews/${chosen.repo.split("/").map(encodeURIComponent).join("/")}/${chosen.number}` : "/api/reviews");

  const [selectedId, setSelectedId] = useState(null);
  const [filter, setFilter] = useState("All");
  const [chats, setChats] = useState({});
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const agents = useRef({});
  const end = useRef(null);

  const pr = chosen && detail.status === "ok" && detail.data.number === chosen.number ? detail.data : null;
  const findings = (pr?.items ?? []).filter((i) => i.kind === "inline").map((i) => ({ ...i.finding, id: i.id, path: i.path, line: i.line, body: i.body, url: i.url }));
  const selected = findings.find((f) => f.id === selectedId) ?? findings[0] ?? null;
  const key = selected ? `${chosen.repo}#${chosen.number}:${selected.id}` : "none";
  const chat = chats[key] ?? blank;
  const patch = (k, fn) => setChats((all) => ({ ...all, [k]: fn(all[k] ?? blank) }));

  useEffect(() => {
    fetch("/api/health")
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((d) => setProblem(d.aiKey ? "" : "Add GEMINI_API_KEY to the .env file, then restart the server."))
      .catch(() => setProblem("Server not reachable. Run “npm run server”, then reload."));
  }, []);
  useEffect(() => { setSelectedId(null); setFilter("All"); }, [chosen?.repo, chosen?.number]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [chat.messages, chat.steps, chat.draft]);

  async function send(e) {
    e.preventDefault();
    const f = selected, k = key, question = text.trim();
    if (!f || !question || chat.running) return;
    setText("");
    const agent = (agents.current[k] ??= new HttpAgent({ url: "/agent", threadId: uid() }));
    agent.addMessage({ id: uid(), role: "user", content: question });
    patch(k, (c) => ({ ...c, messages: [...agent.messages], steps: [], running: true, draft: "idle", draftText: null }));
    const finding = { file: f.path ?? "", line: f.line, title: f.title, severity: f.severity, category: f.category ?? "", body: f.body };
    try {
      await agent.runAgent({ forwardedProps: { finding } }, {
        onMessagesChanged: ({ messages }) => patch(k, (c) => ({ ...c, messages: [...messages] })),
        onStepStartedEvent: ({ event }) => patch(k, (c) => ({ ...c, steps: [...c.steps, { name: event.stepName, done: false }] })),
        onStepFinishedEvent: ({ event }) => patch(k, (c) => ({ ...c, steps: c.steps.map((s) => (s.name === event.stepName ? { ...s, done: true } : s)) })),
      });
    } catch (error) {
      if (/401/.test(error.message)) window.dispatchEvent(new Event("pullora:unauthorized"));
      patch(k, (c) => ({ ...c, messages: [...c.messages, { id: uid(), role: "assistant", content: `Sorry, the agent could not be reached.\n${error.message}` }] }));
    } finally {
      patch(k, (c) => ({ ...c, running: false, steps: c.steps.map((s) => ({ ...s, done: true })) }));
    }
  }

  const count = (g) => findings.filter((f) => group(f.severity) === g).length;
  const shown = findings.filter((f) => filter === "All" || group(f.severity) === filter);
  const visible = chat.messages.filter((m) => (m.role === "user" || m.role === "assistant") && m.content);
  const lastUser = visible.map((m) => m.role).lastIndexOf("user");
  const answered = !chat.running && visible.length > lastUser + 1 && visible[visible.length - 1].role === "assistant";
  const draft = chat.draftText ?? (selected ? `Thanks, I will look into this: ${selected.title}` : "");
  const setDraft = (s) => patch(key, (c) => ({ ...c, draft: s }));
  const busy = list.status === "loading" && !list.data;

  return (
    <main className="two">
      <section className="left" aria-label="Findings">
        {busy && <p className="card empty mut" role="status">Loading reviews…</p>}
        {list.status === "error" && <p className="warn" role="alert" style={{ margin: 0 }}>{list.message} <button className="btn sm" onClick={list.reload}>Try again</button></p>}
        {list.data && prs.length === 0 && (
          <p className="card empty mut">
            No CodeRabbit reviews are saved yet. Open a pull request, or press <b>Import reviews</b> on the <a href="#/repos"><b>Repositories</b></a> page.
          </p>
        )}
        {chosen && (
          <>
            <div>
              <label className="mut" htmlFor="pr">Pull request</label>
              <div><select id="pr" className="sel" value={`${chosen.repo}#${chosen.number}`} onChange={(e) => { const [r, n] = e.target.value.split("#"); location.hash = reviewLink({ repo: r, number: n }); }}>
                {prs.map((p) => <option key={p.repo + p.number} value={`${p.repo}#${p.number}`}>{p.repo} #{p.number} {p.title ?? ""}</option>)}
              </select></div>
              <h1 style={{ marginTop: 10 }}>{chosen.title ?? `Pull request #${chosen.number}`}</h1>
              <div className="mut">
                {chosen.repo} #{chosen.number}{chosen.author ? ` by ${chosen.author}` : ""}{chosen.state ? `, ${chosen.state}` : ""}. {chosen.counts.inline} {chosen.counts.inline === 1 ? "finding" : "findings"}, {chosen.counts.reviews} {chosen.counts.reviews === 1 ? "review" : "reviews"}, {chosen.counts.summaries} {chosen.counts.summaries === 1 ? "summary" : "summaries"}.
                {chosen.url && <> <a href={chosen.url} target="_blank" rel="noreferrer"><b>Open on GitHub</b></a></>}
              </div>
            </div>
            {problem && <p role="alert" className="warn" style={{ margin: 0 }}>{problem}</p>}
            {detail.status === "error" && <p className="warn" role="alert" style={{ margin: 0 }}>{detail.message} <button className="btn sm" onClick={detail.reload}>Try again</button></p>}
            {detail.status === "loading" && !pr && <p className="card empty mut" role="status">Loading findings…</p>}
            {pr && findings.length === 0 && <p className="card empty mut">CodeRabbit left no line comments on this pull request.</p>}
            {findings.length > 0 && (
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                {[["All", `All ${findings.length}`], ["Critical", `Critical ${count("Critical")}`], ["Major", `Major ${count("Major")}`], ["Other", `Other ${count("Other")}`]].map(([k, label]) => (
                  <button key={k} className={"pill" + (filter === k ? " on" : "")} aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</button>
                ))}
              </div>
            )}
            {shown.map((f) => (
              <button key={f.id} className={"ft " + cls(f.severity)} aria-pressed={selected?.id === f.id} onClick={() => setSelectedId(f.id)}>
                <span><span className="tag t4">{f.severity}</span> <span className="mut">{f.path ?? "General"}{f.line ? ` line ${f.line}` : ""}</span></span>
                <b>{f.title}</b>
                {f.excerpt && <span className="cb txt">{f.excerpt}</span>}
              </button>
            ))}
          </>
        )}
      </section>

      <aside className="card ag" aria-label="Review agent">
        <div><h2>Review agent</h2><div className="mut">{selected ? `Talking about: ${selected.title}` : "Pick a finding to talk about it."}</div></div>
        <div className="chat" aria-live="polite">
          {selected && visible.length === 0 && <p className="mut">Ask a question about this finding. Try “Explain this simply”. I use CodeRabbit’s comment to answer.</p>}
          {visible.map((m, i) => (
            <div key={m.id} style={{ display: "contents" }}>
              <div className={m.role === "user" ? "bu" : "ba"}>{m.role === "user" ? m.content : <Rich text={m.content} />}</div>
              {i === lastUser && chat.steps.length > 0 && (
                <div className="tl">{chat.steps.map((s) => <div key={s.name}><i className={"dn" + (s.done ? "" : " run")} />{s.name}</div>)}</div>
              )}
            </div>
          ))}
          {answered && chat.draft !== "rejected" && (
            <div className="dr">
              <div className="mut">Draft reply for GitHub, posted only after you approve</div>
              {chat.draft === "edit" ? (
                <>
                  <textarea aria-label="Edit draft reply" value={draft} onChange={(e) => patch(key, (c) => ({ ...c, draftText: e.target.value }))} />
                  <div><button className="btn sm" onClick={() => setDraft("idle")}>Save</button></div>
                </>
              ) : chat.draft === "approved" ? (
                <div role="status">Approved. Nothing was sent to GitHub yet: posting arrives in Phase 7.</div>
              ) : (
                <>
                  <div>{draft}</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button className="btn sm" onClick={() => setDraft("approved")}>Approve</button>
                    <button className="btn sm alt" onClick={() => setDraft("edit")}>Edit</button>
                    <button className="btn sm alt" style={{ border: 0 }} onClick={() => setDraft("rejected")}>Reject</button>
                  </div>
                </>
              )}
            </div>
          )}
          <div ref={end} />
        </div>
        <form className="ask" onSubmit={send}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask about this finding" aria-label="Ask about this finding" disabled={chat.running || !selected} />
          <button className="go" disabled={chat.running || !selected || !text.trim()} aria-label="Send">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
          </button>
        </form>
      </aside>
    </main>
  );
}
