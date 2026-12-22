import { readFileSync } from 'node:fs';
import { createGame, applyMove } from './rules.mjs';
import { seatObservation } from './movement.mjs';
export const fixture = JSON.parse(
  readFileSync(new URL('./fixture.json', import.meta.url), 'utf8'),
);
// 裁判可见底牌，搜索端只接收一方视角及已发生的公开事件。
export function scenario(ply = 6, seat = 'north') {
  if (!Number.isInteger(ply) || ply < 0 || ply > fixture.moves.length)
    throw RangeError('手数超出棋谱');
  const game = createGame(fixture.pieces);
  const history = fixture.moves
    .slice(0, ply)
    .map((move) => applyMove(game, move));
  return seatObservation(game, seat, history);
}

// 人工缩小为三子问题，用于单独观察回溯。这不是实战的观察输入。
export function threePiecePuzzle() {
  const view = scenario(0);
  const known = new Map(fixture.pieces.map((p) => [p.id, p.type]));
  for (const p of view.pieces) p.candidates = [known.get(p.id)];
  const pick = (t) =>
    view.pieces.find((p) => p.owner === 'east' && known.get(p.id) === t);
  const [a, b, c] = ['commander', 'army', 'division'].map(pick);
  a.candidates = ['commander', 'army'];
  b.candidates = c.candidates = ['army', 'division'];
  return { view, ids: [a.id, b.id, c.id] };
}
