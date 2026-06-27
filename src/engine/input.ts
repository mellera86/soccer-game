/**
 * Keyboard input.
 *
 * The golden rule of game input: never act directly inside the event handler.
 * Events fire at the OS's whim (and can repeat). Instead we record the *current
 * state* of each key here, and the game loop samples that state once per update.
 * This decouples "what the player is doing right now" from "when the browser
 * happened to tell us", which is exactly what a deterministic update step wants.
 */
export class Input {
  private readonly pressed = new Set<string>();

  constructor(target: Window | HTMLElement = window) {
    target.addEventListener("keydown", this.onKeyDown as EventListener);
    target.addEventListener("keyup", this.onKeyUp as EventListener);
    this.target = target;
  }

  private readonly target: Window | HTMLElement;

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    // Prevent arrow keys / space from scrolling the page.
    if (HANDLED_KEYS.has(e.code)) e.preventDefault();
    this.pressed.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.pressed.delete(e.code);
  };

  /** Is this physical key currently held? Uses KeyboardEvent.code (layout-independent). */
  isDown(code: string): boolean {
    return this.pressed.has(code);
  }

  /** Convenience: returns -1, 0, or 1 for an axis defined by two keys. */
  axis(negativeCode: string, positiveCode: string): number {
    return (this.isDown(positiveCode) ? 1 : 0) - (this.isDown(negativeCode) ? 1 : 0);
  }

  /** Remove listeners. Call this if you ever tear the game down (e.g. in tests/HMR). */
  dispose(): void {
    this.target.removeEventListener("keydown", this.onKeyDown as EventListener);
    this.target.removeEventListener("keyup", this.onKeyUp as EventListener);
    this.pressed.clear();
  }
}

const HANDLED_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Space",
]);
