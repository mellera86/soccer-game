# 2D Soccer

A small, deliberately-from-scratch 2D soccer game built with **TypeScript**, **HTML5 Canvas**, and **Vite**. No game engine — every part of the loop, input, physics, and rendering is yours to read and tune.

## Run it

```bash
pnpm install     # one time
pnpm dev         # starts Vite, prints a localhost URL — open it
```

Move with **WASD** or the **arrow keys**. Push the ball into either goal mouth to score.

Other scripts:

```bash
pnpm build       # type-check, then produce an optimized bundle in dist/
pnpm preview     # serve the production build locally
pnpm typecheck   # type-check only
```

> Don't have pnpm? Enable it via Corepack (ships with Node 16.13+): `corepack enable`. The `packageManager` field in `package.json` then pins the exact pnpm version for everyone.

## What you need (the "software" question)

For web game dev the toolchain is small:

- **Node.js** (18+) — runs the build tools. That's all the "engine" you install.
- **A dev server / bundler** — here, Vite. It serves your TypeScript directly with instant hot-reload and bundles for production. This replaces hand-writing `<script>` tags.
- **TypeScript** — the compiler. Game code is full of vectors, entities, and state machines; types catch a huge class of bugs before they ever run.
- **The browser** — your runtime *and* your renderer. The `<canvas>` element plus its 2D context is the entire graphics API you need to start. (Later, if you need thousands of sprites, you'd move to WebGL via a library like PixiJS — but you don't need it yet.)

No native compilers, no game engine install, no asset pipeline. The browser already ships everything required to draw and animate.

## How the pieces fit

```
index.html         Canvas element + entry <script>
src/
  main.ts          Wires Game into GameLoop and starts it
  engine/          Reusable machinery (not soccer-specific)
    vec2.ts        2D vector math (pure functions)
    input.ts       Keyboard state sampling
    loop.ts        Fixed-timestep game loop
  game/            This game's rules
    constants.ts   Every tunable number, named
    game.ts        Entities, physics, collisions, rendering
```

The split between `engine/` and `game/` is the one architectural decision worth making early: machinery that any game would want versus the rules specific to *this* game.

## The four concepts to learn here

1. **The game loop** (`loop.ts`). A game is just "update the world, draw it, repeat, forever." The subtlety is *timing*.

2. **Fixed timestep**. We advance the simulation in constant slices (1/60 s) regardless of how fast the screen refreshes, accumulating real elapsed time and consuming it one slice at a time. This makes physics **deterministic** and **stable** — a lag spike can't let the ball tunnel through a wall, and the game behaves identically on a 60 Hz and a 144 Hz monitor. Leftover sub-step time becomes `alpha`, used to **interpolate** rendering for smooth motion. (Background reading: Gaffer On Games, "Fix Your Timestep!".)

3. **Input as sampled state, not events** (`input.ts`). We record which keys are *currently held* and read that once per update — never act inside the key event itself. This keeps the update step deterministic and decoupled from when the OS happens to deliver events.

4. **Circle physics & collision** (`game.ts`). Player and ball are circles. Movement is velocity + acceleration + framerate-independent damping. Collisions are circle-vs-circle: de-penetrate (push apart), then transfer velocity along the contact normal (the "kick"). Walls reflect velocity with a restitution (bounciness) factor; the goal mouths are simply gaps in the side walls.

## Knobs to play with

Open `src/game/constants.ts` and change numbers — the feel of the game lives there. Try `PLAYER.maxSpeed`, `BALL.restitution`, `BALL.kickTransfer`, or `BALL.damping`. The code is structured so tuning never means rewriting.

## Sensible next steps

- A second player (AI or local 2-player) — `game.ts` is already built around generic circular `Body` objects.
- A proper kick on a key press (impulse) versus the current push-on-contact.
- Stamina, sprint, or shooting power.
- Sprites instead of circles, then sound.
- Extract entities into an array and a small component/system split once you have more than two.
```
