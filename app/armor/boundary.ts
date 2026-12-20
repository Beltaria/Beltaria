// Checks run where untrusted input (file names, typed ids, decoded images) enters the armour screen,
// before the rules see it. Each closes a defect of the old pages that produced a wrong or misleading
// output; the rules themselves keep the old behaviour.
import { recolorName } from '../../src/rules/fusion/names';

// eslint-disable-next-line no-control-regex -- matching control characters is the point
const UNSAFE_NAME_CHARS = /[\u0000-\u001f<>:"/\\|?*]/g;

/**
 * A download name every system accepts: characters Windows refuses (and control characters) become "_",
 * trailing dots and spaces go. The old page handed "a:b_recolor.png" to the browser as is.
 */
export function safeDownloadName(name: string): string {
  const cleaned = name.replace(UNSAFE_NAME_CHARS, '_').replace(/[. ]+$/, '');
  return cleaned === '' ? '_' : cleaned;
}

/** The recolour name of an armour file, made safe. Only taken once the armour decoded. */
export const safeRecolorName = (fileName: string): string => safeDownloadName(recolorName(fileName));

/** The set id as the rules read it: the typed text, trimmed (the old page trims too). */
export const setIdOf = (typed: string): string => typed.trim();
