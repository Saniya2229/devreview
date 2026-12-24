import { randomBytes } from "node:crypto";
import { Router } from "express";
import { getConfig, githubReady, installUrl } from "./config.js";
import { SESSION_COOKIE, cookie, readCookie, safeEqual } from "./sessions.js";

const STATE_COOKIE = "pullora_state";
const EIGHT_HOURS = 8 * 3600;

export function createRouter({ sessions, github }) {
  const router = Router();
  const secure = () => getConfig().appUrl.startsWith("https");

  const requireLogin = (req, res, next) => {
    req.session = sessions.fromRequest(req);
    if (!req.session) return res.status(401).json({ error: "not_signed_in" });
    next();
  };

  router.get("/auth/github", (req, res) => {
    const c = getConfig();
    if (!githubReady(c)) return res.redirect("/?error=config#/login");
    const state = randomBytes(16).toString("hex");
    res.append("Set-Cookie", cookie(STATE_COOKIE, state, { maxAge: 600, secure: secure() }));
    const query = new URLSearchParams({ client_id: c.clientId, redirect_uri: `${c.appUrl}/auth/github/callback`, state });
    res.redirect(`https://github.com/login/oauth/authorize?${query}`);
  });

  router.get("/auth/github/callback", async (req, res) => {
    const c = getConfig();
    const { code, state, error } = req.query;
    const saved = readCookie(req, STATE_COOKIE);
    res.append("Set-Cookie", cookie(STATE_COOKIE, "", { maxAge: 0, secure: secure() }));

    if (error) return res.redirect("/?error=denied#/login");
    if (!githubReady(c)) return res.redirect("/?error=config#/login");
    if (typeof code !== "string" || typeof state !== "string" || !saved || !safeEqual(state, saved)) {
      return res.redirect("/?error=state#/login");
    }
    try {
      const { token, expiresIn } = await github.exchangeCode({
        clientId: c.clientId, clientSecret: c.clientSecret, code, redirectUri: `${c.appUrl}/auth/github/callback`,
      });
      const user = await github.getUser(token);
      const seconds = Math.min(EIGHT_HOURS, expiresIn || EIGHT_HOURS);
      const sid = sessions.create({ token, user: { id: user.id, login: user.login, avatarUrl: user.avatar_url } }, seconds * 1000);
      res.append("Set-Cookie", cookie(SESSION_COOKIE, sid, { maxAge: seconds, secure: secure() }));
      res.redirect("/#/repos");
    } catch (err) {
      console.error("Login failed:", err.message);
      res.redirect("/?error=failed#/login");
    }
  });

  // GitHub sends people here after they install the app.
  router.get("/auth/installed", (req, res) => res.redirect("/#/repos"));

  router.post("/auth/logout", (req, res) => {
    if (req.get("x-requested-with") !== "pullora") return res.sendStatus(403);
    const session = sessions.fromRequest(req);
    if (session) sessions.destroy(session.id);
    res.append("Set-Cookie", cookie(SESSION_COOKIE, "", { maxAge: 0, secure: secure() }));
    res.sendStatus(204);
  });

  // Always answers 200: "not signed in" is a normal answer here, not an error.
  router.get("/api/me", (req, res) => res.json({ user: sessions.fromRequest(req)?.user ?? null }));

  router.get("/api/repos", requireLogin, async (req, res) => {
    try {
      const repos = await github.listRepos(req.session.token);
      res.json({ repos, installUrl: installUrl(getConfig()), syncedAt: new Date().toISOString() });
    } catch (err) {
      if (err.status === 401) {
        sessions.destroy(req.session.id);
        return res.status(401).json({ error: "session_expired" });
      }
      console.error("Repo sync failed:", err.message);
      res.status(502).json({ error: "Could not load repositories from GitHub. Try Sync again." });
    }
  });

  return { router, requireLogin };
}
