import type { Repo } from '../service-contract.ts';

/** Keeps the repository the user was looking at when it is still listed, else the first one. */
export const pickRepository = (repos: readonly Repo[], previous: string | null): string | null =>
  repos.find((repo) => repo.path === previous)?.path ?? repos[0]?.path ?? null;
