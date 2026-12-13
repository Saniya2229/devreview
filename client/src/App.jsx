import { useEffect, useState } from "react";

const messages = {
  checking: "Checking the server…",
  ok: "Server connected. Phase 0 code is working.",
  down: "Server not reachable. Run “npm run server”, then reload this page.",
};

export default function App() {
  const [status, setStatus] = useState("checking");

  useEffect(() => {
    fetch("/api/health")
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data) => setStatus(data.status === "ok" ? "ok" : "down"))
      .catch(() => setStatus("down"));
  }, []);

  return (
    <main className="min-h-screen bg-slate-900 text-slate-100 p-8">
      <h1 className="text-3xl font-semibold">DevReview</h1>
      <p className="mt-2 text-slate-300">AI code review for your pull requests.</p>
      <p role="status" className="mt-8 border-l-4 border-sky-400 pl-4">
        {messages[status]}
      </p>
    </main>
  );
}
