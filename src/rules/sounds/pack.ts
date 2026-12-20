// What BeltariaContent accepts in a pack's sounds, written from its rules as pure functions.
// - A sound file is an Ogg file whose first page starts the stream and whose first stream is Vorbis I
//   (version 0) in mono with a sample rate: stereo is refused because the client plays a stereo sound
//   with no position, so it never fades with distance. Opus, FLAC or any other first stream is refused.
//   The build puts no limit on the rate or the length.
// - Every file under `sounds/` must be an `.ogg`; anything else fails the build (convert it first).
// - Settings live in pack.json, `"sounds": { "<id>": { "category": "<slider>" } }`: the only key is
//   `category`, one of the client's sliders, `master` by default; a setting naming no file is refused.
// - A sound the build would declare (`beltaria.<id>`) must not be declared again in a hand-placed
//   sounds.json, and no hand-placed file may sit where the build writes the sound.
import { CATEGORIES, DEFAULT_CATEGORY, entryPath, isCategory, playName, soundId, type Category } from './names';
import { scanOgg, startsStream } from './ogg';

/** What the header of a pack sound says, when it could be read. */
export interface SoundInfo {
  readonly channels: number;
  readonly rate: number;
  /** Null when no page carries a length. */
  readonly seconds: number | null;
}

export interface OggCheck {
  readonly info: SoundInfo | null;
  /** Empty when the build accepts the file. */
  readonly problems: readonly string[];
}

/** Checks a pack sound file the way the build does, without decoding it. */
export function checkPackOgg(bytes: Uint8Array): OggCheck {
  const scan = scanOgg(bytes);
  const page = scan.first;
  const id = scan.identity;
  if (!page || !id) return { info: null, problems: ["pas un fichier Ogg : l'en-tête OggS manque ou la première page est coupée"] };
  if (page.version !== 0) return { info: null, problems: [`version de page Ogg ${String(page.version)} inconnue, 0 attendue`] };
  if (!startsStream(page)) return { info: null, problems: ['la première page ne commence pas le flux'] };
  if (page.segments === 0) return { info: null, problems: ['la première page est vide'] };
  if (id.codec === 'opus') return { info: null, problems: ["Ogg Opus : le pack n'accepte que l'Ogg Vorbis, convertissez ce fichier"] };
  if (id.codec !== 'vorbis') return { info: null, problems: ["le premier flux n'est pas du Vorbis : le pack n'accepte que l'Ogg Vorbis"] };
  if (id.codecVersion !== 0) return { info: null, problems: [`version Vorbis ${String(id.codecVersion)} inconnue, 0 attendue`] };
  if (id.channels === 0 || id.rate === 0) return { info: null, problems: ['en-tête Vorbis invalide : aucun canal ou aucune fréquence'] };
  const info: SoundInfo = { channels: id.channels, rate: id.rate, seconds: scan.seconds };
  if (id.channels !== 1) {
    return { info, problems: [`${String(id.channels)} canaux : le pack n'accepte que le mono, un son stéréo ne baisse pas avec la distance`] };
  }
  return { info, problems: [] };
}

/** One file found under the pack's `sounds/` folder. `bytes` null: not read (not an `.ogg`, or too big). */
export interface FoundFile {
  readonly path: string;
  readonly bytes: Uint8Array | null;
  /** Why it was not read, when it is an `.ogg`. */
  readonly unread?: string;
}

export interface ListedSound {
  /** Path under `sounds/`. */
  readonly path: string;
  readonly id: string | null;
  readonly playName: string | null;
  readonly info: SoundInfo | null;
  readonly category: Category;
  readonly problems: readonly string[];
}

export interface Listing {
  readonly sounds: readonly ListedSound[];
  /** Problems of the pack as a whole (pack.json, sounds.json), not of one sound. */
  readonly problems: readonly string[];
  /** What the Studio could not check (a file it cannot read but the build might): not a refusal. */
  readonly warnings: readonly string[];
  /** Event names declared by hand in sounds.json. */
  readonly events: readonly string[];
  /** Paths (under the build's sound output folder) of hand-placed files. */
  readonly outputFiles: readonly string[];
}

