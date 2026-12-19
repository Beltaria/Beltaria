/** Error raised by the zip reader and writer; `entry` names the archive member concerned, when known. */
export class ZipError extends Error {
  readonly entry: string | undefined;

  constructor(message: string, entry?: string) {
    super(entry === undefined ? message : `${message} (entry "${entry}")`);
    this.name = 'ZipError';
    this.entry = entry;
  }
}
