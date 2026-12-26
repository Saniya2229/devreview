import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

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

// The GitHub login token is stored encrypted (AES-256-GCM) with a key made from SESSION_SECRET.
const keyFrom = (secret) => createHash("sha256").update("pullora-session-token:" + secret).digest();
export function encrypt(secret, text) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}
export function decrypt(secret, packed) {
  const raw = Buffer.from(packed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", keyFrom(secret), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

// Sessions are read from memory (fast). With a database they are also saved there,
// and load() brings them back after a restart.
export function createSessions(secret = process.env.SESSION_SECRET || randomBytes(32).toString("hex"), { db = null } = {}) {
  const map = new Map();
  const sign = (id) => createHmac("sha256", secret).update(id).digest("base64url");
  const later = (promise) => promise.catch((error) => console.error("[sessions] database problem:", error.message));

  const sweep = () => {
    for (const [id, s] of map) if (s.expires < Date.now()) map.delete(id);
    if (db) later(db.query(`DELETE FROM sessions WHERE expires_at < now()`));
  };
  setInterval(sweep, 600000).unref();

  async function persist(id, data, expires) {
    const u = data.user;
    if (!db || !u?.id) return;
    await db.query(
      `INSERT INTO users (github_id, login, avatar_url) VALUES ($1, $2, $3)
       ON CONFLICT (github_id) DO UPDATE SET login = EXCLUDED.login, avatar_url = EXCLUDED.avatar_url, last_login = now()`,
      [u.id, u.login, u.avatarUrl ?? null],
    );
    await db.query(`INSERT INTO sessions (id, github_id, token_enc, expires_at) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
      [id, u.id, encrypt(secret, data.token), new Date(expires)]);
  }

  return {
    async load() {
      if (!db) return 0;
      await db.query(`DELETE FROM sessions WHERE expires_at < now()`);
      const { rows } = await db.query(
        `SELECT s.id, s.token_enc, s.expires_at, u.github_id, u.login, u.avatar_url FROM sessions s JOIN users u USING (github_id)`);
      const unreadable = [];
      for (const r of rows) {
        try {
          map.set(r.id, { token: decrypt(secret, r.token_enc), user: { id: Number(r.github_id), login: r.login, avatarUrl: r.avatar_url }, expires: r.expires_at.getTime() });
        } catch { unreadable.push(r.id); } // saved with another SESSION_SECRET
      }
      if (unreadable.length) await db.query(`DELETE FROM sessions WHERE id = ANY($1)`, [unreadable]);
      return map.size;
    },
    create(data, ttlMs) {
      const id = randomBytes(24).toString("base64url");
      const expires = Date.now() + ttlMs;
      map.set(id, { ...data, expires });
      later(persist(id, data, expires));
      return `${id}.${sign(id)}`;
    },
    fromRequest(req) {
      const [id, sig] = (readCookie(req, SESSION_COOKIE) ?? "").split(".");
      if (!id || !sig || !safeEqual(sig, sign(id))) return null;
      const s = map.get(id);
      if (!s || s.expires < Date.now()) return null;
      return { id, ...s };
    },
    destroy(id) {
      map.delete(id);
      if (db) later(db.query(`DELETE FROM sessions WHERE id = $1`, [id]));
    },
  };
}
