import { Router, json } from "express";
import { getConfig } from "./config.js";
import { backfillRepo } from "./backfill.js";

export function createReviewsRouter({ requireLogin, github, store, appAuth, sessions, backfill = backfillRepo }) {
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
    if (repos) res.json({ reviews: store.list(new Set(repos.map((r) => r.fullName.toLowerCase()))) });
  });

  router.get("/api/reviews/:owner/:repo/:number", requireLogin, async (req, res) => {
    const repos = await myRepos(req, res);
    if (!repos) return;
    const fullName = `${req.params.owner}/${req.params.repo}`;
    const found = repos.some((r) => r.fullName.toLowerCase() === fullName.toLowerCase());
    const review = found ? store.get(fullName, Number(req.params.number)) : null;
    if (!review) return res.status(404).json({ error: "No saved review for this pull request." });
    res.json(review);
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
