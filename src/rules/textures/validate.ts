// Checking a texture and its .png.mcmeta the way Minecraft 1.8.9 reads them (metadata parsing,
// sprite loading, tick-by-tick animation), plus the pack's file naming rules. The pack build copies
// the .mcmeta byte for byte without checking it: this is where it is checked.
// The .mcmeta text and the names come from the user's files: untrusted. Nothing here throws on them.

export type Level = 'error' | 'warn' | 'info' | 'ok';

/** Stable identifier of each check, so a screen can link or group messages without parsing text. */
export type McmetaCode =
  | 'name-ignored' | 'name-pattern' | 'name-ore-only' | 'name-ok' | 'mcmeta-mismatch' | 'items-numbered'
  | 'json-unreadable' | 'root-not-object' | 'extra-section' | 'no-animation' | 'animation-not-object'
  | 'unknown-key' | 'frametime-type' | 'frametime-truncated' | 'frametime-range' | 'frametime-ok'
  | 'frames-type' | 'frame-truncated' | 'frame-negative' | 'frame-time-type' | 'frame-time-range'
  | 'frame-index-missing' | 'frame-index-type' | 'frame-index-range' | 'frame-ignored' | 'frame-type'
  | 'frames-empty' | 'size-type' | 'size-range' | 'size-ignored' | 'interpolate-coerced' | 'interpolate-type'
  | 'image-too-wide' | 'frame-count' | 'height-remainder' | 'index-out-of-range' | 'frames-unused'
  | 'static-not-square' | 'missing-mcmeta' | 'static-ok' | 'no-image-indexes' | 'cycle'
  | 'image-unreadable' | 'add-png';

export interface McmetaMessage {
  readonly level: Level;
  readonly code: McmetaCode;
  /** French text for the screen. */
  readonly text: string;
}

export interface SequenceStep {
  readonly index: number;
  readonly time: number;
}

export interface McmetaInput {
  readonly pngName?: string | undefined;
  readonly mcmetaName?: string | undefined;
  /** null or undefined: no .mcmeta. */
  readonly mcmetaText?: string | null | undefined;
  /** Image size; 0 or absent when there is no readable image. */
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  /** Entry category ("items", "ores"...), or "" when not given. */
  readonly category?: string | undefined;
}

export interface McmetaReport {
  readonly messages: readonly McmetaMessage[];
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly frameCount: number | null;
  readonly sequence: readonly SequenceStep[] | null;
  readonly interpolate: boolean;
  readonly animated: boolean;
}

type Json = Record<string, unknown>;
const isPlainObject = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const show = (v: unknown): string => JSON.stringify(v);
const s = (n: number): string => String(n);

const MAX_INT = 2147483647;
const KNOWN_KEYS = ['frametime', 'frames', 'width', 'height', 'interpolate'];

