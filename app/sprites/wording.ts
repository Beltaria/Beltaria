// French wording of the sprites screen, one place. The messages the old pages showed keep their exact
// text (the Playwright spec compares them); the rest is new screen copy.
import { framesPerSecond } from '../../src/rules/textures/mcmeta';
import type { DemoItem } from '../../src/rules/textures/demo';

const n = (v: number): string => String(v);

export const WORDS = {
  demoLoaded: (kind: DemoItem): string =>
    kind === 'sword' ? 'Épée Sanguinaire / Améthyste 32×32 chargée.' : 'Pioche Sanguinaire / Améthyste 32×32 chargée.',
  notAnImage: 'Veuillez sélectionner un fichier image valide (PNG, WebP, GIF, JPG).',
  fileUnreadable: 'Impossible de lire ce fichier.',
  imageUnreadable: 'Impossible de lire cette image (fichier corrompu ou format non supporté).',
  noSize: 'Image sans dimensions exploitables (0 px).',
  imported: (w: number, h: number, frames: number): string =>
    `Image importée en ${n(w)}×${n(h)} px ! Spritesheet : ${n(w)}×${n(h * frames)} px.`,
  importedNonSquare: (w: number, h: number): string =>
    `Attention : image non carrée (${n(w)}×${n(h)}). Minecraft 1.8.9 découpe les frames en ${n(w)}×${n(w)} px, l'animation sera incorrecte en jeu.`,
  presetApplied: "Preset d'animation appliqué !",
  newSeed: 'Nouvelle disposition de particules générée !',
  forgeTooBig: (w: number, h: number): string =>
    `Spritesheet trop grand pour le navigateur (${n(w)}×${n(h)} px) : réduisez le nombre de frames ou la taille de l'image.`,
  badNumber: 'Numéro <n> invalide : entier ≥ 1 attendu.',
  pngSaved: (name: string, w: number, h: number): string => `Spritesheet exporté : ${name} (${n(w)}×${n(h)} px) !`,
  mcmetaSaved: (name: string): string => `Fichier ${name} téléchargé !`,
  copied: 'Code .png.mcmeta copié dans le presse-papiers !',
  copyFailed: 'Copie refusée par le navigateur : sélectionnez le code et copiez-le à la main',
  nothingToExport: 'Rien à exporter.',
  forgeZipTooBig: 'Spritesheet trop grand pour le navigateur.',
  zipSaved: (file: string, cat: string, id: string, bc: string): string =>
    `Zip ${file} : ${cat}/${id}/${bc} + .mcmeta, à décompresser dans pack-src/`,
  gifUnreadable: 'Erreur : Impossible de lire ce fichier GIF. Il est peut-être corrompu.',
  stripFailed: 'Erreur : la bande n\'a pas pu être encodée',
  mcmetaTooBig: (name: string): string => `❌ « ${name} » : plus de 1 Mo, ce n'est pas un .mcmeta.`,
  fileChosen: (name: string): string => 'Fichier sélectionné : ' + name,
  zipLabel: (cat: string, id: string): string => `⬇ Zip BC (${cat}/${id || '<id>'}/)`,
  idLabel: (cat: string): string => (cat === 'ores' ? 'Bloc hôte' : 'Identifiant'),
  frameCount: (v: number): string => `${n(v)} frames`,
  frameTime: (ticks: number): string => `${n(ticks)} tick${ticks > 1 ? 's' : ''} (${n(framesPerSecond(ticks))} FPS)`,
  percent: (v: number): string => `${n(v)}%`,
  px: (v: number): string => `${n(v)} px`,
  verifyFiles: (png: string | undefined, mcmeta: string | undefined): string =>
    [png, mcmeta].filter((x) => x).join(' + ') || 'Aucun fichier.',
} as const;
