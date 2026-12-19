// Checks run where untrusted input (file names, archive entries, JSON text) enters the icon workspace,
// before the rules see it. Each closes a defect of the old page: the rules themselves are left as they are.

/** Why an id made only of dots is refused (it would name "." or ".." as a folder), or null. */
export function dotsIdProblem(id: string): string | null {
  if (id === '' || !/^\.+$/.test(id)) return null;
  return '« ' + id + ' » : un identifiant fait seulement de points désignerait un dossier spécial (glyphs/' + id +
    '/) ; renommez-le.';
}

/** A key the memory file writer would copy raw and break the JSON with: a quote, a backslash, a control char. */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const UNSAFE_KEY = /["\\\u0000-\u001f]/;

/**
 * Why a chars.json text is refused, or null. The pack builder writes the keys back unescaped, so a key
 * holding a quote, a backslash or a control character would produce a file it can no longer read. The
 * choice made here is to refuse the whole file (the characters are then computed without it, or with the one accepted earlier) rather than
 * escape: an escaped key would differ from what the pack builder writes, and the export must match it.
 * `keptOrigin` names the chars.json accepted earlier, which then stays in use; the message says so.
 */
export function charsKeyProblem(text: string, origin: string, keptOrigin: string | null = null): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null; // unreadable files are reported by the rules themselves
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const bad = Object.keys(parsed).find((k) => UNSAFE_KEY.test(k));
  if (bad === undefined) return null;
  return origin + ' refusé : la clé ' + JSON.stringify(bad) +
    ' contient un guillemet, une barre oblique inverse ou un caractère de contrôle, et rendrait chars.json illisible une fois réécrit. ' +
    (keptOrigin === null
      ? 'Les caractères sont calculés sans ce fichier.'
      : 'Le chars.json chargé avant (' + keptOrigin + ') reste celui utilisé.');
}

/** The message shown when a second source offers an id already taken. */
export function duplicateMessage(id: string, keptOrigin: string, newOrigin: string): string {
  return '« ' + id + ' » existe déjà (' + keptOrigin + ') : ' + newOrigin + ' est mis de côté. Retirez-le ou renommez-le.';
}
