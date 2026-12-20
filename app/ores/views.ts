// What the side panels of the ore screen show, as plain data in the old page's words (private source
// references left out): the ten hosts, the texture notes, the generation tables. Pure.
import type { Ore, Veins } from '../../src/rules/ores/config';
import { rawOre } from '../../src/rules/ores/edit';
import { hostClashes, toolSummary } from '../../src/rules/ores/form';
import { formatNumber, generationStats } from '../../src/rules/ores/generation';
import type { GenerationStats } from '../../src/rules/ores/generation';
import { HOSTS, hostById } from '../../src/rules/ores/catalog';
import { textureNotes } from '../../src/rules/ores/pack';
import type { Validation } from '../../src/rules/ores/validate';
import { hasOwn, isMap } from '../../src/rules/ores/values';
import type { OreTexture, PackData } from './loader';
import type { Tone } from './wording';

/** Host of the selected entry, when its raw value names one. */
export function selectedHost(text: string | null, sel: string | null): string | null {
  if (text === null || sel === null) return null;
  const raw = rawOre(text, sel);
  return isMap(raw) ? (hostById(raw.host)?.id ?? null) : null;
}

export interface Chip {
  readonly text: string;
  readonly tone: Tone | 'accent' | '';
}

export interface HostView {
  readonly id: string;
  readonly meta: string;
  readonly takenBy: string | null;
  readonly current: boolean;
  readonly clash: boolean;
  readonly chips: readonly Chip[];
}

/** The ten hosts: who takes each, its mechanics, its texture when files were read. */
export function hostViews(text: string | null, sel: string | null, res: Validation | null, pack: PackData): { readonly rows: readonly HostView[]; readonly taken: number } {
  const used = res && res.status !== 'empty' ? res.hostsUsed : {};
  const clashes = hostClashes(res, (id) => (text === null ? undefined : rawOre(text, id)));
  const cur = selectedHost(text, sel);
  const packOres = isMap(pack.pack) && isMap(pack.pack.ores) ? pack.pack.ores : null;
  let taken = 0;
  const rows = HOSTS.map((h): HostView => {
    const by = hasOwn(used, h.id) ? (used[h.id] ?? null) : null;
    if (by) taken++;
    const chips: Chip[] = [
      { text: h.wooden ? 'bois · hache' : 'pierre · pioche', tone: '' },
      { text: 'dureté 2', tone: '' },
      { text: h.wooden ? 'brûle (feu refusé)' : 'explosions 30', tone: '' },
    ];
    const t = pack.textures.get(h.id);
    if (pack.loaded) {
      chips.push({
        text: t ? (t.anim.animated ? `texture animée ${String(t.anim.frames.length)} img.` : `texture ${String(t.image.width)}×${String(t.image.height)}`) : 'pas de texture',
        tone: t ? 'ok' : by ? 'warn' : '',
      });
    }
    if (packOres && hasOwn(packOres, h.id)) chips.push({ text: 'vue d\'item réglée (pack.json)', tone: 'accent' });
    return { id: h.id, meta: `${h.state} ${h.label} · modèle ${h.model}`, takenBy: by, current: cur === h.id, clash: clashes.has(h.id), chips };
  });
  return { rows, taken };
}

export const HOSTS_NOTE = 'Mécanique documentée par BeltariaContent : pierre = dureté 2, pioche, résistance aux explosions de 30 ; bois = dureté 2, hache, brûle — le feu est refusé sur un minerai. La particule de cassage sort de la texture du pack (block/cube_all).';

export interface Line {
  readonly kind: Tone | '';
  readonly text: string;
}

export const NO_TEXTURE_HINT = 'Chargez le dossier pack-src (ou le dossier pack de BeltariaContent) : chaque ores/<hôte>/texture.png recouvre le modèle de son état hôte, et sert de cube à l\'item du minerai.';

/** The notes under the texture preview, in the old page's order. */
export function textureInfo(host: string | null, t: OreTexture | null): Line[] {
  if (host === null || t === null) return [{ kind: '', text: NO_TEXTURE_HINT }];
  const model = hostById(host)?.model ?? host;
  const out: Line[] = [{ kind: '', text: `Bloc dans le monde : ${t.path} recouvre models/block/${model}.json (block/cube_all : six faces et particule de cassage).${t.anim.animated ? ' Le .mcmeta est copié à côté : le bloc est animé.' : ''}` }];
  for (const n of textureNotes({ w: t.image.width, h: t.image.height, anim: t.anim, metaError: t.metaError })) {
    if (n.code === 'metaUnreadable') out.push({ kind: 'warn', text: `texture.png.mcmeta illisible (${n.error}) : le client l'ignorerait.` });
    else if (n.code === 'notSquare') out.push({ kind: 'error', text: `texture ${String(n.w)}×${String(n.h)} sans .mcmeta : le client 1.8.9 refuse une texture non carrée qui n'est pas une animation (« broken aspect ratio and not an animation ») et affiche le damier.` });
    else out.push({ kind: 'warn', text: 'Item du minerai : BeltariaContent copie texture.png à côté de sa règle CIT, mais pas son .mcmeta. Une texture animée (plus haute que large) y arrive donc sans animation, ce que le client 1.8.9 refuse (« broken aspect ratio ») : item probablement en damier en main et en inventaire. Déduit du code, non vérifié en jeu.' });
  }
  return out;
}

