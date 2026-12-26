// Leaderboard round-robin and bot version comparison, driven by the real duel engine.
// Every number here comes from runDuel on deterministic seeds: same inputs, same table.
import { runDuel } from './duel-engine.js';
import { BOT_LIST, VERSION_LIST, botName } from './bots.js';

// Round-robin: every pair of built-in bots, in both seat orders, over several seeds.
// A duel already plays its 30 orders twice with seats swapped; running the pair again
// with the pickers swapped (botA<->botB) covers both seat orders at the duel level too.
export function runLeaderboardRoundRobin(baseSeed = 'arena-7', seedsPerPairing = 4) {
  const rows = new Map(BOT_LIST.map((b) => [b.id, {
    id: b.id, name: b.name, tagline: b.tagline,
    played: 0, wins: 0, draws: 0, losses: 0, leaguePoints: 0,
    scoreFor: 0, scoreAgainst: 0, ordersWon: 0,
  }]));
  const duels = [];
  for (let i = 0; i < BOT_LIST.length; i++) {
    for (let j = i + 1; j < BOT_LIST.length; j++) {
      for (const [a, b] of [[BOT_LIST[i], BOT_LIST[j]], [BOT_LIST[j], BOT_LIST[i]]]) {
        for (let s = 0; s < seedsPerPairing; s++) {
          const seed = `${baseSeed}-rr-${a.id}-${b.id}-${s + 1}`;
          const log = runDuel(a.id, b.id, seed);
          duels.push(log);
          recordDuel(rows.get(a.id), rows.get(b.id), log);
        }
      }
    }
  }
  const table = [...rows.values()].map((r) => ({
    ...r,
    averageScore: r.played ? r.scoreFor / r.played : 0,
    averageMargin: r.played ? (r.scoreFor - r.scoreAgainst) / r.played : 0,
  })).sort((x, y) => y.leaguePoints - x.leaguePoints
    || y.averageMargin - x.averageMargin
    || y.averageScore - x.averageScore
    || x.name.localeCompare(y.name));
  table.forEach((r, idx) => { r.rank = idx + 1; });
  return { baseSeed, seedsPerPairing, duelCount: duels.length, table, duels };
}

function recordDuel(rowA, rowB, log) {
  const a = log.totals.botA.score;
  const b = log.totals.botB.score;
  rowA.played++; rowB.played++;
  rowA.scoreFor += a; rowA.scoreAgainst += b;
  rowB.scoreFor += b; rowB.scoreAgainst += a;
  rowA.ordersWon += log.moves.filter((m) => m.winnerBot === log.botA).length;
  rowB.ordersWon += log.moves.filter((m) => m.winnerBot === log.botB).length;
  if (a > b) { rowA.wins++; rowB.losses++; rowA.leaguePoints += 3; }
  else if (b > a) { rowB.wins++; rowA.losses++; rowB.leaguePoints += 3; }
  else { rowA.draws++; rowB.draws++; rowA.leaguePoints += 1; rowB.leaguePoints += 1; }
}

// Version comparison: version X and version Y each face the SAME three opponents on
// the SAME seeds (identical tasks), so every difference is the version change itself.
// Returns per-opponent totals, the overall difference, and every order (aligned by
// opponent+seed+playing+order) where the version bot's bid, outcome or profit changed.
export function compareBotVersions(versionX, versionY, baseSeed = 'arena-7', seedCount = 8) {
  const opponents = pickComparisonOpponents(versionX, versionY);
  const seeds = Array.from({ length: seedCount }, (_, i) => `${baseSeed}-cmp-${i + 1}`);
  const perOpponent = [];
  const changedOrders = [];
  let totalX = 0; let totalY = 0; let winsX = 0; let winsY = 0; let drawsX = 0; let drawsY = 0;
  for (const opponent of opponents) {
    let scoreX = 0; let scoreY = 0; let oppVsX = 0; let oppVsY = 0;
    for (const seed of seeds) {
      const logX = runDuel(versionX, opponent, seed);
      const logY = runDuel(versionY, opponent, seed);
      scoreX += logX.totals.botA.score; oppVsX += logX.totals.botB.score;
      scoreY += logY.totals.botA.score; oppVsY += logY.totals.botB.score;
      if (logX.totals.botA.score > logX.totals.botB.score) winsX++;
      else if (logX.totals.botA.score === logX.totals.botB.score) drawsX++;
      if (logY.totals.botA.score > logY.totals.botB.score) winsY++;
      else if (logY.totals.botA.score === logY.totals.botB.score) drawsY++;
      collectChangedOrders(changedOrders, opponent, seed, versionX, versionY, logX, logY);
    }
    totalX += scoreX; totalY += scoreY;
    perOpponent.push({
      opponent, opponentName: botName(opponent), seeds: seeds.length,
      scoreX, scoreY, opponentVsX: oppVsX, opponentVsY: oppVsY,
      difference: scoreY - scoreX,
    });
  }
  return {
    versionX, versionY,
    versionXName: versionName(versionX), versionYName: versionName(versionY),
    baseSeed, seeds, opponents, perOpponent,
    totalX, totalY, difference: totalY - totalX,
    winsX, winsY, drawsX, drawsY,
    duelCount: opponents.length * seeds.length,
    changedOrders,
  };
}

// Three fixed opponents that are not the versions' own base bot, so a version never
// plays itself; deterministic order from the registry.
export function pickComparisonOpponents(versionX, versionY) {
  const bases = new Set([versionX, versionY].map((v) => VERSION_LIST.find((x) => x.id === v)?.baseId));
  const preferred = ['sprint', 'marge', 'taktik', 'zufall-fix', 'steady', 'opportunist'];
  return preferred.filter((id) => !bases.has(id) && BOT_LIST.some((b) => b.id === id)).slice(0, 3);
}

function versionName(id) {
  return VERSION_LIST.find((v) => v.id === id)?.name ?? botName(id);
}

function collectChangedOrders(out, opponent, seed, versionX, versionY, logX, logY) {
  for (let i = 0; i < logX.moves.length; i++) {
    const mx = logX.moves[i];
    const my = logY.moves[i];
    const bx = versionBid(mx, versionX);
    const by = versionBid(my, versionY);
    const wonX = mx.winnerBot === versionX;
    const wonY = my.winnerBot === versionY;
    const profitX = wonX ? mx.profit : 0;
    const profitY = wonY ? my.profit : 0;
    if (bx === by && wonX === wonY && profitX === profitY) continue;
    out.push({
      opponent, opponentName: botName(opponent), seed,
      playing: mx.playing, orderIndex: mx.orderIndex,
      size: mx.size, ceiling: mx.ceiling, cost: mx.cost,
      bidX: bx, bidY: by, wonX, wonY, profitX, profitY,
      profitDifference: profitY - profitX,
    });
  }
}

// The version bot sits in Seat A in playing 1 and Seat B in playing 2 (seats swapped).
function versionBid(move, versionId) {
  if (move.seatBids.A.botId === versionId) return move.seatBids.A.bid;
  if (move.seatBids.B.botId === versionId) return move.seatBids.B.bid;
  return null;
}
