// The folder's pack-src/glyphs/chars.json is the memory of every icon's character: Export may replace it
// only with a memory built on top of it. These tests drive the real icon store over a folder that holds
// a chars.json (a cancelled, failed or stale read of it), then the Export flow over the same folder, and
// check that chars.json is never planned nor written unless the assembly started from its exact text.
import { describe, expect, it } from 'vitest';
import type { PackSource } from '../../src/pack/source';
import { createPackWriter, type PackWriter } from '../../src/pack/write';
import { decode, fakeFolder, text, type FakeFolder } from '../../src/pack/write-testing';
import type { RgbaImage } from '../../src/rules/glyphs/atlas';
import type { OfferedFile } from '../glyphs/loader';
import { GlyphStore } from '../glyphs/store';
import type { Decoded } from '../glyphs/workspace';
import { glyphGroup } from './files';
import { changesOf, ExportFlow, type FlowState } from './flow';

const CHARS = 'pack-src/glyphs/chars.json';
// The folder's memory: vip and admin hold their characters; a memory built without it would renumber them.
const MEMORY = '{\n  "admin": { "char": "F901", "cells": 1 },\n  "vip": { "char": "F900", "cells": 1 }\n}\n';

const solid = (): RgbaImage => ({ width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4).fill(255) });

/** Decodes any bytes to a 16x16 square; a decode of `slow` bytes waits for `gate`. */
function decoder(slow?: { body: string; gate: Promise<void> }) {
  return async (bytes: Uint8Array): Promise<Decoded> => {
    if (slow && decode(bytes) === slow.body) await slow.gate;
    return { image: solid(), unreadable: null };
  };
}

const dropped = (name: string): OfferedFile => ({ name, path: name, read: () => Promise.resolve(text(name)) });

function folder(): FakeFolder {
  return fakeFolder({
    'pack-src/pack.json': '{ "description": "d" }',
    'pack-src/glyphs/vip/texture.png': 'vip',
    'pack-src/glyphs/admin/texture.png': 'admin',
    [CHARS]: MEMORY,
  });
}

function ready(s: FlowState) {
  if (s.kind !== 'ready') throw new Error('not ready: ' + s.kind);
  return s.plan;
}

/** What Export would plan and write for the icon store's current state over `f`. */
async function exportIcons(store: GlyphStore, f: FakeFolder, writer: PackWriter, open: PackSource = f.source) {
  const group = glyphGroup(store.getState().workspace, store.readLanded(open));
  const flow = new ExportFlow();
  await flow.prepare(writer, f.source.name, group.files);
  const plan = ready(flow.getState());
  await flow.write();
  return { group, plan, changes: changesOf(plan).map((c) => c.path) };
}

describe('Export never replaces the folder\'s chars.json with a memory built without it', () => {
  it('(a) a drop cancelled the folder read: chars.json is neither planned nor written, the dropped icon is', async () => {
    const f = folder();
    const writer = createPackWriter(f.source, f.target);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const store = new GlyphStore({ decode: decoder({ body: 'vip', gate }), pause: () => Promise.resolve() });
    const read = store.loadPack(f.source);
    expect(await store.loadFiles([dropped('depot.png')])).toBe('done');
    release();
    expect(await read).toBe('superseded');
    expect(store.getState().packRead?.status).toBe('cancelled');

    const { group, plan, changes } = await exportIcons(store, f, writer);
    expect(group.problem).toContain('Relis le dossier dans l’écran Icônes');
    expect(plan.files.map((p) => p.path)).not.toContain(CHARS);
    expect(changes).toEqual(['pack-src/glyphs/depot/texture.png']);
    expect(f.writes).not.toContain(CHARS);
    expect(decode(f.files.get(CHARS) ?? new Uint8Array())).toBe(MEMORY);
  });

  it('(b) the folder read failed: chars.json is neither planned nor written', async () => {
    const f = folder();
    const writer = createPackWriter(f.source, f.target);
    // The folder cannot be listed once (a disk hiccup): the read fails, then the folder reads fine again.
    let failed = false;
    const source = { ...f.source, list: (path: string) => (failed ? f.source.list(path) : (failed = true, Promise.reject(new Error('unreadable')))) };
    const store = new GlyphStore({ decode: decoder(), pause: () => Promise.resolve() });
    expect(await store.loadPack(source)).toBe('failed');
    expect(store.readLanded(source)).toBe(false);
    expect(await store.loadFiles([dropped('depot.png')])).toBe('done');

    const { group, plan } = await exportIcons(store, f, writer, source);
    expect(group.problem).toContain('Relis le dossier dans l’écran Icônes');
    expect(plan.files.map((p) => p.path)).not.toContain(CHARS);
    expect(f.writes).not.toContain(CHARS);
    expect(decode(f.files.get(CHARS) ?? new Uint8Array())).toBe(MEMORY);
  });

  it('(c) chars.json changed on disk after the read: it is not written, and the plan says why', async () => {
    const f = folder();
    const writer = createPackWriter(f.source, f.target);
    const store = new GlyphStore({ decode: decoder(), pause: () => Promise.resolve() });
    expect(await store.loadPack(f.source)).toBe('done');
    expect(await store.loadFiles([dropped('depot.png')])).toBe('done');
    const other = MEMORY.replace('}\n}', '},\n  "mod": { "char": "F902", "cells": 1 }\n}');
    f.files.set(CHARS, text(other)); // another program, after the read and before "Comparer"

    const { plan, changes } = await exportIcons(store, f, writer);
    const row = plan.files.find((p) => p.path === CHARS);
    expect(row?.status).toBe('stale');
    expect(changes).toEqual(['pack-src/glyphs/depot/texture.png']);
    expect(f.writes).not.toContain(CHARS);
    expect(decode(f.files.get(CHARS) ?? new Uint8Array())).toBe(other);
  });

  it('a read that landed: chars.json is replaced with the memory built on top of the folder\'s, every old character kept', async () => {
    const f = folder();
    const writer = createPackWriter(f.source, f.target);
    const store = new GlyphStore({ decode: decoder(), pause: () => Promise.resolve() });
    expect(await store.loadPack(f.source)).toBe('done');
    expect(await store.loadFiles([dropped('depot.png')])).toBe('done');

    const { group, changes } = await exportIcons(store, f, writer);
    expect(group.problem).toBeNull();
    expect(changes.sort()).toEqual([CHARS, 'pack-src/glyphs/depot/texture.png']);
    const written = JSON.parse(decode(f.files.get(CHARS) ?? new Uint8Array())) as Record<string, { char: string }>;
    expect(written.vip?.char).toBe('F900');
    expect(written.admin?.char).toBe('F901');
    expect(written.depot).toBeDefined();
  });

  it('a folder without chars.json, read in full: the new chars.json is created', async () => {
    const f = folder();
    f.files.delete(CHARS);
    const writer = createPackWriter(f.source, f.target);
    const store = new GlyphStore({ decode: decoder(), pause: () => Promise.resolve() });
    expect(await store.loadPack(f.source)).toBe('done');
    const { plan } = await exportIcons(store, f, writer);
    expect(plan.files.find((p) => p.path === CHARS)?.status).toBe('create');
    expect(f.files.has(CHARS)).toBe(true);
  });
});
