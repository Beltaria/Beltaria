// The sound rules on synthetic files: Ogg pages and headers, names, the pack listing and its refusals,
// the entry check, the import probe and its bounds, and the retouches. Properties cover the invariants
// (no input ever throws a reader, retouches never change their input and never grow the sound).
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { concat, mp3Frames, oggPage, opusHead, sine, vorbisFile, vorbisIdHeader, wavFile } from '../testing/sound-fixtures';
import {
  downmix, fadeOut, IMPORT_DEFAULT, isNeutral, loudness, NEUTRAL, normaliseGain, parseSeconds, peak, peaks, processSound,
  retouchProblem, SAMPLE_RATE, TARGET_LUFS, trim, trimSilence,
} from './dsp';
import { CATEGORIES, entryPath, isSegment, playName, soundId, suggestName } from './names';
import { readPages, scanOgg } from './ogg';
import { buildListing, checkEntry, checkPackOgg, settingLine, type ListingInput } from './pack';
import { IMPORT_LIMITS, lengthProblem, mpegFrame, nameSizeProblem, probeImport, readMp3, readWav, sniff } from './probe';

const R = SAMPLE_RATE;

describe('ogg pages', () => {
  it('reads every page and the first stream length from its last granule', () => {
    const scan = scanOgg(vorbisFile(1, 44_100, 22_050));
    expect(scan.identity).toMatchObject({ codec: 'vorbis', codecVersion: 0, channels: 1, rate: 44_100 });
    expect(scan.seconds).toBe(0.5);
  });

  it('ignores the granules of another stream', () => {
    const file = concat(vorbisFile(1, 48_000, 48_000, { serial: 1 }), oggPage({ body: new Uint8Array(4), granule: 9_999_999, serial: 2 }));
    expect(scanOgg(file).seconds).toBe(1);
  });

  it('stops at a cut page and keeps what was read before it', () => {
    const whole = vorbisFile(1, 44_100, 44_100);
    expect(readPages(whole.subarray(0, whole.length - 5))).toHaveLength(2);
  });

  it('opus length counts from 48 kHz minus the pre-skip', () => {
    const file = concat(oggPage({ body: opusHead(2, 312), flags: 2 }), oggPage({ body: new Uint8Array(3), granule: 48_312 }));
    expect(scanOgg(file)).toMatchObject({ identity: { codec: 'opus', channels: 2, preSkip: 312 }, seconds: 1 });
  });

  it('never throws on any bytes', async () => {
    await fc.assert(fc.property(fc.uint8Array({ maxLength: 300 }), (bytes) => {
      scanOgg(bytes);
      checkPackOgg(bytes);
      probeImport('x.ogg', bytes);
      probeImport('x.mp3', bytes);
      probeImport('x.wav', bytes);
    }));
  });

  it('never throws on a valid file with any byte changed', async () => {
    const base = vorbisFile(1, 44_100, 1000);
    await fc.assert(fc.property(fc.nat({ max: base.length - 1 }), fc.integer({ min: 0, max: 255 }), (at, value) => {
      const b = base.slice();
      b[at] = value;
      checkPackOgg(b);
      probeImport('x.ogg', b);
    }));
  });
});

