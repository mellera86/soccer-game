/**
 * 2D vector math.
 *
 * Design note: these are *pure* functions operating on a plain {x, y} shape
 * rather than a class. In hot game loops you allocate vectors constantly;
 * keeping them as plain objects (and reusing them where possible) avoids
 * surprising the garbage collector. Pure functions are also trivial to test.
 */
export interface Vec2 {
  x: number;
  y: number;
}

export const vec = (x = 0, y = 0): Vec2 => ({ x, y });

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });

export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });

export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });

export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;

export const lengthSq = (a: Vec2): number => a.x * a.x + a.y * a.y;

export const length = (a: Vec2): number => Math.hypot(a.x, a.y);

/** Returns a unit-length copy. Returns {0,0} for a zero vector (no NaNs). */
export const normalize = (a: Vec2): Vec2 => {
  const len = length(a);
  return len > 1e-9 ? { x: a.x / len, y: a.y / len } : { x: 0, y: 0 };
};

/** Clamp a vector's magnitude to `max` without changing its direction. */
export const limit = (a: Vec2, max: number): Vec2 => {
  const lenSq = lengthSq(a);
  if (lenSq <= max * max) return { x: a.x, y: a.y };
  const len = Math.sqrt(lenSq);
  return { x: (a.x / len) * max, y: (a.y / len) * max };
};