export function validateMcmeta(input: McmetaInput): McmetaReport {
  const { pngName, mcmetaName, mcmetaText, width, height } = input;
  const cat = input.category ?? '';
  const out: McmetaMessage[] = [];
  const add = (level: Level, code: McmetaCode, text: string): void => {
    out.push({ level, code, text });
  };

  /* 1. Names, as the pack build reads an entry folder. */
  const checkName = (name: string, ext: string): void => {
    if (!name.startsWith('texture')) {
      add('warn', 'name-ignored', `${name} : BC ne lit que texture[_<n>]${ext} dans un dossier d'entrée, ce fichier y serait ignoré.`);
      return;
    }
    const re = ext === '.png' ? /^texture(_\d+)?\.png$/ : /^texture(_\d+)?\.png\.mcmeta$/;
    if (!re.test(name)) add('error', 'name-pattern', `${name} attendu sous la forme texture[_<n>].png[.mcmeta] : BC refuse l'assemblage.`);
    else if (cat === 'ores' && name !== 'texture' + ext) add('error', 'name-ore-only', `${name} : ores/<hôte>/ ne lit que texture${ext}.`);
    else add('ok', 'name-ok', `${name} : nom reconnu par BC.`);
  };
  if (pngName) checkName(pngName, '.png');
  if (mcmetaName) {
    checkName(mcmetaName, '.png.mcmeta');
    if (pngName && mcmetaName !== pngName + '.mcmeta') {
      add('error', 'mcmeta-mismatch', `${mcmetaName} ne correspond pas à ${pngName} : le client cherche ${pngName}.mcmeta, l'animation ne serait pas lue.`);
    }
  }
  if (cat === 'items' && pngName && /^texture_\d+\.png$/.test(pngName)) {
    add('info', 'items-numbered', 'items/ : sans model.json, BC ne cite que texture.png ; texture_<n> sert quand le modèle désigne ./texture_<n>.');
  }

  /* 2. The .mcmeta, as the 1.8.9 client parses it. */
  let animated = false;
  let metaBroken = false;
  let frametime = 1;
  let interpolate = false;
  const frames: { index: number; time: number | null }[] = [];
  if (mcmetaText !== undefined && mcmetaText !== null) {
    let root: unknown;
    try {
      root = JSON.parse(mcmetaText.replace(/^\uFEFF/, ''));
    } catch (e) {
      metaBroken = true;
      add('error', 'json-unreadable', `JSON illisible : ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!metaBroken && !isPlainObject(root)) {
      metaBroken = true;
      add('error', 'root-not-object', 'La racine du .mcmeta doit être un objet JSON { … }.');
    }
    if (!metaBroken && isPlainObject(root)) {
      for (const k of Object.keys(root)) if (k !== 'animation') add('info', 'extra-section', `Section « ${k} » : non vérifiée ici, sans effet sur l'animation.`);
      if (!('animation' in root)) {
        add('warn', 'no-animation', "Aucune section « animation » : l'image est lue comme une texture fixe.");
      } else if (!isPlainObject(root['animation'])) {
        metaBroken = true;
        add('error', 'animation-not-object', `« animation » doit être un objet (« Expected metadata section to be a JsonObject », reçu ${show(root['animation'])}).`);
      } else {
        animated = true;
        const a = root['animation'];
        for (const k of Object.keys(a)) if (!KNOWN_KEYS.includes(k)) add('info', 'unknown-key', `animation.${k} : clé inconnue de 1.8.9, ignorée.`);
        // frametime: an int read from any number (integer part), default 1, otherwise at least 1.
        if ('frametime' in a) {
          const v = a['frametime'];
          if (!isNum(v)) {
            metaBroken = true;
            add('error', 'frametime-type', `frametime : nombre entier attendu (« Expected frametime to be a Int, was ${show(v)} »).`);
          } else {
            const t = Math.trunc(v);
            if (!Number.isInteger(v)) add('warn', 'frametime-truncated', `frametime ${s(v)} : lu ${s(t)} (partie entière).`);
            if (t !== 1 && (t < 1 || t > MAX_INT)) {
              metaBroken = true;
              add('error', 'frametime-range', `frametime ${s(t)} : « Invalid default frame time », au moins 1 tick.`);
            } else {
              frametime = t;
              add('ok', 'frametime-ok', `frametime ${s(t)} tick(s) = ${s(t * 50)} ms par frame.`);
            }
          }
        }
        // frames: numbers (index) or objects {index, time}.
        if ('frames' in a) {
          const list = a['frames'];
          if (!Array.isArray(list)) {
            metaBroken = true;
            add('error', 'frames-type', `frames : liste attendue (« Invalid animation->frames: expected array », reçu ${show(list)}).`);
          } else {
            const items: readonly unknown[] = list;
            items.forEach((el, j) => {
              if (isNum(el)) {
                const idx = Math.trunc(el);
                if (!Number.isInteger(el)) add('warn', 'frame-truncated', `frames[${s(j)}] = ${s(el)} : lu ${s(idx)} (partie entière).`);
                if (idx < 0) {
                  metaBroken = true;
                  add('error', 'frame-negative', `frames[${s(j)}] : index ${s(idx)} négatif, la texture ne se charge pas.`);
                  return;
                }
                frames.push({ index: idx, time: null });
              } else if (isPlainObject(el)) {
                let time: number | null = null;
                if ('time' in el) {
                  const tv = el['time'];
                  if (!isNum(tv)) {
                    metaBroken = true;
                    add('error', 'frame-time-type', `frames[${s(j)}].time : nombre entier attendu (« Expected time to be a Int »).`);
                    return;
                  }
                  time = Math.trunc(tv);
                  if (time < 1) {
                    metaBroken = true;
                    add('error', 'frame-time-range', `frames[${s(j)}].time ${s(time)} : « Invalid frame time », au moins 1 tick.`);
                    return;
                  }
                }
                if (!('index' in el)) {
                  metaBroken = true;
                  add('error', 'frame-index-missing', `frames[${s(j)}] : « Missing index, expected to find a Int ».`);
                  return;
                }
                const iv = el['index'];
                if (!isNum(iv)) {
                  metaBroken = true;
                  add('error', 'frame-index-type', `frames[${s(j)}].index : nombre entier attendu (« Expected index to be a Int »).`);
                  return;
                }
                const idx = Math.trunc(iv);
                if (idx < 0) {
                  metaBroken = true;
                  add('error', 'frame-index-range', `frames[${s(j)}].index ${s(idx)} : « Invalid frame index ».`);
                  return;
                }
                frames.push({ index: idx, time });
              } else if (el === null || Array.isArray(el)) {
                add('warn', 'frame-ignored', `frames[${s(j)}] : ni nombre ni objet, ignoré par le client.`);
              } else {
                metaBroken = true;
                add('error', 'frame-type', `frames[${s(j)}] : nombre ou objet {index, time} attendu (« Expected frames[${s(j)}] to be a Int, was ${show(el)} »).`);
              }
            });
            if (items.length === 0) add('info', 'frames-empty', "frames vide : toutes les frames, dans l'ordre, au rythme de frametime.");
          }
        }
        for (const key of ['width', 'height']) {
          if (!(key in a)) continue;
          const v = a[key];
          if (!isNum(v)) {
            metaBroken = true;
            add('error', 'size-type', `${key} : nombre entier attendu (« Expected ${key} to be a Int »).`);
            continue;
          }
          if (Math.trunc(v) < 1) {
            metaBroken = true;
            add('error', 'size-range', `${key} ${s(Math.trunc(v))} : « Invalid ${key} », au moins 1.`);
            continue;
          }
          add('warn', 'size-ignored', `${key} : lu mais sans effet en 1.8.9 — les frames restent des carrés de la largeur de l'image.`);
        }
        if ('interpolate' in a) {
          const v = a['interpolate'];
          if (typeof v === 'boolean') interpolate = v;
          else if (typeof v === 'string' || typeof v === 'number') {
            // A JSON primitive read as a boolean: true only for the text "true", any case.
            interpolate = String(v).toLowerCase() === 'true';
            add('warn', 'interpolate-coerced', `interpolate ${show(v)} : booléen attendu, lu ${String(interpolate)}.`);
          } else {
            metaBroken = true;
            add('error', 'interpolate-type', `interpolate : booléen attendu (« Expected interpolate to be a Boolean, was ${show(v)} »).`);
          }
        }
      }
    }
  }

  /* 3. The image, as the client cuts it into frames. */
  let frameCount: number | null = null;
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (w > 0 && h > 0) {
    if (animated && !metaBroken) {
      const count = Math.floor(h / w);
      frameCount = count;
      if (count < 1) add('error', 'image-too-wide', `Image ${s(w)}×${s(h)} : plus large que haute, aucune frame ${s(w)}×${s(w)}.`);
      else {
        add('ok', 'frame-count', `${s(count)} frame(s) de ${s(w)}×${s(w)} px (hauteur = n × largeur).`);
        if (h % w) add('warn', 'height-remainder', `Hauteur ${s(h)} pas multiple de la largeur ${s(w)} : les ${s(h % w)} dernières lignes sont ignorées.`);
      }
      const bad = [...new Set(frames.map((f) => f.index))].filter((i) => i >= count).sort((x, y) => x - y);
      for (const i of bad) add('error', 'index-out-of-range', `Index ${s(i)} hors de l'image (${s(count)} frame(s), index 0 à ${s(count - 1)}) : « invalid frameindex ${s(i)} ».`);
      if (frames.length && count > 0) {
        const used = new Set(frames.map((f) => f.index));
        const unused: number[] = [];
        for (let i = 0; i < count; i++) if (!used.has(i)) unused.push(i);
        if (unused.length) add('info', 'frames-unused', `Frame(s) jamais affichée(s) : ${unused.join(', ')}.`);
      }
    } else if (!metaBroken) {
      if (w !== h) {
        add('error', 'static-not-square', `Image ${s(w)}×${s(h)} sans animation : « broken aspect ratio and not an animation », une texture fixe doit être carrée.`);
        if (h > w && h % w === 0 && (mcmetaText === undefined || mcmetaText === null)) {
          add('info', 'missing-mcmeta', `Bande de ${s(h / w)} frames ${s(w)}×${s(w)} : il manque sans doute ${pngName || 'texture.png'}.mcmeta.`);
        }
      } else add('ok', 'static-ok', `Image ${s(w)}×${s(h)} : texture fixe carrée.`);
    }
  } else if (animated && !metaBroken && frames.length) {
    add('info', 'no-image-indexes', "Sans l'image, les index ne peuvent pas être comparés au nombre de frames.");
  }

  /* 4. The sequence the client plays. */
  const hasErrors = out.some((m) => m.level === 'error');
  let sequence: SequenceStep[] | null = null;
  if (!hasErrors && animated) {
    if (frames.length) sequence = frames.map((f) => ({ index: f.index, time: f.time === null ? frametime : f.time }));
    else if (frameCount) sequence = Array.from({ length: frameCount }, (_, i) => ({ index: i, time: frametime }));
    if (sequence) {
      const total = sequence.reduce((sum, f) => sum + f.time, 0);
      add('ok', 'cycle', `Cycle de ${s(sequence.length)} étape(s), ${s(total)} ticks = ${(total * 0.05).toFixed(2)} s${interpolate ? ', interpolé' : ''}.`);
    }
  }
  const errors = out.filter((m) => m.level === 'error');
  return { messages: out, ok: errors.length === 0, errors: errors.map((m) => m.text), frameCount, sequence, interpolate, animated };
}

/**
 * What the checker screen adds around the report: an unreadable image comes first and cancels the
 * sequence; with no image at all, a hint to add one comes last.
 */
export function withImageStatus(
  report: McmetaReport,
  png: { readonly name: string | undefined; readonly given: boolean; readonly readable: boolean },
): McmetaReport {
  if (png.given && !png.readable) {
    const msg: McmetaMessage = { level: 'error', code: 'image-unreadable', text: `${String(png.name)} : image illisible.` };
    return { ...report, messages: [msg, ...report.messages], ok: false, sequence: null };
  }
  if (!png.given) {
    const msg: McmetaMessage = { level: 'info', code: 'add-png', text: "Ajoutez le PNG pour vérifier les dimensions et voir l'animation." };
    return { ...report, messages: [...report.messages, msg] };
  }
  return report;
}

export interface VerdictCounts {
  readonly errors: number;
  readonly warnings: number;
}

export function verdictCounts(messages: readonly { readonly level: Level }[]): VerdictCounts {
  return {
    errors: messages.filter((m) => m.level === 'error').length,
    warnings: messages.filter((m) => m.level === 'warn').length,
  };
}

/** The checker's one-line verdict. */
export function verifySummaryText(c: VerdictCounts): string {
  if (c.errors) return `❌ ${s(c.errors)} erreur(s) : refusé par Minecraft 1.8.9 ou par BC.`;
  if (c.warnings) return `⚠️ Valide, ${s(c.warnings)} avertissement(s).`;
  return '✅ Valide pour Minecraft 1.8.9 et BeltariaContent.';
}

/** Shown when a drop holds neither a .png nor a .mcmeta. */
export const NOTHING_TO_VERIFY = '❌ Déposez un .png et/ou un .png.mcmeta.';

/** From dropped files: the first .png and the first .mcmeta (any case), by position; -1 when absent. */
export function pickVerifyFiles(names: readonly string[]): { readonly png: number; readonly mcmeta: number } {
  return { png: names.findIndex((n) => /\.png$/i.test(n)), mcmeta: names.findIndex((n) => /\.mcmeta$/i.test(n)) };
}

/** "Séquence : 0(2t) → 1(2t)". */
export function sequenceLabel(sequence: readonly SequenceStep[]): string {
  return 'Séquence : ' + sequence.map((f) => `${s(f.index)}(${s(f.time)}t)`).join(' → ');
}

/** Zoom of the checker's preview: whole multiple fitting 192 px, at least 1. */
export function verifyPreviewScale(width: number, height: number): number {
  return Math.max(1, Math.floor(192 / Math.max(width, height, 1)));
}
