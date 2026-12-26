import { BOT_VERSIONS, createBot } from './bots.js';

// Version snapshots share one RNG key, so a version comparison on identical
// seeds differs only by strategy, never by the random draws each version got.
const randomKey = (id) => (Object.hasOwn(BOT_VERSIONS, id) ? '@snapshot' : id);

export const DUEL_FORMAT = 'botarena-duel-v1';
export const ORDER_COUNT = 30;
export const STARTING_CAPACITY = 24;
export const COST_PER_UNIT = 3;

/** FNV-1a gives a repeatable 32-bit seed from any string. */
export function hashSeed(seed) {
  const text = String(seed);
  let hash = 0x811c9dc5;

  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }

  return hash >>> 0;
}

/** Mulberry32: small, deterministic, and suitable for game simulation. */
export function mulberry32(seed) {
  let state = seed >>> 0;

  return function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Generate the shared order sequence for both playings. */
export function generateOrders(seed) {
  const random = mulberry32(hashSeed(`${String(seed)}|orders`));
  const orders = [];

  for (let orderIndex = 0; orderIndex < ORDER_COUNT; orderIndex += 1) {
    const size = 1 + Math.floor(random() * 5);
    const ceiling = 8 + Math.floor(random() * 21);

    orders.push({
      orderIndex,
      size,
      ceiling,
      cost: size * COST_PER_UNIT,
    });
  }

  return orders;
}

/**
 * Validate one submitted bid against the visible order and capacity.
 * A pass is a legal action, but is not a valid bid.
 */
export function validateBid(bid, state) {
  if (bid == null || (typeof bid === 'string' && bid.toLowerCase() === 'pass')) {
    return { valid: false, reason: 'pass' };
  }

  if (
    !state ||
    !Number.isInteger(state.size) ||
    state.size < 1 ||
    !Number.isInteger(state.ceiling) ||
    !Number.isFinite(state.capacityLeft)
  ) {
    return { valid: false, reason: 'invalid order state' };
  }

  const cost = state.size * COST_PER_UNIT;

  if (state.capacityLeft < state.size) {
    return { valid: false, reason: 'not enough capacity' };
  }

  if (state.ceiling <= cost) {
    return { valid: false, reason: 'ceiling does not exceed cost' };
  }

  if (!Number.isInteger(bid)) {
    return { valid: false, reason: 'bid must be a whole number' };
  }

  if (bid <= cost) {
    return { valid: false, reason: 'bid must be greater than cost' };
  }

  if (bid > state.ceiling) {
    return { valid: false, reason: 'bid exceeds ceiling' };
  }

  return { valid: true, reason: 'valid bid' };
}

function stableStringify(value) {
  if (value === undefined) return 'null';

  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }

  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }

  return JSON.stringify(value);
}

/** Hash the complete log content, excluding its stored hash field. */
export function hashDuelLog(log) {
  if (!log || typeof log !== 'object' || Array.isArray(log)) {
    throw new TypeError('A duel log object is required.');
  }

  const payload = { ...log };
  delete payload.hash;

  const text = stableStringify(payload);
  let hash = 0x811c9dc5;

  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }

  return `fnv1a-${hash.toString(16).padStart(8, '0')}`;
}

// Normalize a bot's raw return to a loggable bid before validation, so an
// invalid custom bid (6.5, NaN, an object) is recorded, rejected, and the
// resulting log still imports cleanly.
function logBid(raw) {
  if (raw == null || (typeof raw === 'string' && raw.toLowerCase() === 'pass')) return null;
  return typeof raw === 'string' || Number.isFinite(raw) ? raw : '[invalid bid]';
}

function seatForBotA(playing) {
  return playing === 1 ? 'A' : 'B';
}

function botForSeat(botAId, botBId, playing, seat) {
  if (playing === 1) return seat === 'A' ? botAId : botBId;
  return seat === 'A' ? botBId : botAId;
}

function explanationForMove(seatBids, winnerSeat) {
  const a = seatBids.A;
  const b = seatBids.B;
  const name = (entry) => entry.botId;

  if (!winnerSeat) {
    const describe = (entry) =>
      entry.valid
        ? `bid ${entry.bid}`
        : entry.reason === 'pass'
          ? 'passed'
          : `bid ${String(entry.bid)} was invalid (${entry.reason})`;

    return `No valid bids: Seat A (${name(a)}) ${describe(a)}; Seat B (${name(b)}) ${describe(b)}.`;
  }

  const winner = seatBids[winnerSeat];
  const otherSeat = winnerSeat === 'A' ? 'B' : 'A';
  const other = seatBids[otherSeat];

  if (!other.valid) {
    return `Seat ${winnerSeat} (${name(winner)}) wins with a valid bid of ${winner.bid}; Seat ${otherSeat} (${name(other)}) had no valid bid (${other.reason}).`;
  }

  if (winner.bid === other.bid) {
    return `Both bids were ${winner.bid}; Seat A wins the tie by fixed priority.`;
  }

  return `Seat ${winnerSeat} (${name(winner)}) wins with ${winner.bid}, the lowest valid bid against ${other.bid}.`;
}

