import { PIECE_INFO } from './vendor/game.mjs';
import { scenario, threePiecePuzzle } from './scenario.mjs';
import { compile, sampleWorlds } from './sampling.mjs';
import { legalChoices } from './movement.mjs';

const seed = Number(process.argv[2] ?? 41);
if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
  throw Error('种子需为 0 到 4294967295 之间的整数');
function show(ply, seat, origin) {
  const v = scenario(ply, seat);
  const idx = v.pieces.findIndex((p) => p.initialPosition === origin);
  const domain = compile(v).domains[idx];
  console.log(
    '第' + ply + '手后',
    seat,
    origin,
    '候选 ' + domain.length + ' 种',
    domain.map((t) => PIECE_INFO[t].name).join('、'),
  );
}
console.log('实验一 · 工兵可沿铁路换线');
const v = scenario(1, 'east');
console.log(
  '第 2 手换线走法可达',
  legalChoices(v).some((m) => m.from === 'east-0-4' && m.to === 'center-0-1'),
);
show(1, 'south', 'east-0-4');
show(2, 'south', 'east-0-4');
console.log('\n实验二 · 同一场战斗，两个座位掌握的证据不同');
show(5, 'north', 'east-0-0');
show(6, 'north', 'east-0-0');
show(6, 'south', 'east-0-0');
console.log('\n实验三 · 为第 6 手后的北家视角搜索相容开局，种子', seed);
const r = sampleWorlds(scenario(6, 'north'), { seed, count: 4 });
console.log(
  '通过重放的样本数',
  r.worlds.length,
  '不同开局数',
  r.distinct,
  '搜索节点数',
  r.stats.nodes,
  '回溯次数',
  r.stats.backtracks,
);
console.log(
  '每个样本中该进攻棋的身份',
  r.worlds
    .map(
      (w) =>
        PIECE_INFO[w.pieces.find((p) => p.initialPosition === 'east-0-0').type]
          .name,
    )
    .join('、'),
);
console.log('样本只表示可能性，出现频次不能解释为真实概率。');
console.log('\n实验四 · 三枚棋子的回溯，固定种子 1');
console.log('剩余配额各一枚。A 可选司令或军长，B、C 可选军长或师长。');
const { view, ids } = threePiecePuzzle();
sampleWorlds(view, {
  seed: 1,
  count: 1,
  onStep: ({ action, id, type }) => {
    const i = ids.indexOf(id);
    if (i >= 0) console.log(action, 'ABC'[i], PIECE_INFO[type].name);
  },
});
