/**
 * Central place for tunable game values.
 *
 * Keeping "magic numbers" out of the logic and naming them here makes the game
 * feel like something you *tune* rather than something you rewrite. Units are
 * pixels and seconds, so speeds are px/s and accelerations px/s^2.
 */
export const FIELD = {
  width: 900,
  height: 600,
  margin: 40, // green border between the white lines and the canvas edge
  /** Half-height of each goal mouth, centered vertically on the left/right walls. */
  goalHalfHeight: 80,
} as const;

export const PLAYER = {
  radius: 16,
  /** Acceleration applied while a movement key is held (px/s^2). */
  accel: 2600,
  /** Hard cap on player speed (px/s). */
  maxSpeed: 320,
  /** Per-second velocity retained when no input (0..1). Lower = more friction. */
  damping: 0.0008,
} as const;

export const BALL = {
  radius: 11,
  /** Per-second velocity retained (rolling resistance). */
  damping: 0.1,
  /** Bounciness against walls (0 = dead stop, 1 = perfect bounce). */
  restitution: 0.75,
  /** Speed kicked into the ball is the player's speed times this factor. */
  kickTransfer: 1.4,
  /** Below this speed the ball is snapped to rest, avoiding endless drift. */
  sleepSpeed: 4,
} as const;

export const COLORS = {
  lines: "rgba(255, 255, 255, 0.7)",
  player: "#e63946",
  playerOutline: "#9d1f2b",
  ball: "#f1faee",
  ballOutline: "#1d3557",
  goal: "rgba(255, 255, 255, 0.15)",
} as const;