/**
 * Run two playings over one shared order sequence.
 * In playing 2, the bots swap seats; capacity and score reset each playing.
 */
export function runDuel(botAId, botBId, seed) {
  if (typeof botAId !== 'string' || !botAId) {
    throw new TypeError('botAId must be a non-empty string.');
  }
  if (typeof botBId !== 'string' || !botBId) {
    throw new TypeError('botBId must be a non-empty string.');
  }
  if (seed == null) {
    throw new TypeError('A duel seed is required.');
  }

  const normalizedSeed = String(seed);
  const orders = generateOrders(normalizedSeed);
  const moves = [];
  const totals = {
    botA: {
      botId: botAId,
      score: 0,
      ordersWon: 0,
      capacitySpent: 0,
      playings: [],
    },
    botB: {
      botId: botBId,
      score: 0,
      ordersWon: 0,
      capacitySpent: 0,
      playings: [],
    },
  };

  for (const playing of [1, 2]) {
    const botBySeat = {
      A: createBot(
        botForSeat(botAId, botBId, playing, 'A'),
        normalizedSeed,
        playing,
      ),
      B: createBot(
        botForSeat(botAId, botBId, playing, 'B'),
        normalizedSeed,
        playing,
      ),
    };

    const capacity = { A: STARTING_CAPACITY, B: STARTING_CAPACITY };
    const score = { A: 0, B: 0 };
    const ordersWon = { A: 0, B: 0 };
    const capacitySpent = { A: 0, B: 0 };
    const randomBySeat = {
      A: mulberry32(
        hashSeed(
          `${normalizedSeed}|playing:${playing}|seat:A|bot:${randomKey(botBySeat.A.id)}`,
        ),
      ),
      B: mulberry32(
        hashSeed(
          `${normalizedSeed}|playing:${playing}|seat:B|bot:${randomKey(botBySeat.B.id)}`,
        ),
      ),
    };

    for (const order of orders) {
      const visibleState = (seat) => ({
        orderIndex: order.orderIndex,
        ordersLeft: orders.length - order.orderIndex,
        size: order.size,
        ceiling: order.ceiling,
        cost: order.cost,
        capacityLeft: capacity[seat],
        seat,
        playing,
        random: randomBySeat[seat](),
      });

      const rawA = logBid(botBySeat.A.bid(visibleState('A')));
      const rawB = logBid(botBySeat.B.bid(visibleState('B')));

      const resultA = validateBid(rawA, {
        size: order.size,
        ceiling: order.ceiling,
        cost: order.cost,
        capacityLeft: capacity.A,
      });
      const resultB = validateBid(rawB, {
        size: order.size,
        ceiling: order.ceiling,
        cost: order.cost,
        capacityLeft: capacity.B,
      });

      const bidA = rawA;
      const bidB = rawB;
      const seatBids = {
        A: {
          botId: botBySeat.A.id,
          bid: bidA,
          valid: resultA.valid,
          reason: resultA.reason,
        },
        B: {
          botId: botBySeat.B.id,
          bid: bidB,
          valid: resultB.valid,
          reason: resultB.reason,
        },
      };

      let winnerSeat = null;
      if (resultA.valid && resultB.valid) {
        winnerSeat = bidA <= bidB ? 'A' : 'B';
      } else if (resultA.valid) {
        winnerSeat = 'A';
      } else if (resultB.valid) {
        winnerSeat = 'B';
      }

      let profit = 0;
      if (winnerSeat) {
        const winningBid = seatBids[winnerSeat].bid;
        profit = winningBid - order.cost;
        capacity[winnerSeat] -= order.size;
        score[winnerSeat] += profit;
        ordersWon[winnerSeat] += 1;
        capacitySpent[winnerSeat] += order.size;
      }

      const winnerBot = winnerSeat ? seatBids[winnerSeat].botId : null;
      moves.push({
        playing,
        orderIndex: order.orderIndex,
        size: order.size,
        ceiling: order.ceiling,
        cost: order.cost,
        seatBids,
        winnerSeat,
        winnerBot,
        winner: winnerSeat || 'nobody',
        profit,
        capacityAfter: { A: capacity.A, B: capacity.B },
        scoreAfter: { A: score.A, B: score.B },
        why: explanationForMove(seatBids, winnerSeat),
      });
    }

    const botASeat = seatForBotA(playing);
    const botBSeat = botASeat === 'A' ? 'B' : 'A';

    totals.botA.score += score[botASeat];
    totals.botA.ordersWon += ordersWon[botASeat];
    totals.botA.capacitySpent += capacitySpent[botASeat];
    totals.botA.playings.push({
      playing,
      seat: botASeat,
      score: score[botASeat],
      ordersWon: ordersWon[botASeat],
      capacitySpent: capacitySpent[botASeat],
    });

    totals.botB.score += score[botBSeat];
    totals.botB.ordersWon += ordersWon[botBSeat];
    totals.botB.capacitySpent += capacitySpent[botBSeat];
    totals.botB.playings.push({
      playing,
      seat: botBSeat,
      score: score[botBSeat],
      ordersWon: ordersWon[botBSeat],
      capacitySpent: capacitySpent[botBSeat],
    });
  }

  const winner =
    totals.botA.score === totals.botB.score
      ? 'draw'
      : totals.botA.score > totals.botB.score
        ? botAId
        : botBId;

  const log = {
    format: DUEL_FORMAT,
    seed: normalizedSeed,
    botA: botAId,
    botB: botBId,
    tiePriority: 'A',
    orders,
    moves,
    totals,
    winner,
  };

  log.hash = hashDuelLog(log);
  return log;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assert(condition, message) {
  if (!condition) throw new Error(`Invalid duel log: ${message}`);
}

/** Check schema, order sequence, move results, totals, and content hash. */
function validateImportedLog(log) {
  assert(isRecord(log), 'top level must be an object');
  assert(log.format === DUEL_FORMAT, 'unsupported format');
  assert(typeof log.seed === 'string', 'seed must be a string');
  assert(typeof log.botA === 'string' && log.botA.length > 0, 'botA is missing');
  assert(typeof log.botB === 'string' && log.botB.length > 0, 'botB is missing');
  assert(log.tiePriority === 'A', 'tie priority must be Seat A');
  assert(Array.isArray(log.orders) && log.orders.length === ORDER_COUNT, 'expected 30 orders');
  assert(Array.isArray(log.moves) && log.moves.length === ORDER_COUNT * 2, 'expected 60 moves');

  const expectedOrders = generateOrders(log.seed);
  for (let i = 0; i < ORDER_COUNT; i += 1) {
    const order = log.orders[i];
    assert(isRecord(order), `order ${i} must be an object`);
    assert(order.orderIndex === i, `order ${i} has the wrong index`);
    assert(Number.isInteger(order.size) && order.size >= 1 && order.size <= 5, `order ${i} has an invalid size`);
    assert(Number.isInteger(order.ceiling) && order.ceiling >= 8 && order.ceiling <= 28, `order ${i} has an invalid ceiling`);
    assert(order.cost === order.size * COST_PER_UNIT, `order ${i} has an invalid cost`);
    assert(order.size === expectedOrders[i].size && order.ceiling === expectedOrders[i].ceiling,
      `order ${i} does not match the seed`);
  }

  const aggregate = {
    botA: { botId: log.botA, score: 0, ordersWon: 0, capacitySpent: 0, playings: [] },
    botB: { botId: log.botB, score: 0, ordersWon: 0, capacitySpent: 0, playings: [] },
  };

  for (const playing of [1, 2]) {
    let capacity = { A: STARTING_CAPACITY, B: STARTING_CAPACITY };
    let score = { A: 0, B: 0 };
    const ordersWon = { A: 0, B: 0 };
    const capacitySpent = { A: 0, B: 0 };

    for (let orderIndex = 0; orderIndex < ORDER_COUNT; orderIndex += 1) {
      const moveIndex = (playing - 1) * ORDER_COUNT + orderIndex;
      const move = log.moves[moveIndex];
      const order = log.orders[orderIndex];

      assert(isRecord(move), `move ${moveIndex} must be an object`);
      assert(move.playing === playing, `move ${moveIndex} has the wrong playing`);
      assert(move.orderIndex === orderIndex, `move ${moveIndex} has the wrong order index`);
      assert(move.size === order.size, `move ${moveIndex} has the wrong size`);
      assert(move.ceiling === order.ceiling, `move ${moveIndex} has the wrong ceiling`);
      assert(move.cost === order.cost, `move ${moveIndex} has the wrong cost`);
      assert(isRecord(move.seatBids), `move ${moveIndex} is missing seat bids`);

      for (const seat of ['A', 'B']) {
        const entry = move.seatBids[seat];
        const expectedBotId = botForSeat(log.botA, log.botB, playing, seat);
        assert(isRecord(entry), `move ${moveIndex} is missing Seat ${seat} bid`);
        assert(entry.botId === expectedBotId, `move ${moveIndex} has the wrong Seat ${seat} bot`);
        assert(entry.bid === null || typeof entry.bid === 'string' || Number.isFinite(entry.bid), `move ${moveIndex} has a malformed Seat ${seat} bid`);

        const result = validateBid(entry.bid, {
          size: order.size,
          ceiling: order.ceiling,
          cost: order.cost,
          capacityLeft: capacity[seat],
        });

        assert(entry.valid === result.valid, `move ${moveIndex} has incorrect Seat ${seat} validity`);
        assert(entry.reason === result.reason, `move ${moveIndex} has an incorrect Seat ${seat} reason`);
      }

      const a = move.seatBids.A;
      const b = move.seatBids.B;
      let expectedWinnerSeat = null;

      if (a.valid && b.valid) expectedWinnerSeat = a.bid <= b.bid ? 'A' : 'B';
      else if (a.valid) expectedWinnerSeat = 'A';
      else if (b.valid) expectedWinnerSeat = 'B';

      const expectedWinnerBot = expectedWinnerSeat
        ? move.seatBids[expectedWinnerSeat].botId
        : null;
      const expectedProfit = expectedWinnerSeat
        ? move.seatBids[expectedWinnerSeat].bid - order.cost
        : 0;

      assert(move.winnerSeat === expectedWinnerSeat, `move ${moveIndex} has the wrong winner seat`);
      assert(move.winnerBot === expectedWinnerBot, `move ${moveIndex} has the wrong winner bot`);
      assert(move.winner === (expectedWinnerSeat || 'nobody'), `move ${moveIndex} has the wrong winner label`);
      assert(move.profit === expectedProfit, `move ${moveIndex} has the wrong profit`);

      if (expectedWinnerSeat) {
        capacity[expectedWinnerSeat] -= order.size;
        score[expectedWinnerSeat] += expectedProfit;
        ordersWon[expectedWinnerSeat] += 1;
        capacitySpent[expectedWinnerSeat] += order.size;
      }

      assert(isRecord(move.capacityAfter), `move ${moveIndex} is missing capacityAfter`);
      assert(move.capacityAfter.A === capacity.A && move.capacityAfter.B === capacity.B, `move ${moveIndex} has incorrect capacityAfter`);
      assert(isRecord(move.scoreAfter), `move ${moveIndex} is missing scoreAfter`);
      assert(move.scoreAfter.A === score.A && move.scoreAfter.B === score.B, `move ${moveIndex} has incorrect scoreAfter`);
      assert(move.why === explanationForMove(move.seatBids, expectedWinnerSeat), `move ${moveIndex} has an incorrect explanation`);
    }

    const botASeat = seatForBotA(playing);
    const botBSeat = botASeat === 'A' ? 'B' : 'A';

    for (const [key, seat] of [['botA', botASeat], ['botB', botBSeat]]) {
      aggregate[key].score += score[seat];
      aggregate[key].ordersWon += ordersWon[seat];
      aggregate[key].capacitySpent += capacitySpent[seat];
      aggregate[key].playings.push({
        playing,
        seat,
        score: score[seat],
        ordersWon: ordersWon[seat],
        capacitySpent: capacitySpent[seat],
      });
    }
  }

  assert(isRecord(log.totals), 'totals are missing');
  assert(
    stableStringify(log.totals) === stableStringify(aggregate),
    'totals do not match the moves',
  );

  const expectedWinner =
    aggregate.botA.score === aggregate.botB.score
      ? 'draw'
      : aggregate.botA.score > aggregate.botB.score
        ? log.botA
        : log.botB;
  assert(log.winner === expectedWinner, 'overall winner does not match the totals');

  assert(typeof log.hash === 'string', 'hash is missing');
  assert(log.hash === hashDuelLog(log), 'hash check failed');
}

/** Return a portable, pretty-printed JSON representation of a full duel log. */
export function exportDuelLogJson(log) {
  const payload = { ...log, hash: hashDuelLog(log) };
  return JSON.stringify(payload, null, 2);
}

/** Parse and validate a full duel log; throws an Error when invalid. */
export function importDuelLogJson(text) {
  if (typeof text !== 'string') {
    throw new TypeError('Duel log JSON must be supplied as a string.');
  }

  let log;
  try {
    log = JSON.parse(text);
  } catch {
    throw new Error('Duel log JSON could not be parsed.');
  }

  validateImportedLog(log);
  return log;
}
