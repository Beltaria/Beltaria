/**
 * CRC-32 (IEEE 802.3, reflected polynomial 0xEDB88320), the checksum stored in zip headers.
 * Lookup table computed once at load (precomputed table pattern); the table is never exposed mutably.
 */

const TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** A copy of the 256-entry lookup table, for tests and diagnostics. */
export function crc32Table(): Uint32Array {
  return TABLE.slice();
}

/** CRC-32 of `bytes`, as an unsigned 32-bit integer. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    // The index is masked to 0..255, so the lookup cannot miss.
    c = (TABLE[(c ^ (bytes[i] ?? 0)) & 255] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
