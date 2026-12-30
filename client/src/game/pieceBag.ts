import { SHAPE_NAMES, type ShapeName } from './shapes';

/** Deals all seven shapes in random order, then reshuffles. */
export class PieceBag {
  private shapes: ShapeName[] = [];

  constructor(private readonly random: () => number = Math.random) {}

  next(): ShapeName {
    if (this.shapes.length === 0) this.shapes = this.shuffled();
    return this.shapes.pop()!;
  }

  private shuffled(): ShapeName[] {
    const shapes = [...SHAPE_NAMES];
    for (let i = shapes.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [shapes[i], shapes[j]] = [shapes[j], shapes[i]];
    }
    return shapes;
  }
}
