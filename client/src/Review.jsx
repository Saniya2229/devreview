import { useEffect, useRef, useState } from "react";
import { HttpAgent } from "@ag-ui/client";
import { api, useApi } from "./api.js";
import { reviewLink, total } from "./util.js";

const uid = () => crypto.randomUUID();
const blank = { messages: [], steps: [], tools: [], running: false, loaded: false, fresh: false, draft: "idle", draftText: null, draftError: "", postedUrl: null };

const call = (t) => (t.name === "draftReply" ? "draftReply(…)" : `${t.name}(${Object.values(t.args ?? {}).map((v) => JSON.stringify(v)).join(", ")})`);
function outcome(t) {
  if (t.result == null) return "Working…";
  if (t.result.startsWith("ERROR:")) return t.result.slice(7);
  if (t.name === "draftReply") return "Draft ready below, not posted yet";
  if (t.name === "readFile") return `Returned ${t.result.split("\n").filter((l) => /^\d+: /.test(l)).length} lines`;
  if (t.name === "getFileDiff") return `Returned ${t.result.split("\n").length - 1} lines of changes`;
  try {
    const v = JSON.parse(t.result);
    if (Array.isArray(v)) return `Returned ${v.length} ${v.length === 1 ? "item" : "items"}`;
  } catch { /* not a list */ }
  return "Done";
}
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
  const detail = useApi(chosen ? `/api/reviews/${chosen.repo.split("/").map(encodeURIComponent).join("/")}/${chosen.number}` : null);

  const [selectedId, setSelectedId] = useState(null);
  const [filter, setFilter] = useState("All");
  const [chats, setChats] = useState({});
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const [chatError, setChatError] = useState("");
  const agents = useRef({});
  const end = useRef(null);

  const pr = chosen && detail.status === "ok" && detail.data.number === chosen.number && detail.data.repo.toLowerCase() === chosen.repo.toLowerCase() ? detail.data : null;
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
  const chatQuery = chosen && selected ? `repo=${encodeURIComponent(chosen.repo)}&number=${chosen.number}&finding=${selected.id}` : null;
  useEffect(() => {
    if (!chatQuery || chats[key]?.loaded) return undefined;
    let cancelled = false;
    api(`/api/chat?${chatQuery}`)
      .then(({ messages }) => { if (!cancelled) patch(key, (c) => (c.loaded ? c : { ...c, loaded: true, messages: messages.map((m, i) => ({ id: `saved${i}`, ...m })) })); })
      .catch(() => { if (!cancelled) patch(key, (c) => ({ ...c, loaded: true })); });
    return () => { cancelled = true; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSelectedId(null); setFilter("All"); }, [chosen?.repo, chosen?.number]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [chat.messages, chat.steps, chat.draft]);

  async function ask(question) {
    const f = selected, k = key;
    if (!f || !question || chat.running) return;
    setText("");
    const agent = (agents.current[k] ??= new HttpAgent({
      url: "/agent", threadId: uid(),
      initialMessages: chat.messages.map(({ id, role, content }) => ({ id, role, content })),
    }));
    // Old tool results can be long, and the server does not need them again.
    agent.setMessages(agent.messages.filter((m) => (m.role === "user" || m.role === "assistant") && m.content));
    agent.addMessage({ id: uid(), role: "user", content: question });
    setChatError("");
    patch(k, (c) => ({ ...c, messages: [...agent.messages], steps: [], tools: [], running: true, fresh: true, draft: "idle", draftText: null, draftError: "", postedUrl: null }));
    const finding = { file: f.path ?? "", line: f.line, title: f.title, severity: f.severity, category: f.category ?? "", body: f.body };
    try {
      await agent.runAgent({ forwardedProps: { finding, pr: { repo: chosen.repo, number: chosen.number, findingId: f.id } } }, {
        onMessagesChanged: ({ messages }) => patch(k, (c) => ({ ...c, messages: messages.filter((m) => (m.role === "user" || m.role === "assistant") && m.content) })),
        onToolCallStartEvent: ({ event }) => patch(k, (c) => ({ ...c, tools: [...c.tools, { id: event.toolCallId, name: event.toolCallName, args: null, result: null }] })),
        onToolCallEndEvent: ({ event, toolCallArgs }) => patch(k, (c) => ({ ...c, tools: c.tools.map((t) => (t.id === event.toolCallId ? { ...t, args: toolCallArgs } : t)) })),
        onToolCallResultEvent: ({ event }) => patch(k, (c) => ({ ...c, tools: c.tools.map((t) => (t.id === event.toolCallId ? { ...t, result: event.content } : t)) })),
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
  // The agent writes a draft with its draftReply tool. Nothing reaches GitHub until Approve.
  const draftTool = chat.tools.findLast((t) => t.name === "draftReply" && t.args?.text && t.result && !t.result.startsWith("ERROR:"));
  const showDraft = chat.fresh && !chat.running && draftTool && chat.draft !== "rejected";
  const draft = chat.draftText ?? draftTool?.args.text ?? "";
  const setDraft = (s) => patch(key, (c) => ({ ...c, draft: s }));
  async function approve() {
    const k = key, reply = draft.trim();
    if (!reply) { patch(k, (c) => ({ ...c, draftError: "The reply is empty." })); return; }
    patch(k, (c) => ({ ...c, draft: "posting", draftError: "" }));
    try {
      const body = JSON.stringify({ repo: chosen.repo, number: chosen.number, findingId: selected.id, text: reply });
      const r = await api("/api/replies", { method: "POST", headers: { "Content-Type": "application/json" }, body });
      patch(k, (c) => ({ ...c, draft: "posted", postedUrl: r.url }));
    } catch (e) {
      if (e.message !== "Signed out") patch(k, (c) => ({ ...c, draft: "idle", draftError: e.message }));
    }
  }
  async function clearChat() {
    setChatError("");
    try {
      await api(`/api/chat?${chatQuery}`, { method: "DELETE" });
      delete agents.current[key];
      setChats((all) => ({ ...all, [key]: { ...blank, loaded: true } }));
    } catch (e) {
      if (e.message !== "Signed out") setChatError(`Could not clear the chat: ${e.message}`);
    }
  }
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
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
          <div><h2>Review agent</h2><div className="mut">{selected ? `Talking about: ${selected.title}` : "Pick a finding to talk about it."}</div></div>
          {visible.length > 0 && <button className="btn sm alt" onClick={clearChat} disabled={chat.running}>Clear chat</button>}
        </div>
        {chatError && <p role="alert" className="warn" style={{ margin: 0 }}>{chatError}</p>}
        <div className="chat" aria-live="polite">
          {selected && visible.length === 0 && <p className="mut">Ask a question about this finding. Try “Explain this simply”. I read the code of this pull request, then answer.</p>}
          {visible.map((m, i) => (
            <div key={m.id} style={{ display: "contents" }}>
              <div className={m.role === "user" ? "bu" : "ba"}>{m.role === "user" ? m.content : <Rich text={m.content} />}</div>
              {i === lastUser && chat.steps.length > 0 && (
                <>
                  <div className="tl">{chat.steps.map((s) => <div key={s.name}><i className={"dn" + (s.done ? "" : " run")} />{s.name}</div>)}</div>
                  {chat.tools.map((t) => (
                    <div key={t.id} className="tool">
                      <code>{call(t)}</code>
                      <div className={"mut" + (t.result?.startsWith("ERROR:") ? " err" : "")}>{outcome(t)}</div>
                    </div>
                  ))}
                </>
              )}
            </div>
          ))}
          {showDraft && (
            <div className="dr">
              <div className="mut">Draft reply for GitHub, posted only after you approve</div>
              {chat.draft === "posted" ? (
                <div role="status">Posted to GitHub. {chat.postedUrl && <a href={chat.postedUrl} target="_blank" rel="noreferrer"><b>View reply</b></a>}</div>
              ) : chat.draft === "edit" ? (
                <>
                  <textarea aria-label="Edit draft reply" value={draft} onChange={(e) => patch(key, (c) => ({ ...c, draftText: e.target.value }))} />
                  <div><button className="btn sm" onClick={() => setDraft("idle")}>Save</button></div>
                </>
              ) : (
                <>
                  <div>{draft}</div>
                  {chat.draftError && <p role="alert" className="warn" style={{ margin: 0 }}>{chat.draftError}</p>}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button className="btn sm" onClick={approve} disabled={chat.draft === "posting"}>{chat.draft === "posting" ? "Posting…" : "Approve"}</button>
                    <button className="btn sm alt" onClick={() => setDraft("edit")} disabled={chat.draft === "posting"}>Edit</button>
                    <button className="btn sm alt" style={{ border: 0 }} onClick={() => setDraft("rejected")} disabled={chat.draft === "posting"}>Reject</button>
                  </div>
                </>
              )}
            </div>
          )}
          <div ref={end} />
        </div>
        {selected && (
          <div><button className="btn sm alt" onClick={() => ask("Please draft a short, polite reply to CodeRabbit about this finding.")} disabled={chat.running || !chat.loaded}>Draft a reply</button></div>
        )}
        <form className="ask" onSubmit={(e) => { e.preventDefault(); ask(text.trim()); }}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask about this finding" aria-label="Ask about this finding" disabled={chat.running || !selected || !chat.loaded} />
          <button className="go" disabled={chat.running || !selected || !chat.loaded || !text.trim()} aria-label="Send">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
          </button>
        </form>
      </aside>
    </main>
  );
}
