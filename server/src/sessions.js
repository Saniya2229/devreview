import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "pullora_sid";

export const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

export function readCookie(req, name) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export const cookie = (name, value, { maxAge, secure }) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAge)}${secure ? "; Secure" : ""}`;

// Sessions live in memory for now: restarting the server signs everyone out.
// Phase 5 moves them to the database.
export function createSessions(secret = process.env.SESSION_SECRET || randomBytes(32).toString("hex")) {
  const map = new Map();
  const sign = (id) => createHmac("sha256", secret).update(id).digest("base64url");
  setInterval(() => {
    for (const [id, s] of map) if (s.expires < Date.now()) map.delete(id);
  }, 600000).unref();

  return {
    create(data, ttlMs) {
      const id = randomBytes(24).toString("base64url");
      map.set(id, { ...data, expires: Date.now() + ttlMs });
      return `${id}.${sign(id)}`;
    },
    fromRequest(req) {
      const [id, sig] = (readCookie(req, SESSION_COOKIE) ?? "").split(".");
      if (!id || !sig || !safeEqual(sig, sign(id))) return null;
      const s = map.get(id);
      if (!s || s.expires < Date.now()) return null;
      return { id, ...s };
    },
    destroy: (id) => map.delete(id),
  };
}
