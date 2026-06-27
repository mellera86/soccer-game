import type { LoopCallbacks } from "../engine/loop";
import { Input } from "../engine/input";
import {
  type Vec2,
  vec,
  add,
  sub,
  scale,
  normalize,
  length,
  lengthSq,
  limit,
  dot,
} from "../engine/vec2";
import { BALL, COLORS, FIELD, PLAYER } from "./constants";

/**
 * A circular moving body. `prev` holds last step's position so the renderer can
 * interpolate between `prev` and `pos` for smooth motion (see loop.ts `alpha`).
 */
interface Body {
  pos: Vec2;
  prev: Vec2;
  vel: Vec2;
  radius: number;
}

const makeBody = (x: number, y: number, radius: number): Body => ({
  pos: vec(x, y),
  prev: vec(x, y),
  vel: vec(0, 0),
  radius,
});

// Inner play boundaries (the white rectangle the ball bounces inside of).
const LEFT = FIELD.margin;
const RIGHT = FIELD.width - FIELD.margin;
const TOP = FIELD.margin;
const BOTTOM = FIELD.height - FIELD.margin;
const CENTER_Y = FIELD.height / 2;

export class Game implements LoopCallbacks {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly input: Input;
  private readonly player: Body;
  private readonly ball: Body;
  private score = { left: 0, right: 0 };

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = FIELD.width;
    canvas.height = FIELD.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    this.ctx = ctx;

