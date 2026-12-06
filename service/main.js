// src/service.ts
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { stat as stat2 } from "node:fs/promises";
import http from "node:http";
import path2 from "node:path";

// src/log-format.ts
var FIELD = "\x1F";
var RECORD = "\x1E";
var LOG_FORMAT = ["%H", "%P", "%D", "%an", "%at", "%s"].join("%x1f") + "%x1e";
var HISTORY_REFS = ["--branches", "--remotes", "--tags"];
var HISTORY_REF_PATTERNS = ["refs/heads", "refs/remotes", "refs/tags"];
var revisionArgs = (scope) => scope === "all" ? [...HISTORY_REFS, "HEAD"] : ["HEAD"];
var refFromFullName = (full) => {
  if (full.startsWith("refs/heads/"))
    return { name: full.slice("refs/heads/".length), kind: "local", current: false };
  if (full.startsWith("refs/remotes/")) {
    const name = full.slice("refs/remotes/".length);
    return name.endsWith("/HEAD") ? null : { name, kind: "remote", current: false };
  }
  if (full.startsWith("refs/tags/"))
    return { name: full.slice("refs/tags/".length), kind: "tag", current: false };
  return null;
};
var parseDecorations = (value) => {
  const refs = [];
  for (const raw of value.split(",").map((part) => part.trim()).filter(Boolean)) {
    if (raw === "HEAD") {
      refs.unshift({ name: "HEAD", kind: "head", current: true });
      continue;
    }
    const current = raw.startsWith("HEAD -> ");
    const full = current ? raw.slice("HEAD -> ".length) : raw.startsWith("tag: ") ? raw.slice("tag: ".length) : raw;
    const ref = refFromFullName(full);
    if (!ref)
      continue;
    if (current)
      refs.unshift({ ...ref, current });
    else
      refs.push(ref);
  }
  return refs;
};
var parseLog = (stdout) => stdout.split(RECORD).map((record) => record.replace(/^\n/, "")).filter(Boolean).map((record) => {
  const [hash = "", parents = "", decorations = "", author = "", timestamp = "0", ...subject] = record.split(FIELD);
  return {
    hash,
    parents: parents.split(" ").filter(Boolean),
    refs: parseDecorations(decorations),
    author,
    timestamp: Number.parseInt(timestamp, 10) || 0,
    subject: subject.join(FIELD)
  };
});

// src/repos.ts
import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
var SCAN_DEPTH = 3;
var REPOS_MAX = 100;
var SKIPPED = new Set(["node_modules"]);
var hasGit = async (dir) => {
  try {
    await stat(path.join(dir, ".git"));
    return true;
  } catch {
    return false;
  }
};
var isFolder = async (dir, entry) => {
  if (entry.isDirectory())
    return true;
  if (!entry.isSymbolicLink())
    return false;
  try {
    return (await stat(path.join(dir, entry.name))).isDirectory();
  } catch {
    return false;
  }
};
var scan = async (root, depth, rootIsListed) => {
  const found = [];
  const seen = new Set;
  const visit = async (dir, level) => {
    if (found.length >= REPOS_MAX)
      return;
    const real = await realpath(dir).catch(() => dir);
    if (seen.has(real))
      return;
    seen.add(real);
    if ((level > 0 || rootIsListed) && await hasGit(dir)) {
      found.push({ path: dir, name: path.relative(root, dir) || path.basename(dir) });
      return;
    }
    if (level >= depth)
      return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const candidates = entries.filter((entry) => !entry.name.startsWith(".") && !SKIPPED.has(entry.name));
    const kept = await Promise.all(candidates.map(async (entry) => await isFolder(dir, entry) ? entry.name : null));
    const folders = kept.filter((name) => name !== null).sort();
    for (const name of folders)
      await visit(path.join(dir, name), level + 1);
  };
  await visit(root, 0);
  return found;
};
var scanRepos = (root, depth = SCAN_DEPTH) => scan(root, depth, true);
var scanNestedRepos = (root, depth = SCAN_DEPTH) => scan(root, depth, false);

// src/service-contract.ts
var PAGE_SIZE = 500;
var LIMIT_MAX = 2000;

