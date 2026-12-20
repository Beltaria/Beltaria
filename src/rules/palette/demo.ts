// The palette page's two 32x32 demo sprites: a green scythe (image 1) and a purple, gold and red
// sword (image 2), drawn pixel by pixel from the same geometry as the page.
import { clamp, hexToRgb } from '../../core/colour';
import type { RgbaImage } from '../textures/strip';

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

type Px = readonly [number, number, string];

/** Image 1 of the demo: the green scythe (12 colours). */
export function demoScythe(): RgbaImage {
  const K = '#12131A';
  const G1 = '#15803D', G2 = '#16A34A', G3 = '#22C55E', G4 = '#4ADE80', G5 = '#84CC16', G6 = '#A3E635', G7 = '#ECFCCB';
  const S2 = '#3F3F5A', S3 = '#646482', S4 = '#8E8EA8', S5 = '#B8B8D1';
  const { grid, setPx } = newGrid();

  for (let i = 3; i <= 22; i++) {
    const x = i, y = 31 - i;
    setPx(x - 1, y - 1, K);
    setPx(x, y - 1, S4);
    setPx(x, y, S3);
    setPx(x + 1, y, S2);
    setPx(x + 1, y + 1, K);
    if (i % 4 === 0) setPx(x, y, S5);
  }
  setPx(1, 29, K); setPx(2, 28, K); setPx(3, 28, G3); setPx(2, 29, G6); setPx(3, 29, G4);
  setPx(1, 30, K); setPx(2, 30, G2); setPx(3, 30, S2); setPx(4, 30, K);
  setPx(2, 31, K); setPx(3, 31, K);

  const grip: Px[] = [
    [11, 13, K], [12, 13, K], [10, 14, K], [11, 14, G5], [12, 14, G3], [13, 14, K],
    [12, 15, K], [13, 15, S4], [14, 15, S2], [15, 15, K],
    [16, 17, K], [17, 17, S4], [18, 17, S3], [19, 17, K],
    [16, 18, K], [17, 18, S2], [18, 18, K],
  ];
  for (const [x, y, col] of grip) setPx(x, y, col);

  for (let y = 5; y <= 11; y++) {
    for (let x = 18; x <= 25; x++) {
      const dist = Math.hypot(x - 21.5, y - 8);
      if (dist <= 4.2) {
        if (dist > 3.3) setPx(x, y, K);
        else if (x >= 21 && x <= 24 && y >= 6 && y <= 9) setPx(x, y, (x + y) % 2 === 0 ? G6 : G3);
        else setPx(x, y, y < 8 ? S4 : S2);
      }
    }
  }

  const backSpikes: Px[] = [
    [25, 7, K], [26, 7, G6], [27, 7, G3], [28, 7, K],
    [25, 8, K], [26, 8, G5], [27, 8, G2], [28, 8, K],
    [26, 9, K], [27, 9, K],
    [24, 10, K], [25, 10, G5], [26, 10, G2], [27, 10, K],
    [24, 11, K], [25, 11, G3], [26, 11, G1], [27, 11, K],
    [25, 12, K], [26, 12, K],
  ];
  for (const [x, y, col] of backSpikes) setPx(x, y, col);

  for (let y = 2; y <= 12; y++) {
    for (let x = 2; x <= 22; x++) {
      const dx = (x - 14) / 11;
      const topCurve = 2.3 + 5.8 * (dx * dx);
      const botCurve = 6.2 + 6.5 * Math.pow(dx + 0.08, 2);
      if (y >= topCurve - 0.9 && y <= botCurve + 0.8 && x <= 21) {
        if (y < topCurve + 0.25 || y > botCurve - 0.2 || x === 2) {
          setPx(x, y, K);
        } else {
          const ratio = (y - topCurve) / Math.max(1, botCurve - topCurve);
          if (ratio < 0.22) setPx(x, y, G1);
          else if (ratio < 0.38) setPx(x, y, G2);
          else if (ratio < 0.55) setPx(x, y, G5);
          else if (ratio < 0.75) setPx(x, y, G7);
          else if (ratio < 0.88) setPx(x, y, G6);
          else setPx(x, y, G4);
        }
      }
    }
  }

  setPx(3, 8, K); setPx(3, 9, G6); setPx(4, 9, G7); setPx(4, 10, K);
  setPx(2, 9, K); setPx(2, 10, G4); setPx(3, 10, G2); setPx(2, 11, K); setPx(3, 11, K);

  const drips: Px[] = [
    [8, 7, G5], [8, 8, G6], [8, 9, G3], [8, 10, G2],
    [13, 8, G6], [13, 9, G4], [13, 10, G2],
    [3, 15, G5], [3, 16, G6], [3, 17, G3], [3, 18, G1],
  ];
  for (const [x, y, col] of drips) setPx(x, y, col);
  return toImage(grid);
}

/** Image 2 of the demo: the sword (17 colours: purple blade, gold scroll, red grip). */
export function demoSanguineSword(): RgbaImage {
  const K = '#110C18';
  const P = ['#2E0F46', '#4A156B', '#6B1D99', '#8E24C2', '#B52BE0', '#D946EF', '#F075FF', '#FBCFE8'] as const;
  const Au = ['#6E420C', '#9E6314', '#CC8B1E', '#F5B82E', '#FDE68A'] as const;
  const R = ['#4C0519', '#881337', '#BE123C', '#FB7185'] as const;
  const Ob = ['#181326', '#27203D', '#3D335E'] as const;
  const { grid, setPx } = newGrid();

  for (let i = 2; i <= 10; i++) {
    const x = i, y = 31 - i;
    setPx(x - 1, y - 1, K);
    const isGoldBand = i === 2 || i === 6 || i === 10;
    setPx(x, y - 1, isGoldBand ? Au[4] : R[3]);
    setPx(x, y, isGoldBand ? Au[3] : R[2]);
    setPx(x + 1, y, isGoldBand ? Au[1] : R[1]);
    setPx(x + 1, y + 1, K);
  }
  setPx(1, 29, K); setPx(2, 29, Au[3]); setPx(3, 29, R[2]);
  setPx(1, 30, P[5]); setPx(2, 30, P[6]); setPx(3, 30, Au[2]);
  setPx(1, 31, K); setPx(2, 31, K);

  for (let d = -6; d <= 6; d++) {
    const gx = 11 - d;
    const gy = 20 - d;
    setPx(gx, gy, Ob[2]);
    setPx(gx - 1, gy, Ob[1]);
    setPx(gx + 1, gy, K);
    setPx(gx, gy - 1, Ob[0]);
  }
  setPx(11, 20, R[3]); setPx(12, 20, R[2]); setPx(11, 19, R[2]); setPx(12, 19, Au[4]);

  for (let i = 12; i <= 29; i++) {
    const cx = i, cy = 31 - i;
    for (let w = -3; w <= 3; w++) {
      const px = cx + Math.floor(w / 2);
      const py = cy - Math.ceil(w / 2);
      if (w === -3 || w === 3 || i === 29) {
        setPx(px, py, K);
      } else {
        const isGoldScroll = i >= 15 && i <= 23 && (w === 1 || (w === 0 && i % 2 === 0));
        if (isGoldScroll) setPx(px, py, Au[clamp(Math.floor((i - 14) / 2), 0, 4)] ?? K);
        else setPx(px, py, P[clamp(Math.floor(((i - 12) / 17) * 6) + (w < 0 ? 1 : 0), 0, 7)] ?? K);
      }
    }
  }
  return toImage(grid);
}
