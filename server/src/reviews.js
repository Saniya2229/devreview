import { Router, json } from "express";
import { getConfig } from "./config.js";
import { backfillRepo } from "./backfill.js";
import { parseComment } from "./findings.js";
import { createMemoryChats } from "./chats.js";
import { createMemoryPrefs } from "./prefs.js";

export function createReviewsRouter({ requireLogin, github, store, appAuth, sessions, prefs = createMemoryPrefs(), chats = createMemoryChats(), backfill = backfillRepo }) {
  const router = Router();

  // Only repositories this user can see on GitHub. Answers the request itself when that fails.
  async function myRepos(req, res) {
    try {
      return await github.listRepos(req.session.token);
    } catch (err) {
      if (err.status === 401) {
        sessions.destroy(req.session.id);
        res.status(401).json({ error: "session_expired" });
      } else {
        console.error("Repo check failed:", err.message);
        res.status(502).json({ error: "Could not check your repositories on GitHub. Try again." });
      }
      return null;
    }
  }

  router.get("/api/reviews", requireLogin, async (req, res) => {
    const repos = await myRepos(req, res);
    if (repos) res.json({ reviews: await store.list(new Set(repos.map((r) => r.fullName.toLowerCase()))) });
  });

  const total = (p) => p.counts.inline + p.counts.reviews + p.counts.summaries;

  router.get("/api/dashboard", requireLogin, async (req, res) => {
    const repos = await myRepos(req, res);
    if (!repos) return;
    const list = await store.list(new Set(repos.map((r) => r.fullName.toLowerCase())));
    const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
    res.json({
      repositories: repos.length,
      reviewedThisWeek: list.filter((p) => total(p) > 0 && Date.parse(p.updatedAt) >= weekAgo).length,
      serious: list.reduce((n, p) => n + p.severity.critical + p.severity.major, 0),
      waiting: list.filter((p) => total(p) === 0 && p.state === "open").length,
      recent: list.filter((p) => total(p) > 0).slice(0, 4),
    });
  });

  const userKey = (req) => req.session.user.id ?? req.session.user.login;

  router.get("/api/prefs", requireLogin, async (req, res) => {
    res.json({ autoReview: await prefs.get(userKey(req)) });
  });

  // Saved conversations with the review agent: one per person, pull request and finding.
  async function chatTarget(req, res) {
    const repo = String(req.query.repo ?? "");
    const number = Number(req.query.number);
    const findingId = req.query.finding === undefined ? 0 : Number(req.query.finding);
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split("/").some((p) => p === "." || p === "..") || !Number.isInteger(number) || number < 1 || !Number.isInteger(findingId) || findingId < 0) {
      res.status(400).json({ error: "repo, number and finding are needed" });
      return null;
    }
    const repos = await myRepos(req, res);
    if (!repos) return null;
    const match = repos.find((r) => r.fullName.toLowerCase() === repo.toLowerCase());
    if (!match) { res.status(404).json({ error: "Repository not found among your connected repositories." }); return null; }
    return { repo: match.fullName, number, findingId };
  }

  router.get("/api/chat", requireLogin, async (req, res) => {
    const t = await chatTarget(req, res);
    if (t) res.json({ messages: await chats.load(userKey(req), t.repo, t.number, t.findingId) });
  });

  router.delete("/api/chat", requireLogin, async (req, res) => {
    if (req.get("x-requested-with") !== "pullora") return res.sendStatus(403);
    const t = await chatTarget(req, res);
    if (!t) return;
    await chats.clear(userKey(req), t.repo, t.number, t.findingId);
    res.sendStatus(204);
  });

  router.put("/api/prefs/auto-review", requireLogin, json({ limit: "10kb" }), async (req, res) => {
    if (req.get("x-requested-with") !== "pullora") return res.sendStatus(403);
    const { repoId, enabled } = req.body ?? {};
    if (!Number.isInteger(repoId) || typeof enabled !== "boolean") return res.status(400).json({ error: "repoId and enabled are required" });
    const repos = await myRepos(req, res);
    if (!repos) return;
    if (!repos.some((r) => r.id === repoId)) return res.status(404).json({ error: "Repository not found among your connected repositories." });
    await prefs.set(userKey(req), req.session.user.login, repoId, enabled);
    res.json({ ok: true });
  });

  router.get("/api/reviews/:owner/:repo/:number", requireLogin, async (req, res) => {
    const repos = await myRepos(req, res);
    if (!repos) return;
    const fullName = `${req.params.owner}/${req.params.repo}`;
    const found = repos.some((r) => r.fullName.toLowerCase() === fullName.toLowerCase());
    const review = found ? await store.get(fullName, Number(req.params.number)) : null;
    if (!review) return res.status(404).json({ error: "No saved review for this pull request." });
    res.json({ ...review, items: review.items.map((i) => (i.kind === "inline" ? { ...i, finding: parseComment(i.body) } : i)) });
  });

  router.post("/api/backfill", requireLogin, json({ limit: "10kb" }), async (req, res) => {
    if (req.get("x-requested-with") !== "pullora") return res.sendStatus(403);
    if (!appAuth.isConfigured()) {
      return res.status(400).json({ error: "GITHUB_APP_ID and the private key are not set in .env yet." });
    }
    const repos = await myRepos(req, res);
    if (!repos) return;
    const wanted = req.body?.all === true
      ? repos.slice(0, 10)
      : repos.filter((r) => r.fullName.toLowerCase() === String(req.body?.repo ?? "").toLowerCase());
    if (wanted.length === 0) return res.status(404).json({ error: "Repository not found among your connected repositories." });

    const total = { repos: 0, pulls: 0, imported: 0, errors: [] };
    for (const repo of wanted) {
      try {
        const done = await backfill({ auth: appAuth, store, fullName: repo.fullName, botLogin: getConfig().botLogin });
        total.repos++; total.pulls += done.pulls; total.imported += done.imported;
      } catch (err) {
        console.error(`Import failed for ${repo.fullName}:`, err.message);
        total.errors.push({ repo: repo.fullName, message: err.message });
      }
    }
    res.json(total);
  });

  return router;
}
