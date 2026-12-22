// What is remembered for each repository: which history to show. Never a secret, never git data beyond branch names.
import type { HostClient } from '@openchamber/sdk';

import { isBranchRef } from '../branches.ts';
import type { Scope } from '../service-contract.ts';

export type Preferences = { scope: Scope; branches: string[] };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isScope = (value: unknown): value is Scope => value === 'all' || value === 'current' || value === 'selected';

/** FNV-1a, 32 bits: storage keys are at most 128 characters, a path can be longer. */
const fingerprint = (text: string): string => {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, '0');
};

export const preferencesKey = (directory: string): string => `prefs:${fingerprint(directory)}`;

/** `directory` is checked because two paths can share a key; anything unexpected falls back to every branch. */
export const parsePreferences = (value: unknown, directory: string): Preferences => {
  if (!isObject(value) || value.directory !== directory) return { scope: 'all', branches: [] };
  const branches = Array.isArray(value.branches) ? value.branches.filter((ref): ref is string => typeof ref === 'string' && isBranchRef(ref)) : [];
  return { scope: isScope(value.scope) ? value.scope : 'all', branches };
};

export const createPreferences = (storage: Pick<HostClient['storage'], 'get' | 'set'>, onDevice: boolean) => {
  const options = { scope: onDevice ? 'device' : 'instance' } as const;
  /** A failed read is not worth an error: the defaults show the whole history. */
  const read = async (directory: string): Promise<Preferences> =>
    parsePreferences(await storage.get(preferencesKey(directory), options).catch(() => undefined), directory);
  const write = (directory: string, { scope, branches }: Preferences): Promise<void> =>
    storage.set(preferencesKey(directory), { directory, scope, branches }, options);
  return { read, write };
};
