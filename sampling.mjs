import { BOARD, PIECE_INFO, SEATS, resolveBattle } from './vendor/game.mjs';
import { createGame, applyMove } from './rules.mjs';

export const TYPES = Object.keys(PIECE_INFO).filter((t) => PIECE_INFO[t].count);
export function rng(seed = 1) {
  let value = Number(seed) >>> 0;
  return () =>
    (value = (Math.imul(1664525, value) + 1013904223) >>> 0) / 4294967296;
}

export function initialCandidates(position) {
  const node = BOARD.byId.get(position);
  if (!node) throw Error('开局位置不在棋盘上');
  return TYPES.filter(
    (t) =>
      (t !== 'flag' || node.kind === 'hq') &&
      (t !== 'bomb' || node.row > 0) &&
      (t !== 'mine' || node.row >= 4),
  );
}

// 公共路径记录足以确定参战棋子的编号；双方军衔仍留在候选域里。
export function compile(view, assumptions = {}) {
  if (view.pieces.length !== 100)
    throw Error('需要完整的 100 枚开局棋子，包括阵亡子');
  const current = new Map(),
    domains = [],
    pairs = [],
    indexes = new Map();
  const positions = [];
  view.pieces.forEach((p, i) => {
    if (indexes.has(p.id)) throw Error('棋子编号重复');
    indexes.set(p.id, i);
    const legal = initialCandidates(p.initialPosition);
    domains[i] = [...new Set(p.candidates)].filter((t) => legal.includes(t));
    positions[i] = p.initialPosition;
    if (p.initialPosition !== null) current.set(p.initialPosition, i);
  });
  for (const [id, t] of Object.entries(assumptions)) {
    const i = indexes.get(id);
    if (i === undefined || !domains[i].includes(t))
      throw Error('分支假设与已有证据冲突');
    domains[i] = [t];
  }
  const seenFlags = new Set();
  for (const h of view.history || []) {
    const a = current.get(h.from),
      b = current.get(h.to);
    if (a === undefined || view.pieces[a].owner !== h.seat)
      throw Error('公开历史与棋位冲突');
    const events = h.events || [];
    const fallen = new Set(
      events.filter((e) => e.type === 'flagRevealed').map((e) => e.seat),
    );
    domains[a] = domains[a].filter(
      (t) => !PIECE_INFO[t].immobile && (!h.engineerTurn || t === 'engineer'),
    );
    const deadA = h.outcome === 'defender' || h.outcome === 'both';
    const deadB = h.outcome === 'attacker' || h.outcome === 'both';
    for (const i of [deadA ? a : undefined, deadB ? b : undefined]) {
      if (i === undefined) continue;
      const owner = view.pieces[i].owner;
      if (fallen.has(owner))
        domains[i] = domains[i].filter((t) => t === 'commander');
      else if (!seenFlags.has(owner))
        domains[i] = domains[i].filter((t) => t !== 'commander');
    }
    if (b !== undefined) {
      pairs.push([a, b, h.outcome]);
      const flagTaken = events.some(
        (e) =>
          e.type === 'eliminated' &&
          e.reason === 'flag' &&
          e.seat === view.pieces[b].owner,
      );
      domains[b] = domains[b].filter((t) =>
        flagTaken ? t === 'flag' : t !== 'flag',
      );
    } else if (h.outcome !== 'move') throw Error('交战记录缺少防守棋子');
    current.delete(h.from);
    if (deadA) positions[a] = null;
    if (deadB) {
      current.delete(h.to);
      positions[b] = null;
    }
    if (!deadA) {
      current.set(h.to, a);
      positions[a] = h.to;
    }
    for (const e of events) {
      if (e.type === 'flagRevealed') {
        const i = current.get(e.position);
        if (i === undefined) throw Error('亮旗位置矛盾');
        domains[i] = domains[i].filter((t) => t === 'flag');
        seenFlags.add(e.seat);
      }
      if (e.type === 'eliminated')
        for (const [pos, i] of current) {
          if (view.pieces[i].owner === e.seat) {
            current.delete(pos);
            positions[i] = null;
          }
        }
    }
  }
  if (view.pieces.some((p, i) => p.position !== positions[i]))
    throw Error('当前棋位与公开历史不相容');
  // 有向边保留交战顺序。反向检查防守者时仍用原来的攻守关系。
  const links = domains.map(() => []);
  for (const [a, b, result] of pairs) {
    const ok = (x, y) => resolveBattle({ type: x }, { type: y }) === result;
    links[a].push({ other: b, ok });
    links[b].push({ other: a, ok: (x, y) => ok(y, x) });
  }
  let changed;
  do {
    changed = false;
    domains.forEach((d, i) => {
      const next = d.filter((t) =>
        links[i].every((l) => domains[l.other].some((u) => l.ok(t, u))),
      );
      if (next.length !== d.length) {
        domains[i] = next;
        changed = true;
      }
    });
  } while (changed);
  if (domains.some((d) => !d.length)) throw Error('候选身份与碰子证据矛盾');
  for (const seat of SEATS)
    for (const t of TYPES) {
      const own = domains.filter((_, i) => view.pieces[i].owner === seat);
      const fixed = own.filter((d) => d.length === 1 && d[0] === t).length;
      if (
        fixed > PIECE_INFO[t].count ||
        own.filter((d) => d.includes(t)).length < PIECE_INFO[t].count
      ) {
        throw Error('该座位的军衔数量与候选证据矛盾');
      }
    }
  return { domains, links };
}

