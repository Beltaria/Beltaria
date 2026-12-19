// The animation forge's generator: palette, target mask, and N looping frames of glint, particles
// and pulse drawn on a pixel-art item, stacked into a strip. Same formulas, same rounding and the
// same random draws (mulberry32, seeded) as the page, so a seed always gives the same strip.
import { clamp, classifyColorFamilyForAnimation, hexToRgb, rgbToHex, rgbToHsl, type ColourFamily, type Hsl } from '../../core/colour';
import { checkImage, stackFrames, type RgbaImage } from './strip';

export type MaskMode = 'color' | 'head_geo' | 'all' | (string & {});
export type GeoDirection = 'top_right' | 'top_left' | 'top' | (string & {});
export type GlintAngle = 'diag_1' | 'diag_2' | 'horizontal' | 'vertical' | (string & {});
export type GlintStyle = 'pixel_crisp' | 'soft' | (string & {});
export type ParticleMode = 'sparkles' | 'embers' | 'drips' | 'orbit' | (string & {});
export type ParticleShape = 'mixed' | 'px1' | 'star3' | 'streak' | (string & {});
export type ParticleLayer = 'around' | 'behind' | 'front' | (string & {});
export type PulseMode = 'inner_glow' | 'outer_outline' | 'both' | (string & {});

export interface MaskSettings {
  readonly maskMode: MaskMode;
  readonly geoDirection: GeoDirection;
  /** Percent. */
  readonly geoThreshold: number;
  readonly geoExcludeDark: boolean;
}

export interface EffectSettings extends MaskSettings {
  readonly frameCount: number;
  readonly frameTimeTicks: number;
  readonly interpolateMcmeta: boolean;
  readonly enableGlint: boolean;
  readonly glintColor: string;
  readonly glintAngle: GlintAngle;
  readonly glintStyle: GlintStyle;
  readonly glintWidth: number;
  readonly glintIntensity: number;
  readonly enableParticles: boolean;
  readonly particleMode: ParticleMode;
  readonly particleShape: ParticleShape;
  readonly particleCount: number;
  readonly particleSpread: number;
  readonly particleLayer: ParticleLayer;
  readonly particleColor1: string;
  readonly particleColor2: string;
  readonly randomSeed: number;
  readonly enablePulse: boolean;
  readonly pulseColor: string;
  readonly pulseMode: PulseMode;
  readonly pulseStrength: number;
}

export const DEFAULT_EFFECTS: EffectSettings = Object.freeze({
  frameCount: 10,
  frameTimeTicks: 2,
  interpolateMcmeta: false,
  maskMode: 'color',
  geoDirection: 'top_right',
  geoThreshold: 52,
  geoExcludeDark: true,
  enableGlint: true,
  glintColor: '#F5D0FE',
  glintAngle: 'diag_1',
  glintStyle: 'pixel_crisp',
  glintWidth: 5,
  glintIntensity: 75,
  enableParticles: true,
  particleMode: 'sparkles',
  particleShape: 'mixed',
  particleCount: 9,
  particleSpread: 5,
  particleLayer: 'around',
  particleColor1: '#E879F9',
  particleColor2: '#FDE047',
  randomSeed: 1337,
  enablePulse: false,
  pulseColor: '#C026D3',
  pulseMode: 'inner_glow',
  pulseStrength: 45,
});

/** The item shown at start, and its name. */
export const DEFAULT_ITEM_NAME = 'pioche_sanguinaire';

export type PresetId = 'glint_sparkles' | 'sanguine_drips' | 'rising_embers' | 'cryo_orbit';

