// Downloads of the armour screen. Nothing is written into the opened folder: every output is a file the
// browser saves. A PNG is encoded by the browser's own canvas encoder from the exact pixels (the old
// fusion page's path, so the bytes match); the set zip is built by the pure zip writer.
import type { Pixels } from '../../src/rules/fusion/palette';
import { pixelsCanvas } from './paint';

function save(name: string, href: string, revoke: boolean): void {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (revoke) setTimeout(() => { URL.revokeObjectURL(href); }, 1000);
}

export function downloadPng(name: string, image: Pixels): void {
  save(name, pixelsCanvas(image).toDataURL('image/png'), false);
}

export function downloadZip(name: string, bytes: Uint8Array): void {
  save(name, URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' })), true);
}