export interface ListingInput {
  readonly files: readonly FoundFile[];
  /** pack.json parsed, undefined when there is none. */
  readonly packJson: unknown;
  readonly packJsonError?: string;
  /** sounds.json parsed, undefined when there is none, the error text when it does not parse. */
  readonly soundsJson: unknown;
  readonly soundsJsonError?: string;
  /** Hand-placed files under the build's sound output folder, relative to it. */
  readonly outputFiles: readonly string[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const idPath = (id: string): string => id.split('.').join('/') + '.ogg';
const NAME_RULE = 'les dossiers et le nom ne prennent que des minuscules, des chiffres, _ et -, sans point';

/** Reads the settings section of pack.json: categories by id, and what is wrong with it. */
function readSettings(packJson: unknown, ids: ReadonlySet<string>): { categories: Map<string, Category>; bySound: Map<string, string[]>; problems: string[] } {
  const categories = new Map<string, Category>();
  const bySound = new Map<string, string[]>();
  const problems: string[] = [];
  const add = (id: string, text: string): void => {
    if (ids.has(id)) bySound.set(id, [...(bySound.get(id) ?? []), text]);
    else problems.push(text);
  };
  if (!isObject(packJson) || !('sounds' in packJson)) return { categories, bySound, problems };
  const section = packJson.sounds;
  if (!isObject(section)) return { categories, bySound, problems: ['pack.json, sounds : un objet { "<son>": { "category": … } } est attendu'] };
  for (const [id, value] of Object.entries(section)) {
    const where = `pack.json, sounds.${id}`;
    if (!ids.has(id)) { problems.push(`${where} : aucun fichier sounds/${idPath(id)} ne porte ce nom`); continue; }
    if (!isObject(value)) { add(id, `${where} : un objet { "category": … } est attendu`); continue; }
    for (const key of Object.keys(value)) if (key !== 'category') add(id, `${where} : clé « ${key} » inconnue, seule « category » est permise`);
    if ('category' in value) {
      if (isCategory(value.category)) categories.set(id, value.category);
      else add(id, `${where}.category : « ${String(value.category)} » inconnue, attendu l'une de ${CATEGORIES.join(', ')}`);
    }
  }
  return { categories, bySound, problems };
}

/** Event names declared by hand in sounds.json, and what is wrong with it. */
function readEvents(input: ListingInput, declares: boolean): { events: string[]; problems: string[]; warnings: string[] } {
  // The build's parser is lenient (comments, single quotes, unquoted names): a file the Studio cannot
  // parse is not necessarily refused, so it is a warning, never a refusal.
  if (input.soundsJsonError !== undefined) {
    return { events: [], problems: [], warnings: [`sounds.json : le Studio n'a pas pu le lire (${input.soundsJsonError}) ; BeltariaContent, plus tolérant, l'accepte peut-être, les doublons ne sont pas vérifiés`] };
  }
  if (input.soundsJson === undefined) return { events: [], problems: [], warnings: [] };
  // The build reads sounds.json only when the pack declares at least one sound.
  if (!isObject(input.soundsJson)) return { events: [], problems: declares ? ['sounds.json : un objet { "<événement>": … } est attendu'] : [], warnings: [] };
  return { events: Object.keys(input.soundsJson), problems: [], warnings: [] };
}

/** The pack's sounds as the build sees them, sorted by path, with every refusal attached. */
export function buildListing(input: ListingInput): Listing {
  const ids = new Set<string>();
  for (const f of input.files) {
    const id = soundId(f.path);
    if (id !== null) ids.add(id);
  }
  const settings = readSettings(input.packJson, ids);
  const declared = readEvents(input, ids.size > 0);
  const events = new Set(declared.events);
  const outputs = new Set(input.outputFiles);
  const sounds = [...input.files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((f): ListedSound => {
    if (!f.path.endsWith('.ogg')) {
      return { path: f.path, id: null, playName: null, info: null, category: DEFAULT_CATEGORY, problems: ["pas un .ogg : le pack n'accepte que l'Ogg Vorbis mono, convertissez ce fichier"] };
    }
    const id = soundId(f.path);
    const problems: string[] = [];
    if (id === null) problems.push(`nom refusé : ${NAME_RULE}`);
    let info: SoundInfo | null = null;
    if (f.bytes) {
      const check = checkPackOgg(f.bytes);
      info = check.info;
      problems.push(...check.problems);
    } else if (f.unread !== undefined) {
      problems.push(f.unread);
    }
    if (id !== null) {
      problems.push(...(settings.bySound.get(id) ?? []));
      if (events.has(playName(id))) problems.push(`${playName(id)} est aussi déclaré à la main dans sounds.json`);
      if (outputs.has(f.path)) problems.push(`un fichier posé à la main occupe déjà la place de ce son dans les assets`);
    }
    return { path: f.path, id, playName: id === null ? null : playName(id), info, category: (id !== null ? settings.categories.get(id) : undefined) ?? DEFAULT_CATEGORY, problems };
  });
  const packProblems = input.packJsonError === undefined ? [] : [`pack.json illisible : ${input.packJsonError}`];
  return { sounds, problems: [...packProblems, ...settings.problems, ...declared.problems], warnings: declared.warnings, events: declared.events, outputFiles: input.outputFiles };
}

/** A sound entry being written: folder and file name under `sounds/`, and its slider. */
export interface Entry {
  readonly folder: string;
  readonly file: string;
  readonly category: Category;
}

export interface EntryCheck {
  /** Path under `sounds/`, null when a name is refused. */
  readonly path: string | null;
  readonly id: string | null;
  readonly playName: string | null;
  /** Refusals: the build would fail. */
  readonly problems: readonly string[];
  /** True when a sound of the pack already has this path (the file would replace it). */
  readonly replaces: boolean;
}

/** Checks an entry against the names and the pack as read. `own` is the path of the pack sound being retouched. */
export function checkEntry(entry: Entry, listing: Listing | null, own: string | null): EntryCheck {
  const folder = entry.folder.trim().replace(/^\/+|\/+$/g, '');
  const path = entryPath(folder, entry.file.trim());
  const id = path === null ? null : soundId(path);
  if (path === null || id === null) return { path: null, id: null, playName: null, problems: ['le dossier et le fichier ne prennent que des minuscules, des chiffres, _ et -, sans point'], replaces: false };
  const name = playName(id);
  const problems: string[] = [];
  if (listing?.events.includes(name)) problems.push(`${name} est déjà déclaré à la main dans sounds.json`);
  if (listing?.outputFiles.includes(path)) problems.push('un fichier posé à la main occupe déjà cette place dans les assets');
  const replaces = path !== own && (listing?.sounds.some((s) => s.path === path) ?? false);
  return { path, id, playName: name, problems, replaces };
}

/** The pack.json setting of an entry, as it is written in the `sounds` section. */
export function settingLine(id: string, category: Category): string {
  return `"sounds": { ${JSON.stringify(id)}: { "category": ${JSON.stringify(category)} } }`;
}