export const PRESETS: Readonly<Record<PresetId, Partial<EffectSettings>>> = Object.freeze({
  glint_sparkles: Object.freeze({
    enableGlint: true, glintColor: '#F5D0FE', glintAngle: 'diag_1', glintWidth: 5, glintIntensity: 80,
    enableParticles: true, particleMode: 'sparkles', particleShape: 'mixed', particleCount: 10, particleSpread: 5,
    particleColor1: '#E879F9', particleColor2: '#FDE047',
    enablePulse: false,
  }),
  sanguine_drips: Object.freeze({
    enableGlint: true, glintColor: '#FDA4AF', glintAngle: 'diag_2', glintWidth: 4, glintIntensity: 75,
    enableParticles: true, particleMode: 'drips', particleShape: 'streak', particleCount: 9, particleSpread: 6,
    particleColor1: '#F43F5E', particleColor2: '#881337',
    enablePulse: true, pulseMode: 'inner_glow', pulseColor: '#E11D48', pulseStrength: 40,
  }),
  rising_embers: Object.freeze({
    enableGlint: true, glintColor: '#FDE68A', glintAngle: 'vertical', glintWidth: 5, glintIntensity: 70,
    enableParticles: true, particleMode: 'embers', particleShape: 'mixed', particleCount: 12, particleSpread: 6,
    particleColor1: '#F59E0B', particleColor2: '#FEF08A',
    enablePulse: true, pulseMode: 'outer_outline', pulseColor: '#F59E0B', pulseStrength: 50,
  }),
  cryo_orbit: Object.freeze({
    enableGlint: true, glintColor: '#E0F2FE', glintAngle: 'diag_1', glintWidth: 5, glintIntensity: 75,
    enableParticles: true, particleMode: 'orbit', particleShape: 'mixed', particleCount: 8, particleSpread: 5,
    particleColor1: '#38BDF8', particleColor2: '#E0F2FE',
    enablePulse: true, pulseMode: 'inner_glow', pulseColor: '#0284C7', pulseStrength: 40,
  }),
});

/** A preset overrides some settings; an unknown id changes nothing (as on the page). */
export function applyPreset(settings: EffectSettings, id: string): EffectSettings {
  const p = Object.hasOwn(PRESETS, id) ? PRESETS[id as PresetId] : undefined;
  return p ? { ...settings, ...p } : settings;
}

/** Deterministic generator (mulberry32): each call of the returned function gives the next draw in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PaletteColour {
  readonly hex: string;
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly hsl: Hsl;
  readonly count: number;
  readonly family: ColourFamily;
}

/** Visible colours (alpha >= 16) with their pixel counts, darkest first (stable for equal lightness). */
export function extractPalette(img: RgbaImage): ReadonlyMap<string, PaletteColour> {
  checkImage(img, 'image');
  const map = new Map<string, { hex: string; r: number; g: number; b: number; hsl: Hsl; count: number; family: ColourFamily }>();
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if ((d[i + 3] as number) < 16) continue;
    const r = d[i] as number, g = d[i + 1] as number, b = d[i + 2] as number;
    const hex = rgbToHex(r, g, b);
    const known = map.get(hex);
    if (known) known.count++;
    else map.set(hex, { hex, r, g, b, hsl: rgbToHsl(r, g, b), count: 1, family: classifyColorFamilyForAnimation(hex) });
  }
  return new Map([...map.entries()].sort((a, b) => a[1].hsl.l - b[1].hsl.l));
}

/**
 * Colours targeted at start: every purple one if any; otherwise the family with the most pixels,
 * black outlines excluded (the first family reaching the top count wins).
 */
export function autoSelectHeadColors(palette: ReadonlyMap<string, PaletteColour>): ReadonlySet<string> {
  const colours = [...palette.values()];
  if (colours.some((c) => c.family.id === 'purple')) {
    return new Set(colours.filter((c) => c.family.id === 'purple').map((c) => c.hex));
  }
  const famCounts = new Map<string, number>();
  for (const c of colours) {
    if (c.family.id === 'outline') continue;
    famCounts.set(c.family.id, (famCounts.get(c.family.id) ?? 0) + c.count);
  }
  let bestFam: string | null = null;
  let bestCnt = -1;
  for (const [fid, cnt] of famCounts) {
    if (cnt > bestCnt) { bestCnt = cnt; bestFam = fid; }
  }
  return new Set(bestFam ? colours.filter((c) => c.family.id === bestFam).map((c) => c.hex) : []);
}

