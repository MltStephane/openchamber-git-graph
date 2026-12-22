import { describe, expect, test } from 'bun:test';
import type { GuestStorageOptions, JsonValue } from '@openchamber/sdk';

import { createPreferences, parsePreferences, preferencesKey } from '../src/panel/preferences.ts';

const DEFAULTS = { scope: 'all' as const, branches: [] };

describe('preferencesKey', () => {
  test('one short key per path', () => {
    expect(preferencesKey('/a')).toMatch(/^prefs:[0-9a-f]{8}$/);
    expect(preferencesKey(`/${'é'.repeat(5000)}`)).toMatch(/^prefs:[0-9a-f]{8}$/);
    expect(preferencesKey('/a')).not.toBe(preferencesKey('/b'));
    // Reference value of FNV-1a: a changed hash would lose what users saved.
    expect(preferencesKey('a')).toBe('prefs:e40c292c');
  });
});

describe('parsePreferences', () => {
  test('a saved value is restored', () => {
    expect(parsePreferences({ directory: '/a', scope: 'selected', branches: ['refs/heads/x'] }, '/a')).toEqual({ scope: 'selected', branches: ['refs/heads/x'] });
  });

  test('another repository behind the same key, or junk, gives the defaults', () => {
    for (const value of [{ directory: '/b', scope: 'current', branches: [] }, undefined, null, 'x', 3, []]) {
      expect(parsePreferences(value, '/a')).toEqual(DEFAULTS);
    }
  });

  test('unknown scope and unusable branches are dropped', () => {
    expect(parsePreferences({ directory: '/a', scope: 'everything', branches: 'x' }, '/a')).toEqual(DEFAULTS);
    expect(parsePreferences({ directory: '/a', scope: 'selected', branches: [1, '--all', 'refs/tags/v1', 'refs/heads/x'] }, '/a').branches).toEqual(['refs/heads/x']);
  });
});

describe('createPreferences', () => {
  const memory = (failing = false) => {
    const values = new Map<string, JsonValue>();
    const scopes: unknown[] = [];
    return {
      scopes,
      get: async (key: string, options?: GuestStorageOptions) => { scopes.push(options?.scope); if (failing) throw new Error('down'); return values.get(key); },
      set: async (key: string, value: JsonValue, options?: GuestStorageOptions) => { scopes.push(options?.scope); if (failing) throw new Error('down'); values.set(key, value); },
    };
  };

  test('each repository gets back its own, in the storage asked for', async () => {
    const storage = memory();
    const preferences = createPreferences(storage, true);
    await preferences.write('/a', { scope: 'selected', branches: ['refs/heads/x'] });
    expect(await preferences.read('/a')).toEqual({ scope: 'selected', branches: ['refs/heads/x'] });
    expect(await preferences.read('/b')).toEqual(DEFAULTS);
    expect(new Set(storage.scopes)).toEqual(new Set(['device']));
    const shared = memory();
    await createPreferences(shared, false).read('/a');
    expect(shared.scopes).toEqual(['instance']);
  });

  test('a failed read gives the defaults, a failed write is reported', async () => {
    const preferences = createPreferences(memory(true), false);
    expect(await preferences.read('/a')).toEqual(DEFAULTS);
    expect(preferences.write('/a', DEFAULTS)).rejects.toThrow('down');
  });
});
