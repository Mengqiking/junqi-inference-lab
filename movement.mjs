import { BOARD, PIECE_INFO, sameTeam } from './vendor/game.mjs';
import { initialCandidates } from './sampling.mjs';
const lines = new Map(
  BOARD.nodes.map((n) => [
    n.id,
    BOARD.straightRailLines.filter((l) => l.includes(n.id)),
  ]),
);
const rails = new Set(
  BOARD.nodes
    .filter((n) => BOARD.railNeighbors.get(n.id).length)
    .map((n) => n.id),
);
// 每个座位只得到自己的身份、公开揭示及公开行动。模拟应答策略不接触抽样底牌。
export function seatObservation(game, seat = game.turn, history = []) {
  return {
    seat,
    ply: game.ply,
    turn: game.turn,
    phase: game.phase,
    history,
    pieces: [...game.pieces]
      .sort((a, b) =>
        String(a.initialPosition).localeCompare(String(b.initialPosition)),
      )
      .map((p) => {
        let candidates;
        if (p.owner === seat || p.revealed) candidates = [p.type];
        else
          candidates = initialCandidates(p.initialPosition).filter(
            (t) => !p.moved || !PIECE_INFO[t].immobile,
          );
        return {
          id: p.id,
          owner: p.owner,
          initialPosition: p.initialPosition,
          position: p.position,
          candidates,
        };
      }),
  };
}

export function availableTargets(from, engineer, occupied) {
  const nodes = new Set(BOARD.neighbors.get(from));
  if (engineer && rails.has(from)) {
    const queue = [from],
      seen = new Set(queue);
    for (let i = 0; i < queue.length; i++)
      for (const n of BOARD.railNeighbors.get(queue[i])) {
        if (seen.has(n)) continue;
        seen.add(n);
        nodes.add(n);
        // 有棋子的格可以作为交战终点，但不能穿过。
        if (!occupied.has(n)) queue.push(n);
      }
  } else
    for (const line of lines.get(from)) {
      const i = line.indexOf(from);
      for (const delta of [-1, 1])
        for (let j = i + delta; j >= 0 && j < line.length; j += delta) {
          nodes.add(line[j]);
          if (occupied.has(line[j])) break;
        }
    }
  return nodes;
}
export function legalChoices(view) {
  if (view.phase === 'finished' || !view.turn) return [];
  const occupied = new Map(
    view.pieces.filter((p) => p.position).map((p) => [p.position, p]),
  );
  const result = [];
  for (const p of occupied.values()) {
    if (
      p.owner !== view.turn ||
      BOARD.byId.get(p.position).kind === 'hq' ||
      p.candidates.every((t) => PIECE_INFO[t].immobile)
    )
      continue;
    for (const to of availableTargets(
      p.position,
      p.candidates.includes('engineer'),
      occupied,
    )) {
      const target = occupied.get(to);
      if (
        target &&
        (sameTeam(target.owner, p.owner) || BOARD.byId.get(to).kind === 'camp')
      )
        continue;
      result.push({ from: p.position, to });
    }
  }
  return result;
}
