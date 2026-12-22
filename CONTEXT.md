# Git Graph — Project context

## What the project is

An **OpenChamber** extension that shows the git history graph of the open project: colored lanes, merges, ref badges (HEAD, local and remote branches, tags), subject, author, relative date. Clicking a commit opens its diff in OpenChamber.

- Surfaces: a **panel** on the rail (`icon.svg` icon) and a **full-screen page** ("Extension pages" menu).
- Personal extension, installed from a local path in OpenChamber (Settings → Extensions). Not published, no third-party users.
- Repository: `git@github.com:MltStephane/openchamber-git-graph.git`, branch `master`.

## Who it is for

The developer who drives coding agents in OpenChamber and wants to see, without leaving the tool, what the agents and they themselves have committed, on which branch, and whether the working copy is dirty. See `PERSONAS.md`.

## Golden rule: READ-ONLY, ZERO FRICTION

**The extension shows the history, it never changes it.** The service only runs read-only git commands (`log`, `show`, `diff-tree`, `rev-parse`, `symbolic-ref`, `status`, `for-each-ref`, `remote -v`), with `GIT_OPTIONAL_LOCKS=0` so it never blocks git commands run by the user or the agents, and `GIT_NO_LAZY_FETCH=1` so a partial clone never downloads anything.

The graph must stay up to date without any user action and be readable at a glance in a narrow panel.

## What the product DOES

- Deterministic lane graph (`src/graph.ts`): all branches, the current one, or a selection of up to 20. The choice is remembered per repository (`host.storage`).
- Text filter on subject and author; the next 500 commits load on reaching the end of the list.
- Header line: current branch (or detached HEAD), commits ahead of and behind the upstream, number of uncommitted changes. The graph has a row for the outgoing and one for the incoming commits.
- Changed files unfolded under a commit, compared to the chosen parent for a merge.
- Hover card (`features.popovers`): full message, author, date, stats, refs, and the commit's GitHub page when a github.com remote contains it. The native tooltip replaces it on older hosts.
- Copy of the full hash, opening a commit's diff (`host.openCommit`).
- English and French interface (`src/panel/i18n.ts`), follows the light/dark theme.

## What the product DOES NOT do

- No git writes (checkout, commit, rebase, push, fetch…).
- No network access: the panel is a sandboxed iframe, it only talks to the local service through `host.serviceRequest`.

## Architecture in brief

- `src/panel/` → IIFE bundle `panel/main.js` (iframe). The hover card is the same page, opened by the host with `surface: 'popover'`.
- `src/service.ts` → `service/main.js` (Node, `127.0.0.1`, `OPENCHAMBER_SERVICE_TOKEN` token).
- Host and service contract: `node_modules/@openchamber/sdk/API.md` and `GUEST_SERVICES.md`.
- Built files are committed: OpenChamber compiles nothing.

## Log

Agent session changelog: Obsidian note `Historique des projets/OpenChamber Git Graph.md` (vault "Vault").
