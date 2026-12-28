import { parseComment } from "./findings.js";

// The read-only tools the review agent can use. They only ever look at ONE pull request,
// the one the person is viewing (the server already checked that they may see it).
const MAX_LINES = 120;
const WINDOW = 40;
const MAX_FILE = 400000;
const MAX_PATCH = 12000;
const none = { type: "object", properties: {} };

export const toolDefinitions = [
  {
    name: "readFile",
    description: "Reads a file of this pull request (its latest version) and returns numbered lines. Use from and to to choose lines.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path inside the repository, for example src/users.js" },
        from: { type: "integer", description: "First line number to read" },
        to: { type: "integer", description: "Last line number to read" },
      },
      required: ["path"],
    },
  },
  {
    name: "getFileDiff",
    description: "Shows what this pull request changed in one file (the added and removed lines).",
    parametersJsonSchema: { type: "object", properties: { path: { type: "string", description: "File path inside the repository" } }, required: ["path"] },
  },
  {
    name: "draftReply",
    description: "Writes a short reply to CodeRabbit's comment for the person to read. It is NOT posted: the person must approve it first. Use it only when the person asks for a reply or comment.",
    parametersJsonSchema: {
      type: "object",
      properties: { text: { type: "string", description: "The reply: 1 to 3 short, polite sentences, written as the developer" } },
      required: ["text"],
    },
  },
  { name: "listFindings", description: "Lists all CodeRabbit findings (severity, file, line, title) of this pull request.", parametersJsonSchema: none },
  { name: "listReviews", description: "Lists the person's recent pull requests that have CodeRabbit reviews.", parametersJsonSchema: none },
];

export function safePath(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 300) return null;
  if (/[\0\\]/.test(value) || value.startsWith("/")) return null;
  return value.split("/").some((part) => part === "" || part === "." || part === "..") ? null : value;
}

const encodePath = (p) => p.split("/").map(encodeURIComponent).join("/");

function explain(error) {
  if (error.status === 404) return "ERROR: not found on GitHub. The file may not exist in this version of the pull request.";
  if (error.status === 403) return "ERROR: GitHub refused. The app needs the Contents permission set to Read-only, and the new permission must be accepted.";
  return `ERROR: ${error.message}`;
}

export function createTools({ appAuth, store, repo, number, repoSet, findingId = 0 }) {
  let token, headRef;

  async function install() {
    if (!appAuth.isConfigured()) throw new Error("the GitHub App ID and private key are not set in .env");
    return (token ??= await appAuth.installationToken(repo));
  }
  async function ref() {
    if (headRef) return headRef;
    headRef = (await store.get(repo, number))?.headSha;
    if (!headRef) headRef = (await appAuth.request(`/repos/${repo}/pulls/${number}`, await install())).head.sha;
    return headRef;
  }

  // Returns { from, to, text } so the agent can also tell the screen which lines were read.
  async function readLines({ path, from, to }) {
    const clean = safePath(path);
    if (!clean) throw Object.assign(new Error("that file path is not allowed"), { plain: true });
    const raw = await appAuth.text(`/repos/${repo}/contents/${encodePath(clean)}?ref=${encodeURIComponent(await ref())}`, await install());
    if (raw.length > MAX_FILE) throw Object.assign(new Error("this file is too big to read here"), { plain: true });
    if (raw.includes("\u0000")) throw Object.assign(new Error("this looks like a binary file"), { plain: true });
    const lines = raw.replace(/\r\n/g, "\n").split("\n");
    if (lines.at(-1) === "") lines.pop();
    const a = Number.isInteger(from) && from >= 1 ? from : 1;
    if (a > lines.length) throw Object.assign(new Error(`the file has only ${lines.length} lines`), { plain: true });
    const wanted = Number.isInteger(to) && to >= a ? to : a + WINDOW - 1;
    const b = Math.min(wanted, a + MAX_LINES - 1, lines.length);
    const body = lines.slice(a - 1, b).map((l, i) => `${a + i}: ${l}`).join("\n");
    return { path: clean, from: a, to: b, text: `${clean}, lines ${a} to ${b} of ${lines.length}:\n${body}` };
  }

  const handlers = {
    async readFile(args) { return (await readLines(args)).text; },

    async getFileDiff({ path }) {
      const clean = safePath(path);
      if (!clean) throw Object.assign(new Error("that file path is not allowed"), { plain: true });
      const files = await appAuth.pages(`/repos/${repo}/pulls/${number}/files`, await install(), 3);
      const file = files.find((f) => f.filename === clean);
      if (!file) throw Object.assign(new Error(`this pull request does not change ${clean}. Changed files: ${files.slice(0, 30).map((f) => f.filename).join(", ")}`), { plain: true });
      if (!file.patch) throw Object.assign(new Error("GitHub has no text changes to show for this file (binary or too large)"), { plain: true });
      const patch = file.patch.length > MAX_PATCH ? file.patch.slice(0, MAX_PATCH) + "\n... (cut)" : file.patch;
      return `${clean} (${file.status}, +${file.additions} -${file.deletions}):\n${patch}`;
    },

    // Only writes the draft text. Nothing is sent to GitHub: the person approves in the browser.
    async draftReply({ text }) {
      const reply = typeof text === "string" ? text.trim() : "";
      if (!findingId) throw Object.assign(new Error("pick a finding first, then ask for a reply"), { plain: true });
      if (!reply) throw Object.assign(new Error("the reply text is empty"), { plain: true });
      if (reply.length > 2000) throw Object.assign(new Error("the reply is too long (2000 letters at most)"), { plain: true });
      return "Draft saved for the person to read. It has NOT been posted. Tell them they can Approve, Edit or Reject it below.";
    },

    async listFindings() {
      const pr = await store.get(repo, number);
      const rows = (pr?.items ?? []).filter((i) => i.kind === "inline").slice(0, 30).map((i) => {
        const f = parseComment(i.body);
        return { severity: f.severity, title: f.title, path: i.path, line: i.line };
      });
      return JSON.stringify(rows);
    },

    async listReviews() {
      const list = await store.list(repoSet);
      return JSON.stringify(list.slice(0, 10).map((p) => ({
        repo: p.repo, number: p.number, title: p.title, state: p.state,
        findings: p.counts.inline, serious: p.severity.critical + p.severity.major,
      })));
    },
  };

  return {
    definitions: toolDefinitions,
    // Used before every answer. Never throws: a failure comes back as { text: "ERROR: ..." }.
    async readWindow(args) {
      try { return await readLines(args); } catch (error) { return { text: error.plain ? `ERROR: ${error.message}` : explain(error) }; }
    },
    // Always answers with text. A problem becomes "ERROR: ..." so the model can explain it.
    async run(name, args) {
      if (!Object.hasOwn(handlers, name)) return `ERROR: there is no tool called ${name}`;
      try {
        return await handlers[name](args && typeof args === "object" ? args : {});
      } catch (error) {
        return error.plain ? `ERROR: ${error.message}` : explain(error);
      }
    },
  };
}
