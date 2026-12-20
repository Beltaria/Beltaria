// Export file name of the palette page's PNG and the "original name" option of its select.

/** The image 1 file name with its last extension replaced by .png, or null without a file name. */
export function originalPngName(fileName: string | null): string | null {
  return fileName ? fileName.replace(/\.[^/.]+$/, '') + '.png' : null;
}

/** The downloaded name: the original name when chosen and known, else pixelpalette_<w>x<h>.png. */
export function exportFileName(fileName: string | null, choice: string, w: number, h: number): string {
  const original = originalPngName(fileName);
  if (choice === 'original' && original) return original;
  return `pixelpalette_${String(w)}x${String(h)}.png`;
}

/** The "original name" option after each image 1 load: its text, whether disabled, the select's value. */
export function downloadNameOption(fileName: string | null): { text: string; disabled: boolean; value: 'original' | 'dims' } {
  const original = originalPngName(fileName);
  return original
    ? { text: `Nom d'origine (${original})`, disabled: false, value: 'original' }
    : { text: "Nom d'origine (image 1 chargée depuis un fichier)", disabled: true, value: 'dims' };
}
