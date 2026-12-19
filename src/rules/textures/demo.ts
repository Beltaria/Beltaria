// The forge's two built-in 32x32 demo items (a pickaxe and a sword), drawn pixel by pixel from the
// same geometry as the page. Pure: each call returns a new opaque-or-transparent RGBA image.
import { clamp, hexToRgb } from '../../core/colour';
import type { RgbaImage } from './strip';

export type DemoItem = 'pickaxe' | 'sword';

const SIZE = 32;

type Grid = (string | null)[][];

function newGrid(): { grid: Grid; setPx: (x: number, y: number, col: string) => void } {
  const grid: Grid = Array.from({ length: SIZE }, () => Array<string | null>(SIZE).fill(null));
  const setPx = (x: number, y: number, col: string): void => {
    const row = grid[y];
    if (x >= 0 && x < SIZE && row) row[x] = col;
  };
  return { grid, setPx };
}

function toImage(grid: Grid): RgbaImage {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  grid.forEach((row, y) => {
    row.forEach((col, x) => {
      if (!col) return;
      const { r, g, b } = hexToRgb(col);
      data.set([r, g, b, 255], (y * SIZE + x) * 4);
    });
  });
  return { width: SIZE, height: SIZE, data };
}

function pickaxe(): RgbaImage {
  const K = '#110C18';
  const R2 = '#881337', R3 = '#BE123C', R4 = '#F43F5E';
  const Au2 = '#B45309', Au3 = '#F59E0B', Au4 = '#FDE68A';
  const P2 = '#581C87', P3 = '#7E22CE', P4 = '#A855F7', P5 = '#D946EF', P6 = '#F0ABFC', P7 = '#FDF4FF';
  const { grid, setPx } = newGrid();

  // Diagonal handle with gold rings.
  for (let i = 3; i <= 23; i++) {
    const x = i, y = 31 - i;
    const ring = i === 4 || i === 10 || i === 16 || i === 20;
    setPx(x - 1, y - 1, K);
    setPx(x, y - 1, ring ? Au4 : R4);
    setPx(x, y, ring ? Au3 : R3);
    setPx(x + 1, y, ring ? Au2 : R2);
    setPx(x + 1, y + 1, K);
  }
  // Jewelled pommel.
  setPx(1, 29, K); setPx(2, 28, K); setPx(2, 29, Au3); setPx(3, 29, P5);
  setPx(1, 30, K); setPx(2, 30, P6); setPx(3, 30, Au2); setPx(4, 30, K);
  setPx(2, 31, K); setPx(3, 31, K);

  // Curved head around (21, 10): u along the head, v along the handle.
  for (let y = 2; y <= 23; y++) {
    for (let x = 8; x <= 29; x++) {
      const u = (x - 21) + (y - 10);
      const v = (x - 21) - (y - 10);
      const arcCenterV = 1.5 - 0.065 * (u * u);
      const halfThickness = Math.max(0.9, 3.1 - Math.abs(u) * 0.17);
      if (Math.abs(u) <= 13 && Math.abs(v - arcCenterV) <= halfThickness) {
        const distEdge = halfThickness - Math.abs(v - arcCenterV);
        if (distEdge < 0.65 || Math.abs(u) >= 12.2) setPx(x, y, K);
        else if (Math.abs(u) <= 2.4 && Math.abs(v - arcCenterV) < 1.8) setPx(x, y, (x + y) % 2 === 0 ? Au4 : Au3);
        else {
          const shade = (v - arcCenterV) / halfThickness;
          if (shade > 0.55) setPx(x, y, P7);
          else if (shade > 0.25) setPx(x, y, P6);
          else if (shade > -0.05) setPx(x, y, P5);
          else if (shade > -0.35) setPx(x, y, P4);
          else if (shade > -0.65) setPx(x, y, P3);
          else setPx(x, y, P2);
        }
      }
    }
  }

  // Top tip.
  setPx(23, 6, K); setPx(24, 6, Au3); setPx(25, 6, Au4); setPx(26, 6, K);
  setPx(24, 5, K); setPx(25, 5, Au4); setPx(26, 5, P5); setPx(27, 5, K);
  setPx(25, 4, K); setPx(26, 4, K);
  // Ruby on the guard.
  setPx(20, 10, R4); setPx(21, 10, R3); setPx(21, 11, R2); setPx(20, 11, Au4);
  return toImage(grid);
}

function sword(): RgbaImage {
  const K = '#110C18';
  const P = ['#3B0764', '#581C87', '#7E22CE', '#9333EA', '#C026D3', '#E879F9', '#F5D0FE', '#FFFFFF'] as const;
  const Au = ['#78350F', '#B45309', '#D97706', '#F59E0B', '#FDE68A'] as const;
  const R = ['#4C0519', '#881337', '#E11D48', '#FDA4AF'] as const;
  const { grid, setPx } = newGrid();

  // Grip.
  for (let i = 2; i <= 9; i++) {
    const x = i, y = 31 - i;
    const gold = i % 3 === 0;
    setPx(x - 1, y - 1, K);
    setPx(x, y - 1, gold ? Au[4] : R[3]);
    setPx(x, y, gold ? Au[3] : R[2]);
    setPx(x + 1, y, gold ? Au[1] : R[1]);
    setPx(x + 1, y + 1, K);
  }
  // Winged gold guard.
  for (let d = -5; d <= 5; d++) {
    const gx = 10 - d, gy = 21 - d;
    setPx(gx, gy, Au[3]);
    setPx(gx - 1, gy, Au[4]);
    setPx(gx + 1, gy, K);
    setPx(gx, gy - 1, K);
  }
  // Crystal blade.
  for (let i = 11; i <= 29; i++) {
    const cx = i, cy = 31 - i;
    for (let w = -3; w <= 3; w++) {
      const px = cx + Math.floor(w / 2);
      const py = cy - Math.ceil(w / 2);
      if (w === -3 || w === 3 || i === 29) setPx(px, py, K);
      else setPx(px, py, P[clamp(Math.floor(((i - 11) / 18) * 6) + (w < 0 ? 1 : 0), 0, 7)] as string);
    }
  }
  return toImage(grid);
}

export function demoItem(kind: DemoItem): RgbaImage {
  return kind === 'sword' ? sword() : pickaxe();
}

/** File name stem of each demo item. */
export function demoItemName(kind: DemoItem): string {
  return kind === 'sword' ? 'epee_sanguinaire' : 'pioche_sanguinaire';
}