/** Options of the texture host select. */
export function textureOptions(pack: PackData, res: Validation | null): { readonly value: string; readonly label: string }[] {
  if (pack.textures.size === 0) return [{ value: '', label: pack.loaded ? 'aucune texture ores/<hôte>/texture.png' : 'chargez le dossier du pack' }];
  const used = res ? res.hostsUsed : {};
  return [...pack.textures.keys()].map((hid) => ({ value: hid, label: hid + (hasOwn(used, hid) && used[hid] ? ' — ' + used[hid] : '') }));
}

/** Caption of the flat texture for frame `fi`. */
export function textureCaption(t: OreTexture, fi: number): string {
  const f = t.anim.frames[fi];
  return t.anim.animated && f ? `image ${String(fi + 1)} / ${String(t.anim.frames.length)} (index ${String(f.index)})` : `texture.png ${String(t.image.width)}×${String(t.image.height)}`;
}

/** Line under the form of an accepted entry. */
export const acceptedLine = (ore: Ore): string =>
  `Entrée acceptée : ${ore.host.id}, ${toolSummary(ore)}, ${String(ore.worlds.size)} monde(s). Item marqué ${ore.markerValue}.`;

export interface WorldGen {
  readonly world: string;
  readonly veins: Veins;
  readonly stats: GenerationStats;
  readonly rows: readonly (readonly [string, string])[];
  readonly rulerLabel: string;
}

export const GEN_INTRO = 'Ce qui se déduit exactement du code de BeltariaContent, monde par monde. Le nombre de blocs posés ne l\'est pas : il dépend de la roche rencontrée (replace) et de la découpe au bord du tronçon.';
export const GEN_LEGEND = 'foncé : centres tirés ; clair : cases qu\'une veine peut atteindre';

/** The "Génération" panel's empty text, or null when the ore has worlds to show. */
export function generationEmpty(ore: Ore | null, sel: string | null): string | null {
  if (!ore) return sel ? 'Entrée refusée par BeltariaContent : rien à générer.' : 'Sélectionnez un minerai accepté.';
  if (ore.worlds.size === 0) return `${ore.id} n'a aucun monde : il ne pousse nulle part.`;
  return null;
}

/** One table per world, in file order. */
export function generationView(ore: Ore): WorldGen[] {
  const fmt = formatNumber;
  return [...ore.worlds].map(([world, v]) => {
    const g = generationStats(v);
    const rows: [string, string][] = [];
    rows.push(['Veines tentées par tronçon', v.veinsPerChunk > 0
      ? `${fmt(g.expected)} en moyenne${g.frac > 0 ? ` (${String(g.whole)} d'office + 1 avec une chance de ${fmt(g.frac * 100, 1)} %)` : ' (exactement, aucun tirage)'}`
      : 'aucune (0) : pas de populateur']);
    if (v.veinsPerChunk > 0) rows.push(['Tronçons avec au moins une veine', g.chunksWithVein >= 1 ? 'tous' : `${fmt(g.chunksWithVein * 100, 2)} % (1 sur ${fmt(g.oneIn ?? 0, 2)})`]);
    rows.push(['Centre de veine', `y ${String(v.minY)} à ${String(v.maxY)}, uniforme : ${String(g.layers)} couche(s), ${fmt(g.perLayer, 4)} centre(s) par couche et par tronçon`]);
    rows.push(['Cases qu\'une veine peut toucher', `y ${String(g.blocksY[0])} à ${String(g.blocksY[1])} (bornes, pire cas)`]);
    rows.push(['Taille', `${String(v.veinSize)} pas de boule (numberOfBlocks vanilla) ; veine taillée au bord du tronçon`]);
    rows.push(['Remplace', v.replace.join(', ')]);
    return { world, veins: v, stats: g, rows, rulerLabel: `Hauteurs : cases possibles y ${String(g.blocksY[0])} à ${String(g.blocksY[1])}, centres y ${String(v.minY)} à ${String(v.maxY)}` };
  });
}
