/** Drawing coordinates: x to the right, y up. */
export type XY = [number, number];

/**
 * One-line letters on a 4 by 4 grid, as "xy" pairs. Every letter starts and ends at the same foot,
 * so it can stand on a line. Parts that would need a lifted pen are walked there and back.
 */
export const LETTERS: Record<string, string> = {
  A: '00 04 44 40 42 02 00', B: '00 04 34 43 32 02 32 41 30 00', C: '00 04 44 04 00 40 00', D: '00 04 24 43 41 20 00',
  E: '00 04 44 04 02 32 02 00 40 00', F: '00 04 44 04 02 32 02 00', G: '00 04 44 04 00 40 42 22 42 40 00',
  H: '00 04 02 42 44 40 42 02 00', I: '00 04 00', J: '20 00 01 00 40 44 40 20', K: '00 04 02 44 02 40 02 00',
  L: '00 04 00 40 00', M: '00 04 22 44 40 44 22 04 00', N: '00 04 40 44 40 04 00', O: '00 04 44 40 00',
  P: '00 04 44 42 02 00', Q: '00 04 44 40 22 40 00', R: '00 04 44 42 02 40 02 00', S: '00 40 42 02 04 44 04 02 42 40 00',
  T: '20 24 04 44 24 20', U: '00 04 00 40 44 40 00', V: '20 04 20 44 20', W: '00 04 00 22 40 44 40 22 00',
  X: '00 44 22 04 40 22 00', Y: '20 22 04 22 44 22 20', Z: '00 44 04 44 00 40 00',
  0: '00 04 44 40 00', 1: '20 24 13 24 20', 2: '00 40 00 02 42 44 04 44 42 02 00', 3: '00 40 44 04 44 42 02 42 40 00',
  4: '40 44 40 42 02 04 02 42 40', 5: '00 40 42 02 04 44 04 02 42 40 00', 6: '00 04 44 04 02 42 40 00', 7: '20 44 04 44 20',
  8: '00 04 44 42 02 42 40 00', 9: '40 44 04 02 42 40',
};

export const MAX_TEXT = 8;

/** Keeps what we can draw: letters without accents, digits and single spaces. */
export const cleanText = (text: string) => text.normalize('NFD').toUpperCase().replace(/[^A-Z0-9 ]/g, '').replace(/ +/g, ' ').trim().slice(0, MAX_TEXT).trim();

/** The text standing on a line, which also is the way back. Letters are 1 high. */
export function textOutline(text: string): XY[] {
  const LINE = -0.4;
  const out: XY[] = [];
  let x = 0;
  for (const char of cleanText(text)) {
    if (char === ' ') { x += 0.4; continue; }
    const points = LETTERS[char].split(' ').map(([a, b]): XY => [x + (Number(a) / 4) * 0.65, Number(b) / 4]);
    const foot: XY = [points[0][0], LINE];
    out.push(foot, ...points, foot);
    x += (char === 'I' ? 0 : 0.65) + 0.4;
  }
  if (out.length) out.push(out[0]);
  return out;
}
