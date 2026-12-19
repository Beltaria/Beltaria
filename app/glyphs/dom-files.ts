// Browser files to loader input: picked files (with their folder path when a folder was picked) and
// dropped files and folders (walked through the entries API). Names and paths stay untrusted: the
// loader classifies them and refuses what it must.
import type { OfferedFile } from './loader';

const bytesOf = (file: File) => async (): Promise<Uint8Array> => new Uint8Array(await file.arrayBuffer());

export function offeredFromFile(file: File, path = file.webkitRelativePath || file.name): OfferedFile {
  return { name: file.name, path, read: bytesOf(file) };
}

/** Copies the picked files out of the input and resets it, so the same file can be picked again. */
export function takePicked(input: HTMLInputElement): OfferedFile[] {
  const files = [...(input.files ?? [])].map((f) => offeredFromFile(f));
  input.value = '';
  return files;
}

function fileOf(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => { entry.file(resolve, reject); });
}

function readBatch(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => { reader.readEntries(resolve, reject); });
}

function isFile(entry: FileSystemEntry): entry is FileSystemFileEntry {
  return entry.isFile;
}

function isDirectory(entry: FileSystemEntry): entry is FileSystemDirectoryEntry {
  return entry.isDirectory;
}

async function walk(entry: FileSystemEntry, out: OfferedFile[]): Promise<void> {
  if (isFile(entry)) {
    const file = await fileOf(entry);
    out.push(offeredFromFile(file, entry.fullPath.replace(/^\/+/, '')));
  } else if (isDirectory(entry)) {
    const reader = entry.createReader();
    for (;;) {
      const batch = await readBatch(reader);
      if (batch.length === 0) break;
      for (const e of batch) await walk(e, out);
    }
  }
}

/** Every file of a drop, folders walked; must be called synchronously in the drop handler (the list empties after). */
export function droppedFiles(dt: DataTransfer): Promise<OfferedFile[]> {
  const entries = [...dt.items].map((it) => (it.kind === 'file' ? it.webkitGetAsEntry() : null));
  const files = [...dt.files];
  return (async () => {
    if (!entries.some((e) => e?.isDirectory)) return files.map((f) => offeredFromFile(f, f.name));
    const out: OfferedFile[] = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const file = files[i];
      if (entry && entry.isDirectory) await walk(entry, out);
      else if (file) out.push(offeredFromFile(file, file.name));
      else if (entry) await walk(entry, out);
    }
    return out;
  })();
}
