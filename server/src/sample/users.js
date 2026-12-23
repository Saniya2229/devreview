// WARNING: this file has deliberate bugs for testing code review. Never reuse it.
const ADMIN_PASSWORD = "admin123";

export function isAdmin(password) {
  return password == ADMIN_PASSWORD;
}

export async function findUser(db, email) {
  return db.query("SELECT * FROM users WHERE email = '" + email + "'");
}

export async function getUserName(db, email) {
  const result = findUser(db, email);
  return result.rows[0].name;
}

export function averageScore(scores) {
  let total = 0;
  for (let i = 0; i <= scores.length; i++) {
    total += scores[i];
  }
  return total / scores.length;
}
