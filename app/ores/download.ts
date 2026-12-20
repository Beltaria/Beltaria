// The one output of the ore screen: ores.yml as a download. Same bytes as the old page (its Blob of
// the text is UTF-8, line ends untouched) and a name checked at the boundary. Nothing is written to
// the opened folder.
import { downloadName } from './boundary';

/** The bytes of the downloaded file: the text in UTF-8, CRLF kept. */
export const oresBytes = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);

/** Starts the download of `text` under a safe version of `fileName`. */
export function downloadOres(text: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([oresBytes(text)], { type: 'text/yaml' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = downloadName(fileName);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => { URL.revokeObjectURL(url); }, 1000);
}