describe('checkPackOgg: what the pack accepts', () => {
  it('accepts mono Ogg Vorbis at any rate and any length', () => {
    for (const rate of [8000, 22_050, 44_100, 96_000]) expect(checkPackOgg(vorbisFile(1, rate, rate * 600)).problems).toEqual([]);
  });

  it('refuses stereo and says why', () => {
    const r = checkPackOgg(vorbisFile(2, 44_100, 100));
    expect(r.info?.channels).toBe(2);
    expect(r.problems[0]).toContain('mono');
    expect(r.problems[0]).toContain('distance');
  });

  it('refuses Opus, an unknown stream, a wrong Vorbis version, no channel, no rate', () => {
    expect(checkPackOgg(concat(oggPage({ body: opusHead(1, 0), flags: 2 }))).problems[0]).toContain('Opus');
    expect(checkPackOgg(oggPage({ body: new Uint8Array([0x7f, 0x46, 0x4c, 0x41, 0x43]), flags: 2 })).problems[0]).toContain('Vorbis');
    expect(checkPackOgg(vorbisFile(1, 44_100, 1, { version: 1 })).problems[0]).toContain('version Vorbis 1');
    expect(checkPackOgg(oggPage({ body: vorbisIdHeader(0, 44_100), flags: 2 })).problems[0]).toContain('aucun canal');
    expect(checkPackOgg(oggPage({ body: vorbisIdHeader(1, 0), flags: 2 })).problems[0]).toContain('aucune fréquence');
  });

  it('refuses a page version, a first page without stream start, an empty first page, no OggS', () => {
    expect(checkPackOgg(oggPage({ body: vorbisIdHeader(1, 44_100), flags: 2, version: 1 })).problems[0]).toContain('version de page');
    expect(checkPackOgg(oggPage({ body: vorbisIdHeader(1, 44_100), flags: 0 })).problems[0]).toContain('ne commence pas');
    const empty = oggPage({ body: new Uint8Array(0), flags: 2 });
    empty[26] = 0;
    expect(checkPackOgg(empty.subarray(0, 27)).problems[0]).toContain('vide');
    expect(checkPackOgg(new TextEncoder().encode('RIFF....WAVE')).problems[0]).toContain('OggS');
  });
});

describe('names', () => {
  it('ids, play names and paths', () => {
    expect(soundId('gob/attack.ogg')).toBe('gob.attack');
    expect(soundId('top_level.ogg')).toBe('top_level');
    expect(soundId('a/b/c-d_9.ogg')).toBe('a.b.c-d_9');
    expect(playName('gob.attack')).toBe('beltaria.gob.attack');
    expect(entryPath('gob', 'attack')).toBe('gob/attack.ogg');
    expect(entryPath('', 'attack.ogg')).toBe('attack.ogg');
  });

  it('refuses capitals, dots, spaces, empty names and other extensions', () => {
    for (const p of ['Gob/attack.ogg', 'gob/at.tack.ogg', 'gob/at tack.ogg', 'gob//attack.ogg', 'gob/attack.wav', '.ogg', 'gob/attack.OGG']) expect(soundId(p)).toBeNull();
    expect(entryPath('a.b', 'x')).toBeNull();
    expect(entryPath('a', '')).toBeNull();
    expect(isSegment('é')).toBe(false);
  });

  it('suggests an accepted name for any file name', async () => {
    expect(suggestName('Gobelin Attaque (2).WAV')).toBe('gobelin_attaque_2');
    expect(suggestName('Épée.mp3')).toBe('epee');
    expect(suggestName('***.ogg')).toBe('son');
    await fc.assert(fc.property(fc.string(), (s) => { expect(isSegment(suggestName(s))).toBe(true); }));
  });

  it('every id maps back to exactly one path', async () => {
    const seg = fc.stringMatching(/^[a-z0-9_-]{1,8}$/);
    await fc.assert(fc.property(fc.array(seg, { minLength: 1, maxLength: 4 }), (segs) => {
      const path = segs.join('/') + '.ogg';
      expect(`${soundId(path)?.split('.').join('/') ?? ''}.ogg`).toBe(path);
    }));
  });
});

const file = (path: string, bytes: Uint8Array | null = vorbisFile(1, 44_100, 44_100)) => ({ path, bytes });
const listing = (over: Partial<ListingInput>) => buildListing({ files: [], packJson: undefined, soundsJson: undefined, outputFiles: [], ...over });