    this.input = new Input();
    this.player = makeBody(FIELD.width * 0.3, CENTER_Y, PLAYER.radius);
    this.ball = makeBody(FIELD.width * 0.5, CENTER_Y, BALL.radius);
  }

  // ---- SIMULATION ---------------------------------------------------------
  // Runs at a fixed rate. `step` is constant (e.g. 1/60). Never read wall-clock
  // time or input timing in here — that keeps the simulation deterministic.
  update(step: number): void {
    this.player.prev = { ...this.player.pos };
    this.ball.prev = { ...this.ball.pos };

    this.updatePlayer(step);
    this.updateBall(step);
    this.resolvePlayerBall();
    this.checkGoal();
  }

  private updatePlayer(step: number): void {
    const p = this.player;

    // Build a movement direction from the held keys, normalized so diagonal
    // movement isn't faster than cardinal movement.
    const dir = normalize(
      vec(
        this.input.axis("KeyA", "KeyD") + this.input.axis("ArrowLeft", "ArrowRight"),
        this.input.axis("KeyW", "KeyS") + this.input.axis("ArrowUp", "ArrowDown"),
      ),
    );

    p.vel = add(p.vel, scale(dir, PLAYER.accel * step));
    // Exponential damping is framerate-independent: retained = damping^step.
    p.vel = scale(p.vel, Math.pow(PLAYER.damping, step));
    p.vel = limit(p.vel, PLAYER.maxSpeed);
    p.pos = add(p.pos, scale(p.vel, step));

    // The player is constrained to the pitch (no goals to fall into).
    if (p.pos.x < LEFT + p.radius) { p.pos.x = LEFT + p.radius; p.vel.x = 0; }
    if (p.pos.x > RIGHT - p.radius) { p.pos.x = RIGHT - p.radius; p.vel.x = 0; }
    if (p.pos.y < TOP + p.radius) { p.pos.y = TOP + p.radius; p.vel.y = 0; }
    if (p.pos.y > BOTTOM - p.radius) { p.pos.y = BOTTOM - p.radius; p.vel.y = 0; }
  }

  private updateBall(step: number): void {
    const b = this.ball;

    b.vel = scale(b.vel, Math.pow(BALL.damping, step));
    if (lengthSq(b.vel) < BALL.sleepSpeed * BALL.sleepSpeed) b.vel = vec(0, 0);
    b.pos = add(b.pos, scale(b.vel, step));

    // Top / bottom walls always bounce.
    if (b.pos.y < TOP + b.radius) { b.pos.y = TOP + b.radius; b.vel.y = -b.vel.y * BALL.restitution; }
    if (b.pos.y > BOTTOM - b.radius) { b.pos.y = BOTTOM - b.radius; b.vel.y = -b.vel.y * BALL.restitution; }

    // Left / right walls bounce *except* across the goal mouth.
    const inGoalMouth = Math.abs(b.pos.y - CENTER_Y) < FIELD.goalHalfHeight;
    if (!inGoalMouth) {
      if (b.pos.x < LEFT + b.radius) { b.pos.x = LEFT + b.radius; b.vel.x = -b.vel.x * BALL.restitution; }
      if (b.pos.x > RIGHT - b.radius) { b.pos.x = RIGHT - b.radius; b.vel.x = -b.vel.x * BALL.restitution; }
    }
  }

  /**
   * Circle-vs-circle collision between player and ball. We (1) push the bodies
   * apart so they don't overlap, then (2) transfer the player's velocity along
   * the contact normal into the ball — that's the "kick".
   */
  private resolvePlayerBall(): void {
    const p = this.player;
    const b = this.ball;
    const delta = sub(b.pos, p.pos);
    const distSq = lengthSq(delta);
    const minDist = p.radius + b.radius;
    if (distSq >= minDist * minDist || distSq === 0) return;

    const dist = Math.sqrt(distSq);
    const normal = scale(delta, 1 / dist); // unit vector from player -> ball

    // 1) De-penetrate: move the ball out to just touching.
    b.pos = add(p.pos, scale(normal, minDist));

    // 2) Kick: inject the component of the player's velocity heading into the
    //    ball, scaled up so contact feels punchy.
    const approach = dot(p.vel, normal);
    if (approach > 0) {
      b.vel = add(b.vel, scale(normal, approach * BALL.kickTransfer));
    } else {
      // Even a stationary nudge should move the ball a little.
      b.vel = add(b.vel, scale(normal, length(p.vel) * 0.5));
    }
  }

  private checkGoal(): void {
    const b = this.ball;
    if (b.pos.x < LEFT - b.radius) { this.score.right += 1; this.kickOff(); }
    else if (b.pos.x > RIGHT + b.radius) { this.score.left += 1; this.kickOff(); }
  }

  private kickOff(): void {
    this.ball.pos = vec(FIELD.width * 0.5, CENTER_Y);
    this.ball.prev = { ...this.ball.pos };
    this.ball.vel = vec(0, 0);
    this.player.pos = vec(FIELD.width * 0.3, CENTER_Y);
    this.player.prev = { ...this.player.pos };
    this.player.vel = vec(0, 0);
  }

  // ---- RENDERING ----------------------------------------------------------
  // Runs once per animation frame. `alpha` interpolates between prev and pos so
  // motion looks smooth even though physics ticks at a fixed rate.
  render(alpha: number): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, FIELD.width, FIELD.height);
    this.drawPitch();

    const pPos = lerp(this.player.prev, this.player.pos, alpha);
    const bPos = lerp(this.ball.prev, this.ball.pos, alpha);
    this.drawCircle(bPos, this.ball.radius, COLORS.ball, COLORS.ballOutline);
    this.drawCircle(pPos, this.player.radius, COLORS.player, COLORS.playerOutline);

    this.drawScore();
  }

  private drawPitch(): void {
    const ctx = this.ctx;
    ctx.strokeStyle = COLORS.lines;
    ctx.lineWidth = 3;

    // Outer boundary.
    ctx.strokeRect(LEFT, TOP, RIGHT - LEFT, BOTTOM - TOP);

    // Halfway line.
    ctx.beginPath();
    ctx.moveTo(FIELD.width / 2, TOP);
    ctx.lineTo(FIELD.width / 2, BOTTOM);
    ctx.stroke();

    // Center circle.
    ctx.beginPath();
    ctx.arc(FIELD.width / 2, CENTER_Y, 60, 0, Math.PI * 2);
    ctx.stroke();

    // Goal mouths drawn as translucent bands on each side.
    ctx.fillStyle = COLORS.goal;
    ctx.fillRect(LEFT - 8, CENTER_Y - FIELD.goalHalfHeight, 8, FIELD.goalHalfHeight * 2);
    ctx.fillRect(RIGHT, CENTER_Y - FIELD.goalHalfHeight, 8, FIELD.goalHalfHeight * 2);
  }

  private drawCircle(p: Vec2, radius: number, fill: string, stroke: string): void {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }

  private drawScore(): void {
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = "bold 28px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(`${this.score.left}  :  ${this.score.right}`, FIELD.width / 2, 8);
  }
}

/** Linear interpolation between two positions. */
const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
