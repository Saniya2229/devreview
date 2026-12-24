import { useEffect, useRef, useState } from "react";
import { HttpAgent } from "@ag-ui/client";
import { findings } from "./data.js";

const uid = () => crypto.randomUUID();
const blank = { messages: [], steps: [], tool: null, running: false, draft: "idle", draftText: null };

function Rich({ text }) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("`") && part.length > 2 ? <code key={i}>{part.slice(1, -1)}</code>
      : part.startsWith("**") && part.length > 4 ? <b key={i}>{part.slice(2, -2)}</b> : part);
}

export default function Review() {
  const [selected, setSelected] = useState(findings[2]);
  const [filter, setFilter] = useState("All");
  const [chats, setChats] = useState({});
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const agents = useRef({});
  const end = useRef(null);
  const chat = chats[selected.id] ?? blank;
  const patch = (id, fn) => setChats((all) => ({ ...all, [id]: fn(all[id] ?? blank) }));

  useEffect(() => {
    fetch("/api/health")
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((d) => setProblem(d.aiKey ? "" : "Add GEMINI_API_KEY to the .env file, then restart the server."))
      .catch(() => setProblem("Server not reachable. Run “npm run server”, then reload."));
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [chat.messages, chat.steps, chat.draft]);

  async function send(e) {
    e.preventDefault();
    const f = selected, question = text.trim();
    if (!question || chat.running) return;
    setText("");
    const agent = (agents.current[f.id] ??= new HttpAgent({ url: "/agent", threadId: uid() }));
    agent.addMessage({ id: uid(), role: "user", content: question });
    patch(f.id, (c) => ({ ...c, messages: [...agent.messages], steps: [], tool: null, running: true, draft: "idle", draftText: null }));
    const update = (fn) => patch(f.id, fn);
    try {
      await agent.runAgent({ forwardedProps: { finding: { file: f.file, line: f.line, title: f.title } } }, {
        onMessagesChanged: ({ messages }) => update((c) => ({ ...c, messages: [...messages] })),
        onStepStartedEvent: ({ event }) => update((c) => ({ ...c, steps: [...c.steps, { name: event.stepName, done: false }] })),
        onStepFinishedEvent: ({ event }) => update((c) => ({ ...c, steps: c.steps.map((s) => (s.name === event.stepName ? { ...s, done: true } : s)) })),
        onToolCallEndEvent: ({ toolCallName, toolCallArgs }) => update((c) => ({ ...c, tool: { name: toolCallName, args: toolCallArgs, lines: null } })),
        onToolCallResultEvent: ({ event }) => update((c) => ({ ...c, tool: c.tool && { ...c.tool, lines: event.content.split("\n").length } })),
      });
    } catch (error) {
      if (/401/.test(error.message)) window.dispatchEvent(new Event("pullora:unauthorized"));
      update((c) => ({ ...c, messages: [...c.messages, { id: uid(), role: "assistant", content: `Sorry, the agent could not be reached.\n${error.message}` }] }));
    } finally {
      update((c) => ({ ...c, running: false, steps: c.steps.map((s) => ({ ...s, done: true })) }));
    }
  }

  const shown = findings.filter((f) => filter === "All" || f.level === filter);
  const count = (l) => findings.filter((f) => f.level === l).length;
  const visible = chat.messages.filter((m) => (m.role === "user" || m.role === "assistant") && m.content);
  const lastUser = visible.map((m) => m.role).lastIndexOf("user");
  const answered = !chat.running && visible.length > lastUser + 1 && visible[visible.length - 1].role === "assistant";
  const args = chat.tool?.args ?? {};
  const draft = chat.draftText ?? selected.draft;
  const setDraft = (s) => patch(selected.id, (c) => ({ ...c, draft: s }));

  return (
    <main className="two">
      <section className="left" aria-label="Findings">
        <div>
          <div className="mut">devreview-test / Pull requests</div>
          <h1>Add user helpers #1</h1>
          <div className="mut">Saniya2229 wants to merge add-users into main. Reviewed by CodeRabbit (sample data).</div>
        </div>
        {problem && <p role="alert" className="warn" style={{ margin: 0 }}>{problem}</p>}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {[["All", `All ${findings.length}`], ["Critical", `Critical ${count("Critical")}`], ["Major", `Major ${count("Major")}`]].map(([key, label]) => (
            <button key={key} className={"pill" + (filter === key ? " on" : "")} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>
          ))}
        </div>
        {shown.map((f) => (
          <button key={f.id} className={"ft " + f.cls} aria-pressed={selected.id === f.id} onClick={() => setSelected(f)}>
            <span><span className="tag t4">{f.level}</span> <span className="mut">{f.file} line {f.line}</span></span>
            <b>{f.title}</b>
            <span className="cb"><code>{f.code}</code></span>
          </button>
        ))}
      </section>

      <aside className="card ag" aria-label="Review agent">
        <div><h2>Review agent</h2><div className="mut">Talking about: {selected.title}</div></div>
        <div className="chat" aria-live="polite">
          {visible.length === 0 && <p className="mut">Ask a question about this finding. Try “Explain this simply”. I read the code first, then answer.</p>}
          {visible.map((m, i) => (
            <div key={m.id} style={{ display: "contents" }}>
              <div className={m.role === "user" ? "bu" : "ba"}>{m.role === "user" ? m.content : <Rich text={m.content} />}</div>
              {i === lastUser && chat.steps.length > 0 && (
                <>
                  <div className="tl">
                    {chat.steps.map((s) => <div key={s.name}><i className={"dn" + (s.done ? "" : " run")} />{s.name}</div>)}
                  </div>
                  {chat.tool && (
                    <div className="tool">
                      <code>{chat.tool.name}("{args.file}", {args.from}, {args.to})</code>
                      {chat.tool.lines && <div className="mut">Returned {chat.tool.lines} lines</div>}
                    </div>
                  )}
                </>
              )}
            </div>
          ))}
          {answered && chat.draft !== "rejected" && (
            <div className="dr">
              <div className="mut">Draft reply for GitHub, posted only after you approve</div>
              {chat.draft === "edit" ? (
                <>
                  <textarea aria-label="Edit draft reply" value={draft} onChange={(e) => patch(selected.id, (c) => ({ ...c, draftText: e.target.value }))} />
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
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask about this finding" aria-label="Ask about this finding" disabled={chat.running} />
          <button className="go" disabled={chat.running || !text.trim()} aria-label="Send">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
          </button>
        </form>
      </aside>
    </main>
  );
}
