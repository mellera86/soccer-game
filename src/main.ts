import { GameLoop } from "./engine/loop";
import { Game } from "./game/game";

/**
 * Entry point: find the canvas, create the game, hand it to the loop, run.
 * Everything interesting lives in src/engine (reusable machinery) and
 * src/game (this specific game's rules).
 */
const canvas = document.getElementById("game");
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('Expected a <canvas id="game"> element');
}

const game = new Game(canvas);
const loop = new GameLoop(game, 60);
loop.start();
