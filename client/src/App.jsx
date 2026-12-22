import { useEffect, useState } from "react";
import { CopilotChat, useAgentContext } from "@copilotkit/react-core/v2";
import { findings } from "./findings.js";

const colors = { Critical: "text-red-400", Major: "text-amber-400" };

export default function App() {
  const [selected, setSelected] = useState(findings[0]);
  const [problem, setProblem] = useState("");

  useAgentContext({ description: "Finding the user selected in users.js", value: JSON.stringify(selected) });

  useEffect(() => {
    fetch("/api/health")
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data) => setProblem(data.aiKey ? "" : "Add GEMINI_API_KEY to .env, then restart the server."))
      .catch(() => setProblem("Server not reachable. Run “npm run server”, then reload."));
  }, []);

  return (
    <div className="grid min-h-screen bg-slate-900 text-slate-100 md:h-screen md:grid-cols-[11rem_1fr_26rem]">
      <nav aria-label="Main" className="border-slate-700 p-4 md:border-r">
        <p className="text-xl font-semibold">DevReview</p>
        <ul className="mt-6 space-y-2">
          <li aria-current="page" className="rounded bg-slate-800 px-3 py-2">Review</li>
          <li className="px-3 py-2 text-slate-500">Repos (soon)</li>
          <li className="px-3 py-2 text-slate-500">History (soon)</li>
        </ul>
      </nav>

      <main className="overflow-auto p-6">
        <h1 className="text-2xl font-semibold">Add user helpers #1</h1>
        <p className="mt-1 text-sm text-slate-400">devreview-test, sample data</p>
        {problem && <p role="alert" className="mt-4 border-l-4 border-amber-400 pl-3">{problem}</p>}
        <ul className="mt-6 space-y-3">
          {findings.map((f) => (
            <li key={f.id}>
              <button
                onClick={() => setSelected(f)}
                aria-pressed={selected.id === f.id}
                className="w-full rounded-lg border border-slate-700 p-4 text-left hover:bg-slate-800 aria-pressed:border-sky-400 aria-pressed:bg-slate-800"
              >
                <span className={colors[f.severity]}>{f.severity}</span>
                <span className="ml-3 text-sm text-slate-400">users.js line {f.line}</span>
                <span className="mt-1 block font-medium">{f.title}</span>
                <code className="mt-2 block overflow-x-auto text-sm text-slate-300">{f.code}</code>
              </button>
            </li>
          ))}
        </ul>
      </main>

      <aside aria-label="Review agent" className="flex h-[70vh] min-h-0 flex-col border-slate-700 md:h-auto md:border-l">
        <h2 className="border-b border-slate-700 p-4 font-semibold">Review agent</h2>
        <div className="min-h-0 flex-1">
          <CopilotChat agentId="devreview" />
        </div>
      </aside>
    </div>
  );
}
