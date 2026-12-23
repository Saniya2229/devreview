export const findings = [
  { id: 1, level: "Critical", cls: "crit", file: "users.js", line: 9, title: "SQL query is built from user input",
    code: 'db.query("SELECT * FROM users WHERE email = ..." + email)',
    draft: "Thanks, I will use a query parameter instead of joining the email into the SQL." },
  { id: 2, level: "Major", cls: "maj", file: "users.js", line: 13, title: "findUser is called without await",
    code: "const result = findUser(db, email);",
    draft: "Thanks, I will add await before findUser." },
  { id: 3, level: "Major", cls: "maj", file: "users.js", line: 19, title: "Loop runs one step too far",
    code: "for (let i = 0; i <= scores.length; i++) {",
    draft: "Thanks, I will change <= to < in the loop." },
];

export const reviews = [
  { pr: "#1 Add user helpers", repo: "devreview-test", tag: "3 issues", tone: "t1", status: "Done", date: "22 Dec", link: true },
  { pr: "#14 Fix cart total", repo: "shop-app", tag: "Clean", tone: "t3", status: "Done", date: "21 Dec" },
  { pr: "#13 Add login API", repo: "shop-app", tag: "5 issues", tone: "t2", status: "Done", date: "20 Dec" },
  { pr: "#12 Update README", repo: "portfolio", tag: "Not started", tone: "t4", status: "Waiting for CodeRabbit", date: "19 Dec" },
  { pr: "#7 Add search", repo: "notes-api", tag: "None yet", tone: "t4", status: "Running", date: "18 Dec" },
  { pr: "#6 Fix typo", repo: "notes-api", tag: "Retry", tone: "t1", status: "Failed", date: "17 Dec" },
];

export const repoList = [
  { name: "devreview-test", lang: "JavaScript", tone: "t4", count: 1, on: false, manual: true },
  { name: "shop-app", lang: "TypeScript", tone: "t3", count: 14, on: true },
  { name: "portfolio", lang: "HTML", tone: "t2", count: 8, on: true },
  { name: "notes-api", lang: "Python", tone: "t4", count: 4, on: false },
];