/** "All but outlines": every colour that is not a black outline. */
export function selectAllButOutline(palette: ReadonlyMap<string, PaletteColour>): ReadonlySet<string> {
  return new Set([...palette.values()].filter((c) => c.family.id !== 'outline').map((c) => c.hex));
}

/**
 * 1 for each pixel the effects act on. "all": every visible pixel; "color": visible pixels whose
 * colour is targeted; "head_geo": visible pixels in the top-right / top-left / top part of the image,
 * by the threshold, optionally without dark pixels (lightness <= 12). Other modes target nothing.
 */
export function buildTargetMask(img: RgbaImage, m: MaskSettings, targeted: ReadonlySet<string>): Uint8Array {
  checkImage(img, 'image');
  const { width: w, height: h, data: d } = img;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p = idx * 4;
      if ((d[p + 3] as number) < 16) continue;
      const r = d[p] as number, g = d[p + 1] as number, b = d[p + 2] as number;
      if (m.maskMode === 'all') mask[idx] = 1;
      else if (m.maskMode === 'color') {
        if (targeted.has(rgbToHex(r, g, b))) mask[idx] = 1;
      } else if (m.maskMode === 'head_geo') {
        if (m.geoExcludeDark && rgbToHsl(r, g, b).l <= 12) continue;
        const normX = x / Math.max(1, w - 1);
        const normY = y / Math.max(1, h - 1);
        const cutoff = m.geoThreshold / 100;
        let score: number;
        if (m.geoDirection === 'top_right') score = (normX + (1 - normY)) / 2;
        else if (m.geoDirection === 'top_left') score = ((1 - normX) + (1 - normY)) / 2;
        else score = 1 - normY;
        if (score >= 1 - cutoff) mask[idx] = 1;
      }
    }
  }
  return mask;
}

interface Point { readonly x: number; readonly y: number }

interface Particle {
  readonly phaseOffset: number;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly dripX: number;
  readonly dripY: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly orbitRadiusX: number;
  readonly orbitRadiusY: number;
  readonly orbitTilt: number;
  readonly useSecondaryColor: boolean;
  readonly isStarCandidate: boolean;
}

export interface ForgeResult {
  /** N frames of the item's size, N = frameCount clamped to 2..64. */
  readonly frames: readonly RgbaImage[];
  /** The frames stacked: width x (height * N). */
  readonly strip: RgbaImage;
}

/**
 * Generates the looping frames. Frame f is drawn at progress f / N: pulse first, then glint, then
 * particles. The base image is never modified.
 */
