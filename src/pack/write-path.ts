import { entryNameProblem } from '../core/entry-name';

declare const safePathBrand: unique symbol;

/**
 * A relative path inside the opened folder that passed `parseWritePath` (branded type): the write
 * adapters accept only this type, so a raw, unchecked string cannot reach a directory handle.
 */
export type SafePath = string & { readonly [safePathBrand]: true };

export type WritePathResult =
  | { readonly ok: true; readonly path: SafePath; readonly segments: readonly string[] }
  | { readonly ok: false; readonly problem: string };

// C0 control characters and DEL.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const DRIVE = /^[A-Za-z]:/;

/**
 * Validates an untrusted path for a write. Stricter than the read side: the path names one file, so an
 * empty segment (leading, trailing or doubled "/"), a "." or ".." segment, an absolute path, a backslash,
 * a drive letter or a control character is refused. Pure, never throws.
 */
export function parseWritePath(path: string): WritePathResult {
  const problem = entryNameProblem(path);
  if (problem !== null) return { ok: false, problem };
  if (DRIVE.test(path)) return { ok: false, problem: 'Path must not start with a drive letter' };
  if (CONTROL.test(path)) return { ok: false, problem: 'Path must not contain a control character' };
  const segments = path.split('/');
  if (segments.includes('')) return { ok: false, problem: 'Path must not contain an empty segment' };
  if (segments.includes('.')) return { ok: false, problem: 'Path must not contain a "." segment' };
  return { ok: true, path: path as SafePath, segments };
}
