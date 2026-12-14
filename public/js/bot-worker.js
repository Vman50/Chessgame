// Module Web Worker: computes a bot move off the main thread.
// Request:  { id, fen, botId, timeMs }
// Response: { id, move } (move may be null) or { id, error }
import { Chess } from '../vendor/chess.js';
import { chooseMove } from './engine.js';

self.onmessage = (event) => {
  const { id, fen, botId, timeMs } = event.data || {};
  try {
    const chess = new Chess(fen);
    const move = chooseMove(chess, botId, { timeMs });
    self.postMessage({ id, move });
  } catch (e) {
    self.postMessage({ id, error: String(e) });
  }
};
