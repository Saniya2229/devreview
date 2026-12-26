import { createHmac, timingSafeEqual } from "node:crypto";
import { getConfig } from "./config.js";

const hmac = (secret, text) => "sha256=" + createHmac("sha256", secret).update(text).digest("hex");
const equal = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const esc = (c, upper) => {
  const h = c.charCodeAt(0).toString(16).padStart(4, "0");
  return "\\u" + (upper ? h.toUpperCase() : h);
};

// GitHub signs the exact bytes it sends. The smee.io helper re-writes the JSON before
// forwarding it, so we also try the escaped forms GitHub may have used. A form only
// passes if its signature matches OUR secret, so this is as safe as the exact check.
export function bodyForms(text) {
  const html = (upper) => text.replace(/[<>&\u2028\u2029]/g, (c) => esc(c, upper));
  const ascii = (s, upper) => s.replace(/[\u0080-\uffff]/g, (c) => esc(c, upper));
  return [...new Set([text, html(false), html(true), ascii(html(false), false), ascii(html(true), true)])];
}

export function verifySignature(secret, raw, header) {
  if (!secret || typeof header !== "string" || !header.startsWith("sha256=")) return false;
  return bodyForms(raw.toString("utf8")).some((form) => equal(hmac(secret, form), header));
}

const isBot = (user, bot) => user?.login?.toLowerCase() === bot.toLowerCase();

export async function handleEvent(event, p, store, bot) {
  const repo = p.repository?.full_name;
  if (!repo) return null;

  if (event === "pull_request" && p.pull_request) {
    const x = p.pull_request;
    await store.upsertPr(repo, x.number, {
      title: x.title, author: x.user?.login, url: x.html_url, headSha: x.head?.sha,
      state: x.merged ? "merged" : x.state,
    });
    return `${repo}#${x.number} pull request ${p.action}`;
  }

  if (event === "pull_request_review" && isBot(p.review?.user, bot)) {
    const x = p.review;
    await store.upsertItem(repo, p.pull_request.number, "review",
      { id: x.id, body: x.body, url: x.html_url, state: x.state, createdAt: x.submitted_at },
      { title: p.pull_request.title, url: p.pull_request.html_url });
    return `${repo}#${p.pull_request.number} CodeRabbit review ${p.action}`;
  }

  if (event === "pull_request_review_comment" && isBot(p.comment?.user, bot)) {
    const x = p.comment, n = p.pull_request.number;
    if (p.action === "deleted") {
      await store.removeItem(repo, n, "inline", x.id);
      return `${repo}#${n} CodeRabbit comment deleted`;
    }
    await store.upsertItem(repo, n, "inline",
      { id: x.id, body: x.body, url: x.html_url, path: x.path, line: x.line ?? x.original_line ?? null, createdAt: x.created_at, updatedAt: x.updated_at },
      { title: p.pull_request.title, url: p.pull_request.html_url });
    return `${repo}#${n} CodeRabbit comment ${p.action} on ${x.path}`;
  }

  if (event === "issue_comment" && p.issue?.pull_request && isBot(p.comment?.user, bot)) {
    const x = p.comment, n = p.issue.number;
    if (p.action === "deleted") {
      await store.removeItem(repo, n, "summary", x.id);
      return `${repo}#${n} CodeRabbit summary deleted`;
    }
    await store.upsertItem(repo, n, "summary",
      { id: x.id, body: x.body, url: x.html_url, createdAt: x.created_at, updatedAt: x.updated_at },
      { title: p.issue.title, url: p.issue.pull_request.html_url ?? p.issue.html_url });
    return `${repo}#${n} CodeRabbit summary ${p.action}`;
  }
  return null;
}

export function webhookHandler({ store }) {
  return async (req, res) => {
    const { webhookSecret, botLogin } = getConfig();
    if (!webhookSecret) {
      console.warn("[webhook] GITHUB_WEBHOOK_SECRET is not set in .env");
      return res.status(503).json({ error: "webhook secret is not set" });
    }
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!verifySignature(webhookSecret, raw, req.get("x-hub-signature-256"))) {
      console.warn("[webhook] rejected: signature does not match (is the secret the same in GitHub and .env?)");
      return res.sendStatus(401);
    }
    let payload;
    try { payload = JSON.parse(raw.toString("utf8")); } catch { return res.sendStatus(400); }

    const event = req.get("x-github-event");
    if (event === "ping") {
      console.log("[webhook] ping received: GitHub can reach this server");
      return res.status(200).json({ pong: true });
    }
    try {
      const done = await handleEvent(event, payload, store, botLogin);
      console.log(done ? `[webhook] saved: ${done}` : `[webhook] ignored: ${event}${payload.action ? " " + payload.action : ""}`);
      res.status(202).json({ saved: Boolean(done) });
    } catch (error) {
      console.error("[webhook] failed:", error.message);
      res.sendStatus(500);
    }
  };
}
