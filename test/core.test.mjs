import { strict as assert } from 'node:assert';
import { BOARD, SEATS, PIECE_INFO, validateMove } from '../vendor/game.mjs';
import { applyMove, createGame } from '../rules.mjs';
import { scenario, fixture, threePiecePuzzle } from '../scenario.mjs';
import {
  compile,
  sampleWorlds,
  replayAssignment,
  TYPES,
} from '../sampling.mjs';
import {
  availableTargets,
  legalChoices,
  seatObservation,
} from '../movement.mjs';
let passed = 0;
function test(title, fn) {
  fn();
  console.log('通过', ++passed, title);
}
function exact() {
  const v = scenario(0);
  for (const p of v.pieces)
    p.candidates = [fixture.pieces.find((q) => q.id === p.id).type];
  return v;
}
function domain(ply, seat, origin) {
  const v = scenario(ply, seat);
  return compile(v).domains[
    v.pieces.findIndex((p) => p.initialPosition === origin)
  ];
}
test('参考裁判与全部 24 手回放前的合法走法集合完全一致', () => {
  const game = createGame(fixture.pieces);
  for (const move of fixture.moves) {
    const actual = legalChoices(seatObservation(game)).map(
      (m) => m.from + '>' + m.to,
    );
    const expected = [];
    for (const p of game.pieces.filter(
      (p) => p.owner === game.turn && p.position,
    )) {
      for (const n of BOARD.nodes)
        if (validateMove(game, game.turn, p.position, n.id).ok)
          expected.push(p.position + '>' + n.id);
    }
    assert.deepEqual(actual.sort(), expected.sort());
    const h = applyMove(game, move);
    assert.equal(h.outcome, move.outcome);
    assert.equal(h.engineerTurn, move.engineerTurn);
  }
});
test('所有相邻铁路格被占时，不能越子或走回起点', () => {
  const origin = 'east-0-4',
    blocked = new Set(BOARD.railNeighbors.get(origin));
  assert.ok(availableTargets(origin, true, new Set()).has('center-0-1'));
  const result = availableTargets(origin, true, blocked);
  assert.ok(!result.has('center-0-1') && !result.has(origin));
  for (const n of blocked) assert.ok(result.has(n));
});
test('第 2 手换线排除非工兵', () => {
  assert.equal(domain(1, 'south', 'east-0-4').length, 9);
  assert.deepEqual(domain(2, 'south', 'east-0-4'), ['engineer']);
});
test('第 6 手仅北家知道己方防守子为师长，南家仍有八种候选', () => {
  assert.equal(domain(5, 'north', 'east-0-0').length, 9);
  assert.deepEqual(domain(6, 'north', 'east-0-0'), ['commander', 'army']);
  assert.equal(domain(6, 'south', 'east-0-0').length, 8);
});
test('交换对手未公开的司令和军长，不改变己方开局视图', () => {
  const g = createGame(fixture.pieces);
  const before = seatObservation(g);
  const [a, b] = g.pieces.filter(
    (p) => p.owner === 'east' && ['commander', 'army'].includes(p.type),
  );
  [a.type, b.type] = [b.type, a.type];
  assert.deepEqual(seatObservation(g), before);
});
test('全盘采样保留每家定额，含阵亡子，逐手重放与历史一致', () => {
  const v = scenario(17, 'east');
  const before = JSON.stringify(v);
  const result = sampleWorlds(v, { count: 5, seed: 41 });
  assert.equal(result.worlds.length, 5);
  for (const w of result.worlds) {
    for (const seat of SEATS)
      for (const t of TYPES)
        assert.equal(
          w.pieces.filter((p) => p.owner === seat && p.type === t).length,
          PIECE_INFO[t].count,
        );
    assert.ok(w.pieces.some((p) => p.position === null));
    const g = createGame(
      w.pieces.map((p) => ({
        id: p.id,
        owner: p.owner,
        type: p.type,
        position: p.initialPosition,
      })),
    );
    for (const h of v.history) assert.deepEqual(applyMove(g, h), h);
    assert.deepEqual(g.pieces, w.pieces);
  }
  assert.equal(JSON.stringify(v), before);
});
test('两种可行配对均能出现，固定种子可重复，固定假设压缩到唯一解', () => {
  const v = exact();
  const [a, b] = v.pieces.filter(
    (p) =>
      p.owner === 'east' && ['army', 'commander'].includes(p.candidates[0]),
  );
  a.candidates = b.candidates = ['army', 'commander'];
  const r = sampleWorlds(v, { count: 16, seed: 12 });
  assert.equal(r.distinct, 2);
  assert.deepEqual(r, sampleWorlds(v, { count: 16, seed: 12 }));
  const fixed = sampleWorlds(v, { count: 2, assumptions: { [a.id]: 'army' } });
  assert.equal(fixed.distinct, 1);
  assert.equal(
    fixed.worlds[0].pieces.find((p) => p.id === b.id).type,
    'commander',
  );
});
test('回溯时恢复配额，首选错误时仍能找到解', () => {
  const { view: v, ids } = threePiecePuzzle();
  const trace = [];
  const r = sampleWorlds(v, {
    seed: 1,
    count: 1,
    onStep: (e) => {
      if (e.id === ids[0]) trace.push([e.action, e.type]);
    },
  });
  assert.deepEqual(trace, [
    ['尝试', 'army'],
    ['撤销', 'army'],
    ['尝试', 'commander'],
  ]);
  assert.ok(r.stats.backtracks > 0);
  assert.equal(
    r.worlds[0].pieces.find((p) => p.id === ids[0]).type,
    'commander',
  );
});
test('冲突假设、军衔超额、节点预算不足分别报错', () => {
  const v = exact();
  assert.throws(() => compile(v, { unknown: 'army' }), /冲突/);
  assert.throws(() => sampleWorlds(v, { nodeLimit: 1 }), /预算/);
  assert.throws(() => sampleWorlds(v, { nodeLimit: 0 }), /正整数/);
  v.pieces.find(
    (p) => p.owner === 'east' && p.candidates[0] === 'army',
  ).candidates = ['commander'];
  assert.throws(() => compile(v), /矛盾/);
});
test('伪造下一行动座位会被历史重放拒绝', () => {
  const v = scenario(6, 'north');
  const ranks = v.pieces.map(
    (p) => fixture.pieces.find((q) => q.id === p.id).type,
  );
  assert.ok(replayAssignment(v, ranks));
  v.history[0].nextSeat = 'south';
  assert.equal(replayAssignment(v, ranks), null);
});
test('四个座位各 25 个历史前缀，真实身份均未被传播误删', () => {
  const known = new Map(fixture.pieces.map((p) => [p.id, p.type]));
  for (const seat of SEATS)
    for (let ply = 0; ply <= fixture.moves.length; ply++) {
      const v = scenario(ply, seat),
        model = compile(v);
      v.pieces.forEach((p, i) =>
        assert.ok(
          model.domains[i].includes(known.get(p.id)),
          seat + ' ' + ply + ' ' + p.id,
        ),
      );
    }
});
console.log('已通过全部 ' + passed + ' 项测试。');
