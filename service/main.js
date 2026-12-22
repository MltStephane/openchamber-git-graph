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

// src/service-contract.ts
var PAGE_SIZE = 500;
var LIMIT_MAX = 2000;
var SELECTED_REFS_MAX = 20;
var BRANCHES_MAX = 1000;
var COMMIT_FILES_MAX = 300;
var COMMIT_MESSAGE_MAX = 8000;
var FILE_STATUSES = ["A", "M", "D", "R", "C", "T"];

// src/branches.ts
var BRANCHES_FORMAT = "%(HEAD)%(refname)";
var parseBranches = (stdout) => {
  const branches = stdout.split(`
`).filter(Boolean).flatMap((line) => {
    const ref = line.slice(1);
    const parsed = refFromFullName(ref);
    if (!parsed || parsed.kind !== "local" && parsed.kind !== "remote")
      return [];
    return [{ ref, name: parsed.name, kind: parsed.kind, current: line.startsWith("*") }];
  });
  return [...branches.filter((branch) => branch.current), ...branches.filter((branch) => !branch.current)].slice(0, BRANCHES_MAX);
};
var BRANCH_REF = /^refs\/(?:heads|remotes)\/[^\x00-\x20\x7f~^:?*[\\]+$/;
var isBranchRef = (ref) => BRANCH_REF.test(ref);
var parseSelectedRefs = (value) => {
  const refs = [...new Set(value.split(`
`).filter(Boolean))];
  return refs.length <= SELECTED_REFS_MAX && refs.every(isBranchRef) ? refs : null;
};

// src/commit-format.ts
var FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
var isFullHash = (value) => FULL_HASH.test(value);
var COMMIT_FORMAT = ["%H", "%P", "%an", "%ae", "%at", "%B"].join("%x1f");
var parseCommitMetadata = (stdout) => {
  const [hash = "", parents = "", author = "", email = "", timestamp = "0", ...rest] = stdout.split(FIELD);
  const message = rest.join(FIELD).trimEnd();
  return {
    hash,
    parents: parents.split(" ").filter(Boolean),
    author,
    email,
    timestamp: Number.parseInt(timestamp, 10) || 0,
    message: message.length > COMMIT_MESSAGE_MAX ? `${message.slice(0, COMMIT_MESSAGE_MAX - 1)}…` : message
  };
};
var isFileStatus = (value) => FILE_STATUSES.some((status) => status === value);
var NUMSTAT = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/;
var parseCommitFiles = (stdout) => {
  const tokens = stdout.split("\x00");
  const files = new Map;
  const totals = { files: 0, insertions: 0, deletions: 0 };
  let index = 0;
  const next = () => tokens[index++] ?? "";
  while (index < tokens.length) {
    const token = next();
    if (token.startsWith(":")) {
      const letter = token.slice(token.lastIndexOf(" ") + 1).charAt(0);
      const first = next();
      const moved = letter === "R" || letter === "C";
      const path = moved ? next() : first;
      files.set(path, {
        path,
        previousPath: moved ? first : null,
        status: isFileStatus(letter) ? letter : "M",
        insertions: 0,
        deletions: 0,
        binary: false
      });
      continue;
    }
    const stats = NUMSTAT.exec(token);
    if (!stats)
      continue;
    const [, added = "", deleted = "", inlinePath = ""] = stats;
    if (inlinePath === "")
      next();
    const file = files.get(inlinePath === "" ? next() : inlinePath);
    if (!file)
      continue;
    file.binary = added === "-";
    file.insertions = Number.parseInt(added, 10) || 0;
    file.deletions = Number.parseInt(deleted, 10) || 0;
    totals.insertions += file.insertions;
    totals.deletions += file.deletions;
  }
  totals.files = files.size;
  return { files: [...files.values()].slice(0, COMMIT_FILES_MAX), totals };
};

// src/github.ts
var REPOSITORY = String.raw`([\w.-]+)/([\w.-]+?)(?:\.git)?/?$`;
var URL_FORMS = [
  new RegExp(String.raw`^https://(?:[^/@]*@)?github\.com(?::443)?/${REPOSITORY}`, "i"),
  new RegExp(String.raw`^(?:[^/@:]+@)?github\.com:/?${REPOSITORY}`, "i"),
  new RegExp(String.raw`^ssh://(?:[^/@]+@)?github\.com(?::\d+)?/${REPOSITORY}`, "i"),
  new RegExp(String.raw`^ssh://(?:[^/@]+@)?ssh\.github\.com:443/${REPOSITORY}`, "i")
];
var isDots = (name) => /^\.+$/.test(name);
var parseGithubUrl = (url) => {
  for (const form of URL_FORMS) {
    const [, owner, repository] = form.exec(url) ?? [];
    if (owner && repository && !isDots(owner) && !isDots(repository))
      return { owner, repository };
  }
  return null;
};
var parseGithubRemotes = (stdout) => {
  const remotes = stdout.split(`
`).flatMap((line) => {
    const [, remote, url] = /^(\S+)\t(.+) \(fetch\)/.exec(line) ?? [];
    const github = url === undefined ? null : parseGithubUrl(url);
    return remote !== undefined && github ? [{ remote, ...github }] : [];
  });
  return [...remotes.filter(({ remote }) => remote === "origin"), ...remotes.filter(({ remote }) => remote !== "origin")];
};
var githubCommitUrl = ({ owner, repository }, hash) => `https://github.com/${owner}/${repository}/commit/${hash}`;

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

// src/status-format.ts
var UPSTREAM = "# branch.upstream ";
var COUNTS = /^# branch\.ab \+(\d+) -(\d+)$/;
var parseStatus = (stdout) => {
  let changes = 0;
  let name = null;
  let counts = null;
  for (const line of stdout.split(`
`)) {
    if (line === "")
      continue;
    if (!line.startsWith("#")) {
      changes += 1;
      continue;
    }
    if (line.startsWith(UPSTREAM))
      name = line.slice(UPSTREAM.length);
    const match = COUNTS.exec(line);
    if (match)
      counts = { ahead: Number(match[1]), behind: Number(match[2]) };
  }
  return { changes, tracking: name !== null && counts ? { name, ...counts } : null };
};
var findUpstreamSha = (listing, name) => {
  const shaByRef = new Map(listing.split(`
`).filter(Boolean).map((line) => {
    const space = line.indexOf(" ");
    return [line.slice(space + 1), line.slice(0, space)];
  }));
  return shaByRef.get(`refs/remotes/${name}`) ?? shaByRef.get(`refs/heads/${name}`) ?? shaByRef.get(`refs/${name}`) ?? null;
};

// src/service.ts
var port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
var token = process.env.OPENCHAMBER_SERVICE_TOKEN ?? "";
if (!port || !token) {
  console.error("OPENCHAMBER_SERVICE_PORT and OPENCHAMBER_SERVICE_TOKEN are required");
  process.exit(1);
}
var SKIP_MAX = 1e6;
var STATUS = {
  "unauthorized": 401,
  "not-found": 404,
  "bad-request": 400,
  "no-directory": 422,
  "not-a-repo": 422,
  "no-commit": 422,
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
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", LC_ALL: "C" }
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
var parseScope = (value) => value === "current" || value === "selected" ? value : "all";
var existingRefs = async (dir, refs) => {
  if (refs.length === 0)
    return { ok: true, refs };
  const listed = await git(dir, ["for-each-ref", "--format=%(refname)", ...refs]);
  if (!listed.ok)
    return listed;
  const existing = new Set(listed.stdout.split(`
`));
  return { ok: true, refs: refs.filter((ref) => existing.has(ref)) };
};
var readLog = async (dir, params) => {
  const limit = parseInteger(params.get("limit"), PAGE_SIZE, LIMIT_MAX, 1);
  const skip = parseInteger(params.get("skip"), 0, SKIP_MAX);
  const scope = parseScope(params.get("scope"));
  let revisions;
  if (scope === "selected") {
    const requested = parseSelectedRefs(params.get("refs") ?? "");
    if (!requested)
      return fail("bad-request", `\`refs\` must list at most ${SELECTED_REFS_MAX} full branch names, one per line.`);
    const existing = await existingRefs(dir, requested);
    if (!existing.ok)
      return fail(existing.failure, existing.message);
    if (existing.refs.length === 0)
      return { status: 200, body: { commits: [], hasMore: false } };
    revisions = existing.refs;
  } else {
    revisions = revisionArgs(scope);
  }
  const args = [
    "log",
    "--topo-order",
    "--date-order",
    "--decorate=full",
    `--format=${LOG_FORMAT}`,
    `--max-count=${limit + 1}`,
    `--skip=${skip}`
  ];
  const read = (from) => git(dir, [...args, ...from, "--"]);
  let log = await read(revisions);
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
    git(dir, ["status", "--porcelain=v2", "--branch", "--untracked-files=normal"]),
    git(dir, ["for-each-ref", "--format=%(objectname) %(refname)", ...HISTORY_REF_PATTERNS])
  ]);
  const { changes, tracking } = parseStatus(status.ok ? status.stdout : "");
  const upstreamSha = tracking && refs.ok ? findUpstreamSha(refs.stdout, tracking.name) : null;
  const upstream = tracking && upstreamSha ? { ...tracking, sha: upstreamSha } : null;
  const headSha = sha.ok ? sha.stdout.trim() || null : null;
  const fingerprint = createHash("sha1").update(refs.ok ? refs.stdout : "").update(headSha ?? "").digest("hex");
  return {
    status: 200,
    body: {
      branch: branch.ok ? branch.stdout.trim() || null : null,
      sha: headSha,
      dirty: changes > 0,
      changes,
      refs: fingerprint,
      upstream
    }
  };
};
var readBranches = async (dir) => {
  const listed = await git(dir, ["for-each-ref", "--sort=-committerdate", `--format=${BRANCHES_FORMAT}`, "refs/heads", "refs/remotes"]);
  return listed.ok ? { status: 200, body: { branches: parseBranches(listed.stdout) } } : fail(listed.failure, listed.message);
};
var readGithubUrl = async (dir, hash) => {
  const remotes = await git(dir, ["remote", "-v"]);
  if (!remotes.ok)
    return null;
  for (const github of parseGithubRemotes(remotes.stdout)) {
    const containing = await git(dir, ["for-each-ref", "--count=1", "--format=%(refname)", "--contains", hash, `refs/remotes/${github.remote}/`]);
    if (containing.ok && containing.stdout.trim() !== "")
      return githubCommitUrl(github, hash);
  }
  return null;
};
var readCommit = async (dir, params) => {
  const hash = params.get("hash") ?? "";
  const requestedParent = params.get("parent");
  if (!isFullHash(hash))
    return fail("bad-request", "`hash` must be a full commit hash.");
  if (requestedParent !== null && !isFullHash(requestedParent))
    return fail("bad-request", "`parent` must be a full commit hash.");
  const shown = await git(dir, ["show", "--no-patch", `--format=${COMMIT_FORMAT}`, `${hash}^{commit}`, "--"]);
  if (!shown.ok)
    return shown.unknownRevision ? fail("no-commit", `No commit ${hash}.`) : fail(shown.failure, shown.message);
  const metadata = parseCommitMetadata(shown.stdout);
  if (requestedParent !== null && !metadata.parents.includes(requestedParent)) {
    return fail("bad-request", "`parent` must be a parent of the commit.");
  }
  const parent = requestedParent ?? metadata.parents[0] ?? null;
  const [changes, githubUrl] = await Promise.all([
    git(dir, [
      "diff-tree",
      "-r",
      "-M",
      "--raw",
      "--numstat",
      "-z",
      "--no-ext-diff",
      "--no-textconv",
      "--no-commit-id",
      ...parent === null ? ["--root", metadata.hash] : [parent, metadata.hash],
      "--"
    ]),
    readGithubUrl(dir, metadata.hash)
  ]);
  if (!changes.ok)
    return fail(changes.failure, changes.message);
  return { status: 200, body: { ...metadata, parent, ...parseCommitFiles(changes.stdout), githubUrl } };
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
  "/refs": { handle: readBranches, check: checkRepository },
  "/commit": { handle: readCommit, check: checkRepository },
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
