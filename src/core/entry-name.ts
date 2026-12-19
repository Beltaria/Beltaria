/**
 * Safety check for a relative path that comes from an archive or an imported folder (shared by the zip
 * writer and every consumer of untrusted paths). Returns why `name` cannot be a safe relative path, or
 * null when it can: an empty name, a leading "/", a backslash or a ".." segment are refused.
 */
export function entryNameProblem(name: string): string | null {
  if (name === '') return 'Empty entry name';
  if (name.startsWith('/')) return 'Entry name must not start with "/"';
  if (name.includes('\\')) return 'Entry name must not contain a backslash';
  if (name.split('/').includes('..')) return 'Entry name must not contain a ".." segment';
  return null;
}