export function generateFrames(img: RgbaImage, st: EffectSettings, targeted: ReadonlySet<string>): ForgeResult {
  checkImage(img, 'image');
  const w = img.width;
  const h = img.height;
  if (w === 0 || h === 0) throw new RangeError(`image vide : ${String(w)}×${String(h)}`);
  const baseData = img.data;
  const N = clamp(st.frameCount, 2, 64);
  if (!Number.isInteger(N)) throw new RangeError(`nombre de frames non entier : ${String(st.frameCount)}`);
  const mask = buildTargetMask(img, st, targeted);

  const targetedPixels: Point[] = [];
  const bottomEdgePixels: Point[] = [];
  const outlineCandidatePixels: Point[] = [];
  let sumX = 0, sumY = 0;
  const alphaAt = (x: number, y: number): number => baseData[(y * w + x) * 4 + 3] as number;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const alpha = alphaAt(x, y);
      if (alpha >= 16 && mask[idx] === 1) {
        targetedPixels.push({ x, y });
        sumX += x;
        sumY += y;
        if (y + 1 < h && alphaAt(x, y + 1) < 16) bottomEdgePixels.push({ x, y: y + 1 });
      }
      if (alpha < 16) {
        const neighbours: readonly (readonly [number, number])[] = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
        for (const [nx, ny] of neighbours) {
          if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
            if (alphaAt(nx, ny) >= 16 && mask[ny * w + nx] === 1) {
              outlineCandidatePixels.push({ x, y });
              break;
            }
          }
        }
      }
    }
  }
  const centerX = targetedPixels.length > 0 ? sumX / targetedPixels.length : w / 2;
  const centerY = targetedPixels.length > 0 ? sumY / targetedPixels.length : h / 2;

  // Particles drawn once from the seed, in the page's draw order, so every frame loops exactly.
  const rng = mulberry32(st.randomSeed);
  const particles: Particle[] = [];
  const pCount = st.particleCount;
  const anchorPool: readonly Point[] = targetedPixels.length > 0 ? targetedPixels : [{ x: Math.round(w / 2), y: Math.round(h / 2) }];
  const dripPool: readonly Point[] = bottomEdgePixels.length > 0 ? bottomEdgePixels : anchorPool;
  const pick = (pool: readonly Point[]): Point => pool[Math.floor(rng() * pool.length)] as Point;
  for (let i = 0; i < pCount; i++) {
    const anchor = pick(anchorPool);
    const drip = pick(dripPool);
    const angle = rng() * Math.PI * 2;
    const dist = 1.5 + rng() * st.particleSpread;
    const phaseOffset = (i / pCount + rng() * 0.18) % 1;
    const orbitRadiusX = Math.max(3, st.particleSpread * 1.4 + (rng() - 0.5) * 3);
    const orbitRadiusY = Math.max(2, st.particleSpread * 0.75 + (rng() - 0.5) * 2);
    const orbitTilt = -0.55 + (rng() - 0.5) * 0.25;
    particles.push({
      phaseOffset,
      anchorX: anchor.x, anchorY: anchor.y,
      dripX: drip.x, dripY: drip.y,
      offsetX: Math.cos(angle) * dist, offsetY: Math.sin(angle) * dist,
      orbitRadiusX, orbitRadiusY, orbitTilt,
      useSecondaryColor: i % 2 === 1,
      isStarCandidate: i % 3 === 0,
    });
  }

  const glintRgb = hexToRgb(st.glintColor);
  const pulseRgb = hexToRgb(st.pulseColor);
  const pCol1 = hexToRgb(st.particleColor1);
  const pCol2 = hexToRgb(st.particleColor2);

  /** Puts one pixel with alpha blending, honouring the particle layer against the item's own pixels. */
  const blendPixel = (buf: Uint8ClampedArray, px: number, py: number, r: number, g: number, b: number, alpha01: number, layer: string): void => {
    const x = Math.round(px);
    const y = Math.round(py);
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    const idx = (y * w + x) * 4;
    const itemOpaque = (baseData[idx + 3] as number) >= 16;
    if (layer === 'behind' && itemOpaque) return;
    if (layer === 'around' && itemOpaque && alpha01 < 0.85) return;
    const a = clamp(alpha01, 0, 1);
    const dstA = (buf[idx + 3] as number) / 255;
    if (dstA < 0.05) {
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = Math.round(a * 255);
    } else {
      buf[idx] = clamp(Math.round((buf[idx] as number) * (1 - a) + r * a), 0, 255);
      buf[idx + 1] = clamp(Math.round((buf[idx + 1] as number) * (1 - a) + g * a), 0, 255);
      buf[idx + 2] = clamp(Math.round((buf[idx + 2] as number) * (1 - a) + b * a), 0, 255);
      buf[idx + 3] = clamp(Math.round(Math.max(buf[idx + 3] as number, a * 255)), 0, 255);
    }
  };

  const frames: RgbaImage[] = [];
  for (let f = 0; f < N; f++) {
    const progress = f / N;
    const buf = new Uint8ClampedArray(baseData);

    // A. Pulse.
    if (st.enablePulse) {
      const pulseWave = (Math.sin(progress * Math.PI * 2) + 1) / 2;
      const strength = (st.pulseStrength / 100) * pulseWave;
      if (st.pulseMode === 'inner_glow' || st.pulseMode === 'both') {
        for (const { x, y } of targetedPixels) {
          const p = (y * w + x) * 4;
          const tint = [pulseRgb.r, pulseRgb.g, pulseRgb.b];
          for (let c = 0; c < 3; c++) {
            const v = buf[p + c] as number;
            buf[p + c] = clamp(Math.round(v + ((tint[c] as number) - v) * strength * 0.55 + 35 * strength), 0, 255);
          }
        }
      }
      if (st.pulseMode === 'outer_outline' || st.pulseMode === 'both') {
        const haloAlpha = 0.2 + 0.65 * ((st.pulseStrength / 100) * pulseWave);
        for (const { x, y } of outlineCandidatePixels) blendPixel(buf, x, y, pulseRgb.r, pulseRgb.g, pulseRgb.b, haloAlpha, 'behind');
      }
    }

    // B. Glint: a beam crossing the targeted pixels along the chosen axis.
    if (st.enableGlint && targetedPixels.length > 0) {
      let minProj = Infinity, maxProj = -Infinity;
      const projections = new Float32Array(targetedPixels.length);
      targetedPixels.forEach(({ x, y }, i) => {
        let proj: number;
        if (st.glintAngle === 'diag_1') proj = x + y;
        else if (st.glintAngle === 'diag_2') proj = x - y;
        else if (st.glintAngle === 'horizontal') proj = x;
        else proj = y;
        projections[i] = proj;
        if (proj < minProj) minProj = proj;
        if (proj > maxProj) maxProj = proj;
      });
      const beamWidth = Math.max(1.5, st.glintWidth);
      const margin = beamWidth * 1.35;
      const beamPos = (minProj - margin) + progress * ((maxProj - minProj) + margin * 2);
      const maxIntensity = st.glintIntensity / 100;
      const tint = [glintRgb.r, glintRgb.g, glintRgb.b];
      targetedPixels.forEach(({ x, y }, i) => {
        const dist = Math.abs((projections[i] as number) - beamPos);
        if (dist > beamWidth) return;
        let factor = 1 - dist / beamWidth;
        if (st.glintStyle === 'pixel_crisp') factor = factor > 0.62 ? 1.0 : factor > 0.25 ? 0.52 : 0;
        else factor = Math.pow(factor, 1.5);
        const boost = factor * maxIntensity;
        if (boost <= 0.01) return;
        const p = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) {
          buf[p + c] = clamp(Math.round((buf[p + c] as number) * (1 - boost * 0.65) + (tint[c] as number) * boost), 0, 255);
        }
      });
    }

    // C. Particles.
    if (st.enableParticles) {
      for (const ent of particles) {
        const localT = (progress + ent.phaseOffset) % 1.0;
        const col = ent.useSecondaryColor ? pCol2 : pCol1;
        let px = 0, py = 0, alpha = 1.0;
        let layer: string = st.particleLayer;
        if (st.particleMode === 'sparkles') {
          px = ent.anchorX + ent.offsetX + Math.sin(localT * Math.PI * 2) * 1.2;
          py = ent.anchorY + ent.offsetY - Math.cos(localT * Math.PI * 2) * 1.2;
          alpha = Math.sin(localT * Math.PI);
        } else if (st.particleMode === 'embers') {
          const riseDist = st.particleSpread + 4;
          px = ent.anchorX + ent.offsetX * 0.6 + Math.sin(localT * Math.PI * 2) * 1.1;
          py = ent.anchorY + ent.offsetY * 0.3 - localT * riseDist;
          alpha = Math.sin(localT * Math.PI);
        } else if (st.particleMode === 'drips') {
          const fallDist = st.particleSpread + 5;
          px = ent.dripX;
          const fallCurve = localT < 0.25 ? 0 : Math.pow((localT - 0.25) / 0.75, 1.4);
          py = ent.dripY + fallCurve * fallDist;
          alpha = localT < 0.8 ? 1.0 : 1.0 - (localT - 0.8) / 0.2;
        } else if (st.particleMode === 'orbit') {
          const theta = localT * Math.PI * 2;
          const ox = Math.cos(theta) * ent.orbitRadiusX;
          const oy = Math.sin(theta) * ent.orbitRadiusY;
          px = centerX + ox * Math.cos(ent.orbitTilt) - oy * Math.sin(ent.orbitTilt);
          py = centerY + ox * Math.sin(ent.orbitTilt) + oy * Math.cos(ent.orbitTilt);
          const depth = Math.sin(theta);
          if (st.particleLayer === 'around') layer = depth >= 0 ? 'front' : 'behind';
          alpha = 0.55 + 0.45 * ((depth + 1) / 2);
        }
        if (alpha <= 0.12) continue;
        const drawCross = (st.particleShape === 'star3' && alpha > 0.58) || (st.particleShape === 'mixed' && ent.isStarCandidate && alpha > 0.72);
        if (drawCross) {
          blendPixel(buf, px, py, 255, 255, 255, alpha, layer);
          const armAlpha = alpha * 0.68;
          blendPixel(buf, px - 1, py, col.r, col.g, col.b, armAlpha, layer);
          blendPixel(buf, px + 1, py, col.r, col.g, col.b, armAlpha, layer);
          blendPixel(buf, px, py - 1, col.r, col.g, col.b, armAlpha, layer);
          blendPixel(buf, px, py + 1, col.r, col.g, col.b, armAlpha, layer);
        } else if (st.particleShape === 'streak' || st.particleMode === 'drips') {
          blendPixel(buf, px, py, col.r, col.g, col.b, alpha, layer);
          if (alpha > 0.45) {
            blendPixel(buf, px, py - 1, Math.min(255, col.r + 45), Math.min(255, col.g + 45), Math.min(255, col.b + 45), alpha * 0.6, layer);
          }
        } else {
          blendPixel(buf, px, py, col.r, col.g, col.b, alpha, layer);
        }
      }
    }
    frames.push({ width: w, height: h, data: buf });
  }
  return { frames, strip: stackFrames(frames) };
}

