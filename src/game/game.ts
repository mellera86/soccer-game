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
import { BALL, COLORS, CPU, FIELD, PLAYER } from "./constants";

/**
 * A circular moving body. `prev` holds last step's position so the renderer can
 * interpolate between `prev` and `pos` for smooth motion (see loop.ts `alpha`).
 */
interface Body {
  pos: Vec2;
  prev: Vec2;
  vel: Vec2;
  radius: number;
  facing: Vec2; // unit vector the body last moved in; the ball is held this way
  home: Vec2; // kickoff position
}

/** Per-team movement tuning. */
interface Stats {
  accel: number;
  maxSpeed: number;
  damping: number;
}

const makeBody = (x: number, y: number, radius: number, facing: Vec2): Body => ({
  pos: vec(x, y),
  prev: vec(x, y),
  vel: vec(0, 0),
  radius,
  facing: { ...facing },
  home: vec(x, y),
});

// Inner play boundaries (the white rectangle the ball bounces inside of).
const LEFT = FIELD.margin;
const RIGHT = FIELD.width - FIELD.margin;
const TOP = FIELD.margin;
const BOTTOM = FIELD.height - FIELD.margin;
const CENTER_Y = FIELD.height / 2;

// Human team attacks the RIGHT goal; CPU team attacks the LEFT goal.
const HUMAN_STATS: Stats = { accel: PLAYER.accel, maxSpeed: PLAYER.maxSpeed, damping: PLAYER.damping };
const CPU_STATS: Stats = { accel: CPU.accel, maxSpeed: CPU.maxSpeed, damping: CPU.damping };

export class Game implements LoopCallbacks {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly input: Input;
  private readonly humans: Body[]; // left team (red)
  private readonly cpus: Body[]; // right team (blue)
  private readonly all: Body[];
  private readonly ball: Body;
  private controlled: Body; // which human the user is driving
  private score = { left: 0, right: 0 };
  private ballStuckTime = 0; // seconds the ball has been pinned slow against a wall
  private possessor: Body | null = null; // whoever currently holds the ball
  private kickCooldown = 0; // brief no-repossess window after a kick (seconds)
  private stealCooldown = 0; // brief no-tackle-back window after a steal (seconds)
  private spaceWasDown = false; // edge-detect the action key
  private qWasDown = false; // edge-detect the switch key
  private tackleCooldown = 0; // seconds until the controlled player can dash-tackle again
  private dashTime = 0; // remaining seconds the dash speed cap is lifted
  private kickoffTimer = 0; // seconds of frozen countdown before play resumes

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = FIELD.width;
    canvas.height = FIELD.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    this.ctx = ctx;