describe('buildListing', () => {
  it('lists every sound sorted, with its id, play name, header and category', () => {
    const l = listing({ files: [file('z.ogg'), file('gob/attack.ogg', vorbisFile(1, 22_050, 11_025))], packJson: { sounds: { 'gob.attack': { category: 'hostile' } } } });
    expect(l.sounds.map((s) => [s.path, s.id, s.playName, s.category, s.info?.seconds])).toEqual([
      ['gob/attack.ogg', 'gob.attack', 'beltaria.gob.attack', 'hostile', 0.5],
      ['z.ogg', 'z', 'beltaria.z', 'master', 1],
    ]);
    expect(l.problems).toEqual([]);
  });

  it('a file that is not an .ogg, a refused name and a stereo file are refused on their line', () => {
    const l = listing({ files: [file('a/readme.txt', null), file('a/Bad.ogg'), file('a/st.ogg', vorbisFile(2, 44_100, 10))] });
    expect(l.sounds.find((s) => s.path === 'a/readme.txt')?.problems[0]).toContain('convertissez');
    expect(l.sounds.find((s) => s.path === 'a/Bad.ogg')?.problems[0]).toContain('minuscules');
    expect(l.sounds.find((s) => s.path === 'a/st.ogg')?.problems[0]).toContain('mono');
  });

  it('refuses a setting naming no file, a non-object setting, an unknown key, an unknown category', () => {
    const l = listing({ files: [file('a.ogg'), file('b.ogg'), file('c.ogg')], packJson: { sounds: { ghost: {}, a: 3, b: { volume: 1 }, c: { category: 'loud' } } } });
    expect(l.problems).toEqual(['pack.json, sounds.ghost : aucun fichier sounds/ghost.ogg ne porte ce nom']);
    expect(l.sounds[0]?.problems[0]).toContain('un objet');
    expect(l.sounds[1]?.problems[0]).toContain('« volume » inconnue');
    expect(l.sounds[2]?.problems[0]).toContain('« loud » inconnue');
    expect(l.sounds[2]?.category).toBe('master');
  });

  it('refuses a sounds section that is not an object', () => {
    expect(listing({ packJson: { sounds: [] } }).problems[0]).toContain('un objet');
  });

  it('refuses a sound declared again in sounds.json and a hand-placed file at its output place', () => {
    const l = listing({ files: [file('gob/a.ogg'), file('gob/b.ogg')], soundsJson: { 'beltaria.gob.a': {} }, outputFiles: ['gob/b.ogg'] });
    expect(l.sounds[0]?.problems[0]).toContain('sounds.json');
    expect(l.sounds[1]?.problems[0]).toContain('posé à la main');
    expect(listing({ files: [file('a.ogg')], soundsJson: [1] }).problems[0]).toContain('sounds.json');
  });

  it('sounds.json is judged only when a sound is declared: the build returns before reading it otherwise', () => {
    expect(listing({ soundsJson: [1] }).problems).toEqual([]);
    expect(listing({ files: [file('readme.txt', null)], soundsJson: [1] }).problems).toEqual([]);
  });

  it('a sounds.json the Studio cannot parse is a warning, never a refusal of the build', () => {
    for (const files of [[], [file('a.ogg')]]) {
      const l = listing({ files, soundsJsonError: 'Unexpected token' });
      expect(l.problems).toEqual([]);
      expect(l.warnings).toHaveLength(1);
      expect(l.warnings[0]).toContain("le Studio n'a pas pu le lire (Unexpected token)");
    }
    expect(listing({ files: [file('a.ogg')] }).warnings).toEqual([]);
  });

  it('every category of the client is accepted', () => {
    for (const c of CATEGORIES) expect(listing({ files: [file('a.ogg')], packJson: { sounds: { a: { category: c } } } }).sounds[0]?.category).toBe(c);
  });
});