// src/service.ts
var port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
var token = process.env.OPENCHAMBER_SERVICE_TOKEN ?? "";
if (!port || !token) {
  console.error("OPENCHAMBER_SERVICE_PORT and OPENCHAMBER_SERVICE_TOKEN are required");
  process.exit(1);
}
var SKIP_MAX = 1e6;
var STATUS = {
  unauthorized: 401,
  "not-found": 404,
  "bad-request": 400,
  "no-directory": 422,
  "not-a-repo": 422,
  "no-git": 500,
  "git-failed": 500
};
var fail = (failure, message) => ({ status: STATUS[failure], body: { error: failure, message } });
var json = (res, { status, body }) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};
var classifyGitFailure = (error, stderr) => {
  if (error.code === "ENOENT") {
    return { ok: false, failure: "no-git", message: "git is not installed on the OpenChamber host.", unknownRevision: false };
  }
  if (/not a git repository/i.test(stderr)) {
    return { ok: false, failure: "not-a-repo", message: "This folder is not a git repository.", unknownRevision: false };
  }
  const message = String(stderr || error.message).trim().split(`
`)[0] ?? "";
  const unknownRevision = /unknown revision|bad revision|ambiguous argument|does not have any commits/i.test(stderr);
  return { ok: false, failure: "git-failed", message: message || "git failed.", unknownRevision };
};
var git = (directory, args) => new Promise((resolve) => {
  execFile("git", ["-C", directory, "-c", "core.quotepath=off", "-c", "log.showSignature=false", ...args], {
    timeout: 20000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" }
  }, (error, stdout, stderr) => {
    resolve(error ? classifyGitFailure(error, stderr) : { ok: true, stdout });
  });
});
var checkDirectory = async (dir) => {
  if (!path2.isAbsolute(dir) || dir.includes("\x00"))
    return fail("bad-request", "`dir` must be an absolute path.");
  try {
    if (!(await stat2(dir)).isDirectory())
      return fail("no-directory", `${dir} is not a folder.`);
  } catch {
    return fail("no-directory", `${dir} does not exist.`);
  }
  return null;
};
var checkRepository = async (dir) => {
  const problem = await checkDirectory(dir);
  if (problem)
    return problem;
  const probe = await git(dir, ["rev-parse", "--git-dir"]);
  return probe.ok ? null : fail(probe.failure, probe.message);
};
var parseInteger = (value, fallback, max, min = 0) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isInteger(parsed) && parsed >= min ? Math.min(parsed, max) : fallback;
};
var readLog = async (dir, params) => {
  const limit = parseInteger(params.get("limit"), PAGE_SIZE, LIMIT_MAX, 1);
  const skip = parseInteger(params.get("skip"), 0, SKIP_MAX);
  const scope = params.get("scope") === "current" ? "current" : "all";
  const args = [
    "log",
    "--topo-order",
    "--date-order",
    "--decorate=full",
    `--format=${LOG_FORMAT}`,
    `--max-count=${limit + 1}`,
    `--skip=${skip}`
  ];
  const read = (revisions) => git(dir, [...args, ...revisions, "--"]);
  let log = await read(revisionArgs(scope));
  if (!log.ok && log.unknownRevision && scope === "all")
    log = await read(HISTORY_REFS);
  if (!log.ok) {
    if (log.unknownRevision)
      return { status: 200, body: { commits: [], hasMore: false } };
    return fail(log.failure, log.message);
  }
  const commits = parseLog(log.stdout);
  const hasMore = commits.length > limit;
  return { status: 200, body: { commits: commits.slice(0, limit), hasMore } };
};
var readHead = async (dir) => {
  const [branch, sha, status, refs] = await Promise.all([
    git(dir, ["symbolic-ref", "--short", "-q", "HEAD"]),
    git(dir, ["rev-parse", "--verify", "-q", "HEAD"]),
    git(dir, ["status", "--porcelain=v1", "--untracked-files=normal"]),
    git(dir, ["for-each-ref", "--format=%(objectname) %(refname)", ...HISTORY_REF_PATTERNS])
  ]);
  const changes = status.ok ? status.stdout.split(`
`).filter(Boolean).length : 0;
  const headSha = sha.ok ? sha.stdout.trim() || null : null;
  const fingerprint = createHash("sha1").update(refs.ok ? refs.stdout : "").update(headSha ?? "").digest("hex");
  return {
    status: 200,
    body: {
      branch: branch.ok ? branch.stdout.trim() || null : null,
      sha: headSha,
      dirty: changes > 0,
      changes,
      refs: fingerprint
    }
  };
};
var readRepos = async (dir) => {
  const inside = await git(dir, ["rev-parse", "--git-dir"]);
  if (inside.ok)
    return { status: 200, body: { repos: [{ path: dir, name: path2.basename(dir) }, ...await scanNestedRepos(dir)] } };
  if (inside.failure !== "not-a-repo")
    return fail(inside.failure, inside.message);
  return { status: 200, body: { repos: await scanRepos(dir) } };
};
var ROUTES = {
  "/log": { handle: readLog, check: checkRepository },
  "/head": { handle: readHead, check: checkRepository },
  "/repos": { handle: readRepos, check: checkDirectory }
};
var server = http.createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) {
    json(res, fail("unauthorized", "Missing or wrong service token."));
    return;
  }
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/health") {
    json(res, { status: 200, body: { ok: true } });
    return;
  }
  const route = ROUTES[url.pathname];
  if (req.method !== "GET" || !route) {
    json(res, fail("not-found", `No route ${req.method} ${url.pathname}.`));
    return;
  }
  const dir = url.searchParams.get("dir") ?? "";
  route.check(dir).then((problem) => problem ?? route.handle(dir, url.searchParams)).catch((error) => fail("git-failed", error instanceof Error ? error.message : String(error))).then((reply) => json(res, reply));
});
server.listen(port, "127.0.0.1");
