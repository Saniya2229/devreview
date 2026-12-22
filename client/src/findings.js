// Sample data based on the test pull request. Real CodeRabbit data arrives in Phase 4.
export const findings = [
  { id: 1, severity: "Critical", line: 9, title: "SQL query is built from user input",
    code: `db.query("SELECT * FROM users WHERE email = '" + email + "'")` },
  { id: 2, severity: "Major", line: 13, title: "findUser is called without await",
    code: "const result = findUser(db, email);" },
  { id: 3, severity: "Major", line: 19, title: "Loop runs one step too far",
    code: "for (let i = 0; i <= scores.length; i++) {" },
];