describe('checkEntry and the setting line', () => {
  const l = listing({ files: [file('gob/attack.ogg')], soundsJson: { 'beltaria.gob.taken': {} }, outputFiles: ['gob/placed.ogg'] });

  it('an accepted entry gives its path, id and play name', () => {
    expect(checkEntry({ folder: 'gob', file: 'roar', category: 'hostile' }, l, null)).toEqual({ path: 'gob/roar.ogg', id: 'gob.roar', playName: 'beltaria.gob.roar', problems: [], replaces: false });
    expect(checkEntry({ folder: ' /gob/ ', file: 'roar.ogg', category: 'hostile' }, l, null).path).toBe('gob/roar.ogg');
  });

  it('refuses names, a sounds.json event and an occupied output place; says when it replaces a pack sound', () => {
    expect(checkEntry({ folder: 'Gob', file: 'roar', category: 'master' }, l, null).problems[0]).toContain('minuscules');
    expect(checkEntry({ folder: 'gob', file: 'taken', category: 'master' }, l, null).problems[0]).toContain('sounds.json');
    expect(checkEntry({ folder: 'gob', file: 'placed', category: 'master' }, l, null).problems[0]).toContain('posé à la main');
    expect(checkEntry({ folder: 'gob', file: 'attack', category: 'master' }, l, null).replaces).toBe(true);
    expect(checkEntry({ folder: 'gob', file: 'attack', category: 'master' }, l, 'gob/attack.ogg').replaces).toBe(false);
  });

  it('writes the pack.json setting', () => {
    expect(settingLine('gob.attack', 'hostile')).toBe('"sounds": { "gob.attack": { "category": "hostile" } }');
  });
});