    this.input = new Input();
    const right = vec(1, 0);
    const left = vec(-1, 0);
    this.humans = [
      makeBody(FIELD.width * 0.30, CENTER_Y, PLAYER.radius, right),
      makeBody(FIELD.width * 0.18, CENTER_Y - 120, PLAYER.radius, right),
      makeBody(FIELD.width * 0.18, CENTER_Y + 120, PLAYER.radius, right),
    ];
    this.cpus = [
      makeBody(FIELD.width * 0.70, CENTER_Y, CPU.radius, left),
      makeBody(FIELD.width * 0.82, CENTER_Y - 120, CPU.radius, left),
      makeBody(FIELD.width * 0.82, CENTER_Y + 120, CPU.radius, left),
    ];
    this.all = [...this.humans, ...this.cpus];
    this.ball = makeBody(FIELD.width * 0.5, CENTER_Y, BALL.radius, right);
    this.controlled = this.humans[0]!;
  }

  // ---- SIMULATION ---------------------------------------------------------
  // Runs at a fixed rate. `step` is constant (e.g. 1/60). Never read wall-clock
  // time or input timing in here — that keeps the simulation deterministic.
  update(step: number): void {
    for (const b of this.all) b.prev = { ...b.pos };
    this.ball.prev = { ...this.ball.pos };

    // After a goal everything freezes for a short countdown.
    if (this.kickoffTimer > 0) {
      this.kickoffTimer = Math.max(0, this.kickoffTimer - step);
      return;
    }

    this.updateControlled(step);
    for (const h of this.humans) if (h !== this.controlled) this.updateAI(h, step);
    for (const c of this.cpus) this.updateAI(c, step);
    this.resolveBodies();

    this.kickCooldown = Math.max(0, this.kickCooldown - step);
    this.stealCooldown = Math.max(0, this.stealCooldown - step);
    if (!this.possessor && this.kickCooldown === 0) this.tryGainPossession();
    else this.tryTackle();
    this.autoSwitchToPossessor();

    if (this.possessor) this.holdBall();
    else this.updateBall(step);

    this.handleActions(step);
    this.checkGoal();
    this.unstickBall(step);
  }

  private teamOf(b: Body): Body[] {
    return this.humans.includes(b) ? this.humans : this.cpus;
  }

  private nearestToBall(team: Body[]): Body {
    let best = team[0]!;
    let bestD = lengthSq(sub(this.ball.pos, best.pos));
    for (const b of team) {
      const d = lengthSq(sub(this.ball.pos, b.pos));
      if (d < bestD) { best = b; bestD = d; }
    }
    return best;
  }

  private opponentsOf(b: Body): Body[] {
    return this.humans.includes(b) ? this.cpus : this.humans;
  }

  private attackGoalX(b: Body): number {
    return this.humans.includes(b) ? RIGHT : LEFT;
  }

  private ownGoalX(b: Body): number {
    return this.humans.includes(b) ? LEFT : RIGHT;
  }

  // ---- MOVEMENT -----------------------------------------------------------
  private integrate(b: Body, dir: Vec2, s: Stats, step: number, cap: number): void {
    b.vel = add(b.vel, scale(dir, s.accel * step));
    b.vel = scale(b.vel, Math.pow(s.damping, step));
    b.vel = limit(b.vel, cap);
    b.pos = add(b.pos, scale(b.vel, step));
    if (lengthSq(b.vel) > 100) b.facing = normalize(b.vel); // remember heading
    this.clampToPitch(b);
  }

  private clampToPitch(b: Body): void {
    if (b.pos.x < LEFT + b.radius) { b.pos.x = LEFT + b.radius; b.vel.x = 0; }
    if (b.pos.x > RIGHT - b.radius) { b.pos.x = RIGHT - b.radius; b.vel.x = 0; }
    if (b.pos.y < TOP + b.radius) { b.pos.y = TOP + b.radius; b.vel.y = 0; }
    if (b.pos.y > BOTTOM - b.radius) { b.pos.y = BOTTOM - b.radius; b.vel.y = 0; }
  }

  private updateControlled(step: number): void {
    const p = this.controlled;
    const dir = normalize(
      vec(
        this.input.axis("KeyA", "KeyD") + this.input.axis("ArrowLeft", "ArrowRight"),
        this.input.axis("KeyW", "KeyS") + this.input.axis("ArrowUp", "ArrowDown"),
      ),
    );
    this.dashTime = Math.max(0, this.dashTime - step);
    const cap = this.dashTime > 0 ? PLAYER.maxSpeed * 2 : PLAYER.maxSpeed;
    this.integrate(p, dir, HUMAN_STATS, step, cap);
  }

  private updateAI(b: Body, step: number): void {
    const stats = this.humans.includes(b) ? HUMAN_STATS : CPU_STATS;
    let dir = normalize(sub(this.aiTarget(b), b.pos));
    // Veer around opponents standing in the path.
    for (const op of this.opponentsOf(b)) {
      const to = sub(op.pos, b.pos);
      const d = length(to);
      if (d > 0 && d < 90 && dot(scale(to, 1 / d), dir) > 0.4) {
        const perp = vec(-dir.y, dir.x);
        const side = dot(perp, to) > 0 ? -1 : 1; // swerve to the open side
        dir = normalize(add(dir, scale(perp, side * 1.3)));
      }
    }
    this.integrate(b, dir, stats, step, stats.maxSpeed);
  }

  /**
   * Where an AI body wants to be. The whole team shifts as a unit based on who
   * has the ball:
   *  - attacking (team has ball): the carrier dribbles at goal; everyone else
   *    pushes forward into open lanes ahead of the ball to offer a pass.
   *  - defending (opponent has ball): the nearest player presses the carrier
   *    from the goal side; the rest drop to cover lanes between ball and goal.
   *  - neutral (loose ball): the nearest goes to win it; the rest hold shape.
   * Each player keeps to its own vertical lane (from its kickoff slot) so the
   * three never collapse onto the same spot.
   */
  private aiTarget(b: Body): Vec2 {
    const ball = this.ball.pos;
    if (this.possessor === b) return vec(this.attackGoalX(b), CENTER_Y); // dribble at goal

    const team = this.teamOf(b);
    const nearest = this.nearestToBall(team);
    const attackX = this.attackGoalX(b);
    const ownX = this.ownGoalX(b);
    const offset = b.radius + this.ball.radius;
    const laneY = b.home.y + (ball.y - b.home.y) * 0.3; // hold formation, drift to play
    const teamHasBall = this.possessor !== null && team.includes(this.possessor);
    const oppHasBall = this.possessor !== null && !team.includes(this.possessor);

    if (teamHasBall) {
      // Attack: break forward into space toward the goal, staying in lane.
      const aheadX = ball.x + (attackX - ball.x) * 0.5;
      const x = attackX === RIGHT ? Math.min(aheadX, RIGHT - 60) : Math.max(aheadX, LEFT + 60);
      return vec(x, laneY);
    }

    if (oppHasBall) {
      if (b === nearest) {
        // Press the carrier from the goal side.
        return add(ball, scale(normalize(sub(vec(ownX, CENTER_Y), ball)), offset));
      }
      // Cover: drop between own goal and the ball, holding your lane.
      return vec(ownX + (ball.x - ownX) * 0.45, laneY);
    }

    // Neutral: nearest wins the loose ball facing goal; the rest hold shape.
    if (b === nearest) {
      return add(ball, scale(normalize(sub(ball, vec(attackX, CENTER_Y))), offset));
    }
    return vec(b.home.x + (ball.x - b.home.x) * 0.3, laneY);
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

  // ---- POSSESSION ---------------------------------------------------------
  /** Nearest body within reach of a free ball takes possession. */
  private tryGainPossession(): void {
    this.possessor = this.nearestInReach(null);
  }

  /** The nearest challenger steals by reaching the ball, unless just tackled. */
  private tryTackle(): void {
    if (!this.possessor || this.stealCooldown > 0) return;
    const thief = this.nearestInReach(this.possessor);
    if (thief) { this.possessor = thief; this.stealCooldown = 0.5; }
  }

  /** Closest body (excluding `skip`) within grabbing distance of the ball. */
  private nearestInReach(skip: Body | null): Body | null {
    let best: Body | null = null;
    let bestD = Infinity;
    for (const b of this.all) {
      if (b === skip) continue;
      const reach = b.radius + this.ball.radius + 4;
      const d = lengthSq(sub(this.ball.pos, b.pos));
      if (d < reach * reach && d < bestD) { best = b; bestD = d; }
    }
    return best;
  }

  /** If a human gains the ball, hand them the controls automatically. */
  private autoSwitchToPossessor(): void {
    if (this.possessor && this.humans.includes(this.possessor)) {
      this.controlled = this.possessor;
    }
  }

  /** Glue the ball just in front of its holder, kept inside the pitch. */
  private holdBall(): void {
    const o = this.possessor!;
    const b = this.ball;
    const gap = o.radius + b.radius + 2;
    b.pos = add(o.pos, scale(o.facing, gap));
    b.pos.x = Math.min(Math.max(b.pos.x, LEFT + b.radius), RIGHT - b.radius);
    b.pos.y = Math.min(Math.max(b.pos.y, TOP + b.radius), BOTTOM - b.radius);
    b.vel = { ...o.vel };
  }

  // ---- ACTIONS (kick / pass / shoot / dash / switch) ----------------------
  private handleActions(step: number): void {
    this.tackleCooldown = Math.max(0, this.tackleCooldown - step);

    // Q: cycle control to the next human player.
    const qDown = this.input.isDown("KeyQ");
    if (qDown && !this.qWasDown) {
      const i = this.humans.indexOf(this.controlled);
      this.controlled = this.humans[(i + 1) % this.humans.length]!;
    }
    this.qWasDown = qDown;

    // Space: kick/pass/shoot if holding the ball, else dash-tackle.
    const spaceDown = this.input.isDown("Space");
    if (spaceDown && !this.spaceWasDown) {
      if (this.possessor === this.controlled) this.kickOrPass();
      else if (this.tackleCooldown === 0) {
        this.controlled.vel = scale(this.controlled.facing, PLAYER.maxSpeed * 2);
        this.dashTime = 0.25;
        this.tackleCooldown = 5;
      }
    }
    this.spaceWasDown = spaceDown;

    // Any AI in possession decides whether to shoot.
    if (this.possessor && !this.humans.includes(this.possessor)) {
      this.aiTryShoot(this.possessor);
    }
  }

  /**
   * Controlled player releases the ball. If they're roughly facing a teammate,
   * it's a pass sized to reach them; otherwise a shot toward the attack goal.
   * Both get a little random spread so passes/shots aren't pixel-perfect.
   */
  private kickOrPass(): void {
    const ball = this.ball.pos;
    const facing = this.controlled.facing;
    // Shooting at goal is the baseline: a pass only wins if a teammate is more
    // squarely in front of you than the goal is. So pointing at the net shoots.
    const goalDir = normalize(sub(vec(this.attackGoalX(this.controlled), CENTER_Y), ball));
    let best: Body | null = null;
    let bestDot = Math.max(0.5, dot(goalDir, facing));
    for (const m of this.teamOf(this.controlled)) {
      if (m === this.controlled) continue;
      const to = sub(m.pos, ball);
      if (length(to) < 40) continue;
      const al = dot(normalize(to), facing);
      if (al > bestDot) { bestDot = al; best = m; }
    }
    if (best) {
      const to = sub(best.pos, ball);
      this.releaseBall(to, length(to), 0.12); // pass
    } else {
      const frac = BALL.kickDistMin + Math.random() * (BALL.kickDistMax - BALL.kickDistMin);
      this.releaseBall(facing, FIELD.width * frac, 0.14); // shot
    }
  }

  private aiTryShoot(b: Body): void {
    const ball = this.ball.pos;
    const attackX = this.attackGoalX(b);
    const finalThird = attackX === RIGHT ? ball.x > FIELD.width * 0.6 : ball.x < FIELD.width * 0.4;
    const pressured = this.opponentsOf(b).some(
      (o) => lengthSq(sub(o.pos, b.pos)) < 70 * 70,
    );
    if (finalThird || pressured) {
      const toGoal = sub(vec(attackX, CENTER_Y), ball);
      this.releaseBall(toGoal, length(toGoal), 0.14);
    }
  }

  /** Fire the held ball toward `dir`, traveling ~`distance` px with `spread` rad of aim error. */
  private releaseBall(dir: Vec2, distance: number, spread: number): void {
    const ang = Math.atan2(dir.y, dir.x) + (Math.random() * 2 - 1) * spread;
    const dist = distance * (0.9 + Math.random() * 0.2); // ±10% power
    // Invert exponential damping: a ball at v0 coasts (v0 - sleep)/|ln(damping)| px.
    const speed = dist * Math.abs(Math.log(BALL.damping)) + BALL.sleepSpeed;
    this.ball.vel = scale(vec(Math.cos(ang), Math.sin(ang)), speed);
    this.possessor = null;
    this.kickCooldown = 0.3;
  }

  // ---- COLLISIONS ---------------------------------------------------------
  /** Separate every overlapping pair of players (equal-mass push apart). */
  private resolveBodies(): void {
    for (let i = 0; i < this.all.length; i++) {
      for (let j = i + 1; j < this.all.length; j++) {
        this.separate(this.all[i]!, this.all[j]!);
      }
    }
  }

  private separate(a: Body, b: Body): void {
    const delta = sub(b.pos, a.pos);
    const distSq = lengthSq(delta);
    const minDist = a.radius + b.radius;
    if (distSq >= minDist * minDist || distSq === 0) return;

    const dist = Math.sqrt(distSq);
    const normal = scale(delta, 1 / dist); // a -> b
    const overlap = minDist - dist;
    a.pos = sub(a.pos, scale(normal, overlap / 2));
    b.pos = add(b.pos, scale(normal, overlap / 2));

    const rel = dot(sub(b.vel, a.vel), normal);
    if (rel < 0) {
      const j = scale(normal, rel / 2);
      a.vel = add(a.vel, j);
      b.vel = sub(b.vel, j);
    }
  }

  // ---- BALL HOUSEKEEPING --------------------------------------------------
  private unstickBall(step: number): void {
    if (this.possessor) { this.ballStuckTime = 0; return; } // a held ball isn't stuck
    const b = this.ball;
    const nearWall =
      b.pos.x < LEFT + b.radius * 3 || b.pos.x > RIGHT - b.radius * 3 ||
      b.pos.y < TOP + b.radius * 3 || b.pos.y > BOTTOM - b.radius * 3;
    const slow = lengthSq(b.vel) < 60 * 60;

    if (nearWall && slow) this.ballStuckTime += step;
    else this.ballStuckTime = 0;

    if (this.ballStuckTime < 2) return;
    this.ballStuckTime = 0;

    const angle = Math.random() * Math.PI * 2;
    const fieldSize = Math.min(RIGHT - LEFT, BOTTOM - TOP);
    const dist = fieldSize * (0.2 + Math.random() * 0.3);
    const target = add(b.pos, scale(vec(Math.cos(angle), Math.sin(angle)), dist));
    target.x = Math.min(Math.max(target.x, LEFT + b.radius), RIGHT - b.radius);
    target.y = Math.min(Math.max(target.y, TOP + b.radius), BOTTOM - b.radius);

    b.pos = { ...target };
    b.prev = { ...target }; // skip interpolation so it teleports cleanly
    b.vel = scale(normalize(sub(vec(FIELD.width / 2, CENTER_Y), target)), 200);
  }

  private checkGoal(): void {
    const b = this.ball;
    if (b.pos.x < LEFT - b.radius) { this.score.right += 1; this.kickOff(); }
    else if (b.pos.x > RIGHT + b.radius) { this.score.left += 1; this.kickOff(); }
  }

  private kickOff(): void {
    this.possessor = null;
    this.kickCooldown = 0;
    this.stealCooldown = 0;
    this.kickoffTimer = 5; // freeze + countdown before play resumes
    this.controlled = this.humans[0]!;
    for (const p of this.all) {
      p.pos = { ...p.home };
      p.prev = { ...p.home };
      p.vel = vec(0, 0);
    }
    this.ball.pos = vec(FIELD.width * 0.5, CENTER_Y);
    this.ball.prev = { ...this.ball.pos };
    this.ball.vel = vec(0, 0);
  }

  // ---- RENDERING ----------------------------------------------------------
  // Runs once per animation frame. `alpha` interpolates between prev and pos so
  // motion looks smooth even though physics ticks at a fixed rate.
  render(alpha: number): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, FIELD.width, FIELD.height);
    this.drawPitch();

    const bPos = lerp(this.ball.prev, this.ball.pos, alpha);
    this.drawCircle(bPos, this.ball.radius, COLORS.ball, COLORS.ballOutline);
    for (const h of this.humans) this.drawPlayer(h, alpha, COLORS.player, COLORS.playerOutline);
    for (const c of this.cpus) this.drawPlayer(c, alpha, COLORS.cpu, COLORS.cpuOutline);

    this.drawScore();
    if (this.kickoffTimer > 0) this.drawCountdown();
  }

  private drawPlayer(b: Body, alpha: number, fill: string, stroke: string): void {
    const pos = lerp(b.prev, b.pos, alpha);
    if (b === this.controlled) {
      const ctx = this.ctx;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, b.radius + 5, 0, Math.PI * 2);
      ctx.strokeStyle = COLORS.control;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    this.drawCircle(pos, b.radius, fill, stroke);
  }

  private drawCountdown(): void {
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);
    ctx.fillStyle = "#fff";
    ctx.font = "bold 96px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${Math.ceil(this.kickoffTimer)}`, FIELD.width / 2, CENTER_Y);
  }

  private drawPitch(): void {
    const ctx = this.ctx;
    ctx.strokeStyle = COLORS.lines;
    ctx.lineWidth = 3;
    ctx.strokeRect(LEFT, TOP, RIGHT - LEFT, BOTTOM - TOP);

    ctx.beginPath();
    ctx.moveTo(FIELD.width / 2, TOP);
    ctx.lineTo(FIELD.width / 2, BOTTOM);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(FIELD.width / 2, CENTER_Y, 60, 0, Math.PI * 2);
    ctx.stroke();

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
