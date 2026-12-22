import {
  BOARD,
  PIECE_INFO,
  SEATS,
  hasLegalMove,
  resolveBattle,
  sameTeam,
  validateMove,
  validateSetup,
} from './vendor/game.mjs';

export const RULESET_ID = 'four-dark-alliance-v1';
const NO_CAPTURE_LIMIT = 16;
const TOTAL_PLY_LIMIT = 512;
const STANDARD_TYPES = Object.keys(PIECE_INFO).filter(
  (type) => PIECE_INFO[type].count > 0,
);

function preparePieces(input, fixture) {
  if (!Array.isArray(input) || !input.length)
    throw new Error('必须提供棋子列表');
  const ids = new Set();
  const positions = new Set();
  const armies = new Map(SEATS.map((seat) => [seat, new Map()]));
  const pieces = input.map((piece) => {
    if (!piece || typeof piece !== 'object') throw new Error('棋子记录无效');
    const { id, owner, type, position } = piece;
    if (typeof id !== 'string' || !id.trim() || ids.has(id))
      throw new Error('棋子 ID 为空或重复');
    if (!armies.has(owner)) throw new Error('棋子所属座位无效');
    if (!STANDARD_TYPES.includes(type)) throw new Error('四暗军衔无效');
    if (
      !(fixture && position === null) &&
      (!BOARD.byId.has(position) || positions.has(position))
    ) {
      throw new Error('棋位无效或重复占用');
    }
    if (!fixture && (piece.revealed || piece.moved))
      throw new Error('初始棋子不能标记为已移动或已公开');
    for (const key of ['moved', 'revealed']) {
      if (piece[key] !== undefined && typeof piece[key] !== 'boolean')
        throw new Error('棋子标记必须为布尔值');
    }
    ids.add(id);
    if (position !== null) positions.add(position);
    const counts = armies.get(owner);
    counts.set(type, (counts.get(type) || 0) + 1);
    return {
      id,
      owner,
      type,
      position,
      initialPosition: position,
      moved: !!piece.moved,
      revealed: !!piece.revealed,
    };
  });
  for (const [seat, counts] of armies) {
    for (const type of STANDARD_TYPES) {
      const count = counts.get(type) || 0;
      const expected = PIECE_INFO[type].count;
      if (count > expected || (!fixture && count !== expected))
        throw new Error('座位 ' + seat + ' 的军衔数量错误');
    }
    if (!fixture) {
      const result = validateSetup(pieces, seat);
      if (!result.ok) throw new Error('布阵不合法：' + result.message);
    }
  }
  return pieces;
}

function checkWinner(game) {
  const living = game.players.filter((player) => !player.eliminated);
  const northSouth = living.some((player) => sameTeam(player.seat, 'north'));
  const eastWest = living.some((player) => sameTeam(player.seat, 'east'));
  if (northSouth && eastWest) return;
  game.phase = 'finished';
  game.turn = null;
  game.drawn = !northSouth && !eastWest;
  game.winner = game.drawn ? '和棋' : northSouth ? '南北联盟' : '东西联盟';
}

function eliminate(game, seat, reason, events) {
  const player = game.players.find((player) => player.seat === seat);
  if (player.eliminated) return;
  player.eliminated = true;
  for (const piece of game.pieces) {
    if (piece.owner === seat) piece.position = null;
  }
  events.push({ type: 'eliminated', seat, reason });
  checkWinner(game);
}

function selectTurn(game, start, events) {
  for (
    let offset = 0;
    offset < SEATS.length && game.phase === 'playing';
    offset++
  ) {
    const player = game.players[(start + offset) % SEATS.length];
    if (player.eliminated) continue;
    if (hasLegalMove(game, player.seat)) {
      game.turn = player.seat;
      return;
    }
    eliminate(game, player.seat, 'noLegalMove', events);
  }
}

export function createGame(pieces, { turn = 'north', fixture = false } = {}) {
  if (!SEATS.includes(turn)) throw new Error('开局行动座位无效');
  if (typeof fixture !== 'boolean') throw new Error('测试局面开关必须为布尔值');
  const prepared = preparePieces(pieces, fixture);
  const game = {
    ruleset: RULESET_ID,
    phase: 'playing',
    mode: 'alliance',
    turn,
    activeSeats: [...SEATS],
    pieces: prepared,
    players: SEATS.map((seat) => ({
      seat,
      eliminated: !prepared.some(
        (p) => p.owner === seat && p.position !== null,
      ),
    })),
    ply: 0,
    noCapturePly: 0,
    totalPlyLimit: TOTAL_PLY_LIMIT,
    drawn: false,
    winner: null,
  };
  checkWinner(game);
  if (game.phase === 'playing') selectTurn(game, SEATS.indexOf(turn), []);
  return game;
}

function revealFlag(game, lostPiece, events) {
  if (lostPiece.type !== 'commander') return;
  const flag = game.pieces.find(
    (p) =>
      p.owner === lostPiece.owner && p.type === 'flag' && p.position !== null,
  );
  if (!flag || flag.revealed) return;
  flag.revealed = true;
  events.push({
    type: 'flagRevealed',
    seat: flag.owner,
    position: flag.position,
  });
}

export function applyMove(game, move) {
  return applyBoardMove(game, move, {
    noCaptureLimit: NO_CAPTURE_LIMIT,
    totalPlyLimit: TOTAL_PLY_LIMIT,
  });
}

export function applyBoardMove(game, move, { noCaptureLimit, totalPlyLimit }) {
  if (!(noCaptureLimit > 0) || !(totalPlyLimit > 0))
    throw new Error('裁判停棋阈值无效');
  if (!move || typeof move !== 'object') throw new Error('走子记录无效');
  if (game.phase !== 'playing') throw new Error('对局已经结束');
  const { from, to } = move;
  const seat = game.turn;
  if (move.seat !== undefined && move.seat !== seat)
    throw new Error('尚未轮到该座位');
  const validation = validateMove(game, seat, from, to);
  if (!validation.ok) throw new Error(validation.message);
  const { attacker, defender, engineerTurn } = validation;
  const outcome = resolveBattle(attacker, defender);
  const events = [];
  const attackerLost = outcome === 'both' || outcome === 'defender';
  const defenderLost = outcome === 'both' || outcome === 'attacker';
  attacker.moved = true;
  if (engineerTurn) attacker.revealed = true;
  attacker.position = attackerLost ? null : to;
  if (defenderLost) defender.position = null;
  if (attackerLost) revealFlag(game, attacker, events);
  if (defenderLost) revealFlag(game, defender, events);
  game.ply++;
  game.noCapturePly = defender ? 0 : game.noCapturePly + 1;
  if (defenderLost && defender.type === 'flag')
    eliminate(game, defender.owner, 'flag', events);

  if (
    game.phase === 'playing' &&
    (game.noCapturePly >= noCaptureLimit || game.ply >= totalPlyLimit)
  ) {
    game.phase = 'finished';
    game.turn = null;
    game.drawn = true;
    game.winner = '和棋';
  }
  if (game.phase === 'playing')
    selectTurn(game, SEATS.indexOf(seat) + 1, events);
  return { seat, from, to, outcome, engineerTurn, events, nextSeat: game.turn };
}