describe('import probe', () => {
  it('refuses other extensions, empty and oversized files by name and size, before reading', () => {
    expect(nameSizeProblem('a.flac', 10)).toBe('« a.flac » : seuls les fichiers .ogg, .mp3 et .wav sont acceptés.');
    expect(nameSizeProblem('a.wav', 0)).toContain('vide');
    expect(nameSizeProblem('a.WAV', IMPORT_LIMITS.maxBytes + 1)).toContain('au-delà de la limite de 32 Mio');
    expect(nameSizeProblem('a.Mp3', 10)).toBeNull();
  });

  it('reads a WAV length from its chunks, clamped to the bytes present', () => {
    const wav = wavFile([sine(0.5, 8000, 440, 0.5), sine(0.5, 8000, 440, 0.5)], 8000);
    expect(readWav(wav)).toEqual({ channels: 2, rate: 8000, seconds: 0.5 });
    const cut = wav.slice(0, 44 + 8000);
    expect(readWav(cut)).toEqual({ channels: 2, rate: 8000, seconds: 0.25 });
    const lying = wav.slice();
    new DataView(lying.buffer).setUint32(40, 0xffffffff, true);
    expect(readWav(lying)).toMatchObject({ seconds: 0.5 });
    expect(readWav(wav.slice(0, 30))).toBe('bloc fmt coupé');
  });

  it('counts a WAV length the way a decoder does: a forged byte rate cannot shorten it', () => {
    const wav = wavFile([new Float32Array(8000 * 301)], 8000);
    expect(probeImport('a.wav', wav)).toEqual({ ok: false, problem: '« a.wav » : 301 s, au-delà de la limite de 300 s.' });
    const forged = wav.slice();
    new DataView(forged.buffer).setUint32(28, 2_000_000_000, true);
    expect(probeImport('a.wav', forged)).toEqual({ ok: false, problem: '« a.wav » : 301 s, au-delà de la limite de 300 s.' });
    // The block-align field is checked against the frame the decoder uses, never trusted for the length.
    for (const align of [0, 65_535]) {
      const forgedAlign = wav.slice();
      new DataView(forgedAlign.buffer).setUint16(32, align, true);
      expect(readWav(forgedAlign)).toBe(`bloc fmt incohérent : trame de ${String(align)} octets annoncée, 2 attendus`);
    }
    const noBits = wav.slice();
    new DataView(noBits.buffer).setUint16(34, 0, true);
    expect(readWav(noBits)).toBe('bloc fmt invalide : aucun canal, aucune fréquence ou aucune taille d’échantillon');
    // A compressed coding packs many samples per block: its length cannot be bounded from the size.
    const adpcm = wav.slice();
    new DataView(adpcm.buffer).setUint16(20, 0x0011, true);
    expect(readWav(adpcm)).toBe('codage 17 non pris en charge (PCM attendu)');
  });

  it('reads an MP3 length from its frames, after an ID3 tag, skipping garbage', () => {
    expect(mpegFrame(mp3Frames(1), 0)).toEqual({ length: 417, samples: 1152, rate: 44_100, channels: 1 });
    const r = readMp3(concat(mp3Frames(10, true), new Uint8Array([1, 2, 3]), mp3Frames(5)));
    expect(typeof r === 'string' ? r : r.seconds).toBeCloseTo((15 * 1152) / 44_100, 6);
    expect(readMp3(new Uint8Array(100))).toBe('aucune trame MP3');
  });

  it('an ID3v1 tag ends the frames only as the last 128 bytes, not in the middle of a joined file', () => {
    const tag = new Uint8Array(128);
    tag.set([0x54, 0x41, 0x47]);
    const length = (r: ReturnType<typeof readMp3>): number => (typeof r === 'string' ? Number.NaN : r.seconds);
    expect(length(readMp3(concat(mp3Frames(3), tag, mp3Frames(2))))).toBeCloseTo((5 * 1152) / 44_100, 6);
    expect(length(readMp3(concat(mp3Frames(3), tag)))).toBeCloseTo((3 * 1152) / 44_100, 6);
  });

  it('sniffs the format from the content, not the name', () => {
    expect(sniff(wavFile([new Float32Array(4)], 8000))).toBe('wav');
    expect(sniff(vorbisFile(1, 8000, 1))).toBe('ogg');
    expect(sniff(mp3Frames(1))).toBe('mp3');
    expect(sniff(new Uint8Array([1, 2, 3, 4]))).toBeNull();
    expect(probeImport('voix.mp3', wavFile([new Float32Array(8000)], 8000))).toMatchObject({ ok: true, probe: { format: 'wav' } });
  });

  it('refuses unknown content, unreadable headers, silence-length and too long files with the file named', () => {
    expect(probeImport('a.wav', new Uint8Array([1, 2, 3]))).toEqual({ ok: false, problem: "« a.wav » : ni Ogg, ni MP3, ni WAV d'après son contenu." });
    expect(probeImport('a.ogg', oggPage({ body: new Uint8Array([9, 9]), flags: 2 }))).toEqual({ ok: false, problem: '« a.ogg » : fichier Ogg illisible, flux Ogg ni Vorbis ni Opus.' });
    expect(probeImport('a.wav', wavFile([new Float32Array(0)], 8000))).toEqual({ ok: false, problem: '« a.wav » : aucun son dans ce fichier.' });
    expect(probeImport('long.ogg', vorbisFile(1, 8000, 8000 * 301))).toEqual({ ok: false, problem: '« long.ogg » : 301 s, au-delà de la limite de 300 s.' });
    expect(lengthProblem('a', Number.NaN)).toContain('aucun son');
    expect(probeImport('st.ogg', vorbisFile(2, 48_000, 48_000))).toEqual({ ok: true, probe: { format: 'ogg', channels: 2, rate: 48_000, seconds: 1 } });
  });
});