function assignment(view, model, random, nodeLimit, stats, onStep) {
  const { domains, links } = model;
  const left = SEATS.map(() =>
    Object.fromEntries(TYPES.map((t) => [t, PIECE_INFO[t].count])),
  );
  const owners = view.pieces.map((p) => SEATS.indexOf(p.owner));
  const out = Array(domains.length).fill(null);
  let visited = 0;
  function visit(remaining) {
    if (!remaining) return true;
    if (++visited > nodeLimit) {
      stats.cutoffs++;
      return false;
    }
    stats.nodes++;
    let chosen = -1,
      options = null;
    const availability = SEATS.map(() => Object.create(null));
    for (let i = 0; i < out.length; i++) {
      if (out[i]) continue;
      const owner = owners[i];
      const valid = domains[i].filter(
        (t) =>
          left[owner][t] > 0 &&
          links[i].every((l) => !out[l.other] || l.ok(t, out[l.other])),
      );
      if (!valid.length) return false;
      for (const t of valid)
        availability[owner][t] = (availability[owner][t] || 0) + 1;
      // MRV 按当前可行身份数选变量，每层重算。
      if (!options || valid.length < options.length) {
        chosen = i;
        options = valid;
      }
    }
    // 任一军衔的剩余坑位少于所需数量，整条分支无解。
    if (
      left.some((counts, s) =>
        TYPES.some((t) => counts[t] > (availability[s][t] || 0)),
      )
    )
      return false;
    for (let i = options.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [options[i], options[j]] = [options[j], options[i]];
    }
    const owner = owners[chosen];
    for (const t of options) {
      const id = view.pieces[chosen].id;
      onStep?.({ action: '尝试', id, type: t });
      out[chosen] = t;
      left[owner][t]--;
      if (visit(remaining - 1)) return true;
      stats.backtracks++;
      out[chosen] = null;
      left[owner][t]++;
      onStep?.({ action: '撤销', id, type: t });
      if (visited > nodeLimit) break;
    }
    return false;
  }
  return visit(out.length) ? out : null;
}
function eventsMatch(a, b) {
  return (
    a.length === b.length &&
    a.every((e) =>
      b.some(
        (other) =>
          e.type === other.type &&
          e.seat === other.seat &&
          (e.type !== 'flagRevealed' || e.position === other.position) &&
          (e.type !== 'eliminated' ||
            !other.reason ||
            other.reason === e.reason),
      ),
    )
  );
}
export function replayAssignment(view, types) {
  const initial = view.pieces.map((p, i) => ({
    id: p.id,
    owner: p.owner,
    position: p.initialPosition,
    type: types[i],
  }));
  const history = view.history || [];
  const game = createGame(initial);
  for (const h of history) {
    const row = applyMove(game, h);
    if (
      row.outcome !== h.outcome ||
      row.engineerTurn !== h.engineerTurn ||
      !eventsMatch(row.events, h.events || []) ||
      (h.nextSeat !== undefined && row.nextSeat !== h.nextSeat)
    )
      return null;
  }
  if (game.turn !== view.turn || (view.phase && game.phase !== view.phase))
    return null;
  return game;
}

export function sampleWorlds(
  view,
  { count = 4, seed = 1, assumptions = {}, nodeLimit = 3500, onStep } = {},
) {
  if (!Number.isSafeInteger(nodeLimit) || nodeLimit < 1)
    throw Error('节点预算必须为正整数');
  const stats = { nodes: 0, backtracks: 0, cutoffs: 0, rejected: 0 };
  if (!Number.isInteger(count) || count < 1 || count > 128)
    throw Error('样本数应为 1 至 128');
  const model = compile(view, assumptions),
    random = rng(seed),
    worlds = [];
  const ranks = new Set();
  let attempts = 0;
  while (worlds.length < count && attempts < Math.max(6, count * 4)) {
    attempts++;
    const types = assignment(view, model, random, nodeLimit, stats, onStep);
    if (!types) continue;
    let game;
    try {
      game = replayAssignment(view, types);
    } catch {
      stats.rejected++;
      continue;
    }
    if (!game) {
      stats.rejected++;
      continue;
    }
    worlds.push(game);
    ranks.add(types.join(','));
  }
  if (!worlds.length)
    throw Error('在搜索预算内未找到符合布阵、数量和全部历史的局面');
  return { worlds, attempts, distinct: ranks.size, stats };
}
