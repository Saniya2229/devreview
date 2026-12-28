import { Router, json } from "express";
import { getConfig } from "./config.js";
import { backfillRepo } from "./backfill.js";
import { parseComment } from "./findings.js";
import { createMemoryChats } from "./chats.js";
import { createMemoryPrefs } from "./prefs.js";
import { createMemoryReplies } from "./replies.js";

export function createReviewsRouter({ requireLogin, github, store, appAuth, sessions, prefs = createMemoryPrefs(), chats = createMemoryChats(), replies = createMemoryReplies(), backfill = backfillRepo }) {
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

  // The only place where Pullora writes to GitHub. It runs only when the person presses Approve.
  const posting = new Set();
  const MAX_PER_HOUR = 20;
  router.post("/api/replies", requireLogin, json({ limit: "20kb" }), async (req, res) => {
    if (req.get("x-requested-with") !== "pullora") return res.sendStatus(403);
    const { repo, number, findingId, text } = req.body ?? {};
    const body = typeof text === "string" ? text.trim() : "";
    const goodRepo = typeof repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(repo) && !repo.split("/").some((p) => p === "." || p === "..");
    if (!goodRepo || !Number.isInteger(number) || number < 1 || !Number.isInteger(findingId) || findingId < 1) {
      return res.status(400).json({ error: "repo, number and findingId are needed" });
    }
    if (!body) return res.status(400).json({ error: "The reply is empty." });
    if (body.length > 2000) return res.status(400).json({ error: "The reply is too long (2000 letters at most)." });

    const repos = await myRepos(req, res);
    if (!repos) return;
    const match = repos.find((r) => r.fullName.toLowerCase() === repo.toLowerCase());
    if (!match) return res.status(404).json({ error: "Repository not found among your connected repositories." });
    const pr = await store.get(match.fullName, number);
    if (!pr?.items.some((i) => i.kind === "inline" && i.id === findingId)) {
      return res.status(404).json({ error: "That CodeRabbit comment is not saved for this pull request." });
    }

    const who = userKey(req);
    const already = await replies.find(who, match.fullName, number, findingId, body);
    if (already) return res.json({ ok: true, duplicate: true, ...already });

    const lock = `${who}|${match.fullName.toLowerCase()}|${number}|${findingId}`;
    if (posting.has(lock)) return res.status(409).json({ error: "This reply is already being posted. Wait a moment." });
    if ((await replies.count(who, 3600000)) >= MAX_PER_HOUR) {
      return res.status(429).json({ error: `You have posted ${MAX_PER_HOUR} replies in the last hour. Try again later.` });
    }
    posting.add(lock);
    try {
      const posted = await github.postReply(req.session.token, match.fullName, number, findingId, body);
      try {
        await replies.record(who, req.session.user.login, match.fullName, number, findingId, body, posted);
      } catch (error) { console.error("[reply] posted, but could not be recorded:", error.message); }
      console.log(`[reply] posted to ${match.fullName}#${number} (comment ${findingId})`);
      res.json({ ok: true, duplicate: false, ...posted });
    } catch (error) {
      if (error.status === 401) {
        sessions.destroy(req.session.id);
        return res.status(401).json({ error: "session_expired" });
      }
      console.error(`[reply] GitHub refused (${error.status}):`, error.detail || error.message);
      const known = {
        403: "GitHub refused to post the reply. The app needs the Pull requests permission set to Read and write, and you need access to this repository.",
        404: "GitHub could not find that comment. It may have been deleted.",
        422: `GitHub did not accept this reply.${error.detail ? " " + error.detail : ""}`,
      };
      res.status(known[error.status] ? error.status : 502).json({ error: known[error.status] ?? "GitHub could not post the reply. Try again in a moment." });
    } finally {
      posting.delete(lock);
    }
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