describe('retouches', () => {
  it('downmix averages the channels', () => {
    expect([...downmix([new Float32Array([1, 0.5]), new Float32Array([0, -0.5])])]).toEqual([0.5, 0]);
    expect(downmix([])).toHaveLength(0);
  });

  it('trim, silence removal and fade', () => {
    const s = new Float32Array([0, 0, 0.5, 0.2, 0, 0.1, 0.0001, 0]);
    expect([...trimSilence(s)].map((x) => Math.round(x * 10) / 10)).toEqual([0.5, 0.2, 0, 0.1]);
    expect(trimSilence(new Float32Array(10))).toHaveLength(0);
    expect(trim(new Float32Array(10), 10, 0.2, 0.3)).toHaveLength(5);
    expect(trim(new Float32Array(10), 10, 2, 2)).toHaveLength(0);
    expect([...fadeOut(new Float32Array([1, 1, 1, 1]), 2, 1)]).toEqual([1, 1, 0.5, 0]);
  });

  it('loudness of a full-scale 1 kHz sine is -3 LUFS (BS.1770), and normalising reaches the target', () => {
    const s = sine(2, R, 1000, 1);
    expect(loudness(s, R)).toBeCloseTo(-3.01, 1);
    const quiet = sine(1, R, 1000, 0.05);
    const out = processSound(quiet, R, { ...NEUTRAL, normalise: true });
    expect(loudness(out, R)).toBeCloseTo(TARGET_LUFS, 1);
    expect(loudness(new Float32Array(100), R)).toBe(Number.NEGATIVE_INFINITY);
    expect(normaliseGain(new Float32Array(100), R)).toBe(1);
  });

  it('a short sound is measured as one block of its own length', () => {
    expect(Number.isFinite(loudness(sine(0.1, R, 1000, 0.5), R))).toBe(true);
  });

  it('normalising never pushes a peak above -1 dBFS', () => {
    const spike = new Float32Array(R);
    spike[100] = 0.9;
    expect(peak(processSound(spike, R, { ...NEUTRAL, normalise: true }))).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-6);
  });

  it('checks the retouches against the length', () => {
    expect(retouchProblem(NEUTRAL, 1)).toBeNull();
    expect(retouchProblem({ ...NEUTRAL, trimStart: -1 }, 1)).toContain('Couper le début');
    expect(retouchProblem({ ...NEUTRAL, trimEnd: Number.NaN }, 1)).toContain('Couper la fin');
    expect(retouchProblem({ ...NEUTRAL, trimStart: 0.5, trimEnd: 0.5 }, 1)).toContain('prennent tout le son');
    expect(retouchProblem({ ...NEUTRAL, trimStart: 0.5, fadeOut: 0.6 }, 1)).toContain('plus long que ce qui reste');
    expect(isNeutral(NEUTRAL)).toBe(true);
    expect(isNeutral(IMPORT_DEFAULT)).toBe(false);
  });

  it('parses seconds as typed', () => {
    expect(parseSeconds('0,25')).toBe(0.25);
    expect(parseSeconds(' 1.5 ')).toBe(1.5);
    expect(parseSeconds('')).toBe(0);
    expect(parseSeconds('-1')).toBeNaN();
    expect(parseSeconds('1e3')).toBeNaN();
  });

  it('peaks has one value per bar', () => {
    expect(peaks(new Float32Array([0.1, -0.9, 0.3, 0.2]), 2)).toEqual([expect.closeTo(0.9, 5), expect.closeTo(0.3, 5)]);
    expect(peaks(new Float32Array(0), 3)).toEqual([0, 0, 0]);
  });

  it('never changes its input, never grows the sound, stays within [-1, 1]', async () => {
    const samples = fc.float32Array({ minLength: 0, maxLength: 3000, min: -1, max: 1, noNaN: true });
    const secs = fc.double({ min: 0, max: 0.05, noNaN: true });
    await fc.assert(fc.property(samples, secs, secs, secs, fc.boolean(), fc.boolean(), (s, a, b, f, rs, n) => {
      const copy = s.slice();
      const out = processSound(s, 8000, { trimStart: a, trimEnd: b, fadeOut: f, removeSilence: rs, normalise: n });
      expect(s).toEqual(copy);
      expect(out.length).toBeLessThanOrEqual(s.length);
      for (const x of out) expect(Math.abs(x)).toBeLessThanOrEqual(1);
    }), { numRuns: 200 });
  });
});
