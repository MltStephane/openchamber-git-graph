// What a row hands to its hover card: enough to show the basics at once. The card reads the rest itself.
import type { JsonValue } from '@openchamber/sdk';

import type { Commit, Ref } from '../log-format.ts';

export type CommitCardPayload = {
  /** Null when its path is too long to travel: the card then keeps to the basics. */
  directory: string | null;
  hash: string;
  subject: string;
  author: string;
  timestamp: number;
  refs: Ref[];
};

// Serialized lengths. Their sum, with the field names, stays under the host's 16 000 characters.
const DIRECTORY_MAX = 7000;
const SUBJECT_MAX = 1500;
const AUTHOR_MAX = 300;
const REF_MAX = 250;
const REFS_MAX = 20;
const HASH_MAX = 70;

const serializedLength = (text: string): number => JSON.stringify(text).length;

/** Cut by serialized length: a control character takes six characters once in JSON. */
const truncate = (text: string, max: number): string => {
  let length = 2;
  let kept = '';
  for (const character of text) {
    length += serializedLength(character) - 2;
    if (length > max - 1) return `${kept}…`;
    kept += character;
  }
  return kept;
};

export const commitCardPayload = (directory: string, commit: Commit): CommitCardPayload => ({
  directory: serializedLength(directory) <= DIRECTORY_MAX ? directory : null,
  hash: truncate(commit.hash, HASH_MAX),
  subject: truncate(commit.subject, SUBJECT_MAX),
  author: truncate(commit.author, AUTHOR_MAX),
  timestamp: commit.timestamp,
  refs: commit.refs.slice(0, REFS_MAX).map((ref) => ({ ...ref, name: truncate(ref.name, REF_MAX) })),
});

type JsonObject = { [key: string]: JsonValue };
const isObject = (value: JsonValue | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

const REF_KINDS: ReadonlyArray<Ref['kind']> = ['head', 'local', 'remote', 'tag'];

const parseRef = (value: JsonValue): Ref[] => {
  if (!isObject(value) || typeof value.name !== 'string') return [];
  const kind = REF_KINDS.find((known) => known === value.kind);
  return kind ? [{ name: value.name, kind, current: value.current === true }] : [];
};

/** Null when there is not even a commit to show. */
export const parseCommitCardPayload = (data: JsonValue | undefined): CommitCardPayload | null => {
  if (!isObject(data) || typeof data.hash !== 'string' || !/^[0-9a-f]{7,64}$/.test(data.hash)) return null;
  return {
    directory: typeof data.directory === 'string' ? data.directory : null,
    hash: data.hash,
    subject: typeof data.subject === 'string' ? data.subject : '',
    author: typeof data.author === 'string' ? data.author : '',
    timestamp: typeof data.timestamp === 'number' ? data.timestamp : 0,
    refs: Array.isArray(data.refs) ? data.refs.flatMap(parseRef) : [],
  };
};

/** First paragraph and the rest, the way git tells a subject from a body. */
export const splitMessage = (message: string): { subject: string; body: string } => {
  const [subject = '', ...body] = message.trim().split(/\n[^\S\n]*\n/);
  return { subject: subject.replace(/\s*\n\s*/g, ' '), body: body.join('\n\n').trim() };
};
