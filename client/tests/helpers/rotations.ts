import type { ShapeName } from '../../../shared/src/game/shapes';

/**
 * How each shape should look at 0, 90, 180 and 270 degrees clockwise, written by
 * hand so that the tests don't repeat the game's own rotation maths.
 */
export const ROTATION_PICTURES: Record<ShapeName, [string[], string[], string[], string[]]> = {
  I: [
    ['....', 'IIII', '....', '....'],
    ['..I.', '..I.', '..I.', '..I.'],
    ['....', '....', 'IIII', '....'],
    ['.I..', '.I..', '.I..', '.I..'],
  ],
  O: [
    ['OO', 'OO'],
    ['OO', 'OO'],
    ['OO', 'OO'],
    ['OO', 'OO'],
  ],
  T: [
    ['.T.', 'TTT', '...'],
    ['.T.', '.TT', '.T.'],
    ['...', 'TTT', '.T.'],
    ['.T.', 'TT.', '.T.'],
  ],
  S: [
    ['.SS', 'SS.', '...'],
    ['.S.', '.SS', '..S'],
    ['...', '.SS', 'SS.'],
    ['S..', 'SS.', '.S.'],
  ],
  Z: [
    ['ZZ.', '.ZZ', '...'],
    ['..Z', '.ZZ', '.Z.'],
    ['...', 'ZZ.', '.ZZ'],
    ['.Z.', 'ZZ.', 'Z..'],
  ],
  J: [
    ['J..', 'JJJ', '...'],
    ['.JJ', '.J.', '.J.'],
    ['...', 'JJJ', '..J'],
    ['.J.', '.J.', 'JJ.'],
  ],
  L: [
    ['..L', 'LLL', '...'],
    ['.L.', '.L.', '.LL'],
    ['...', 'LLL', 'L..'],
    ['LL.', '.L.', '.L.'],
  ],
};