/** CSS zoom of the strip preview. */
export function stripDisplayScale(width: number): number {
  return width <= 32 ? 3 : width <= 64 ? 2 : 1;
}

/** CSS zoom of the live preview in its 280 px frame: whole when enlarging, fractional when shrinking. */
export function liveFitScale(width: number, height: number): number {
  const fit = Math.min(280 / width, 280 / height);
  return fit >= 1 ? Math.floor(fit) : fit;
}

/** Badges under the strip. */
export function stripBadges(width: number, height: number, frames: number): { readonly single: string; readonly strip: string; readonly summary: string } {
  const sw = String(width), sh = String(height);
  return { single: `${sw}×${sh} px`, strip: `${sw}×${String(height * frames)} px`, summary: `${String(frames)} frames de ${sw}×${sh}` };
}

export interface LoopState {
  readonly frame: number;
  readonly lastTick: number;
}

/**
 * Real-time playback paced on ticks: the frame advances once `frameTimeTicks * 50` ms have passed;
 * the clock moves by exactly one interval (no drift) unless two or more intervals were missed.
 */
export function advanceLoop(loop: LoopState, timestamp: number, frameTimeTicks: number, frameCount: number): LoopState {
  if (frameCount <= 0) return loop;
  const interval = frameTimeTicks * 50;
  if (timestamp - loop.lastTick < interval) return loop;
  return {
    frame: (loop.frame + 1) % frameCount,
    lastTick: timestamp - loop.lastTick >= interval * 2 ? timestamp : loop.lastTick + interval,
  };
}
