// The files the Grades tab produces: the rank's texture.png, the level style's zip of twelve pieces,
// and the same pieces offered to the icon store (glyphs/<id>/texture.png, as a pack holds them).
// Pure and synchronous: PNGs come from the pure encoder, the zip from the deterministic writer.
import { writeZip, type ZipInputEntry } from '../../src/core/zip-write';
import { levelEntryNames } from '../../src/rules/ranks/badge';
import { encodePng } from '../glyphs/png-encode';
import type { OfferedFile } from '../glyphs/loader';
import type { BadgeView, LevelView, RankView } from './view';

/** The rank download's name, as the old page saved it. */
export const RANK_FILE_NAME = 'texture.png';

export interface Download {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly type: string;
}

export function rankDownload(view: RankView): Download {
  return { name: RANK_FILE_NAME, bytes: encodePng(view.badge.image), type: 'image/png' };
}

/** The level archive's entries: <style>_<piece>/texture.png, in piece order. */
export function levelEntries(view: LevelView): ZipInputEntry[] {
  const names = levelEntryNames(view.style, view.level.pieces);
  return view.level.pieces.map((p, i) => ({ name: names[i] ?? '', data: encodePng(p.image) }));
}

export function levelDownload(view: LevelView): Download {
  return { name: view.facts.archive, bytes: writeZip(levelEntries(view)), type: 'application/zip' };
}

export const downloadOf = (view: BadgeView): Download => (view.kind === 'rank' ? rankDownload(view) : levelDownload(view));

/** Ids the send would create, each with its image. */
function sendItems(view: BadgeView): { readonly id: string; readonly bytes: () => Uint8Array }[] {
  if (view.kind === 'rank') return [{ id: view.facts.id, bytes: () => encodePng(view.badge.image) }];
  return view.level.pieces.map((p) => ({ id: `${view.style}_${p.name}`, bytes: () => encodePng(p.image) }));
}

export type SendPlan =
  | { readonly files: readonly OfferedFile[]; readonly paths: readonly string[] }
  | { readonly problem: string };

/** What a click on "Envoyer dans l'onglet Icônes" would offer to the icon store, or why it is refused. */
export function sendPlan(view: BadgeView): SendPlan {
  if (view.kind === 'rank') {
    const bad = view.facts.before.find((i) => i.code === 'id-problem');
    if (bad) return { problem: `Envoi impossible : le pack refuserait l’identifiant « ${view.facts.id} ». Corrigez-le d’abord.` };
    if (view.dotsProblem !== null) return { problem: 'Envoi impossible : ' + view.dotsProblem };
  } else if (view.facts.before.some((i) => i.code === 'style-reserved')) {
    return { problem: 'Envoi impossible : un style ne commence pas par raw_. Corrigez-le d’abord.' };
  }
  const files = sendItems(view).map(({ id, bytes }): OfferedFile => {
    const path = `glyphs/${id}/texture.png`;
    return { name: 'texture.png', path, read: () => Promise.resolve(bytes()) };
  });
  return { files, paths: files.map((f) => f.path) };
}
