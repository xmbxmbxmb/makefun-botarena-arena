function definition(id, name, tagline, strategy, params = {}) {
  return Object.freeze({
    id,
    name,
    tagline,
    strategy,
    params: Object.freeze({ ...params }),
  });
}

/** Six selectable bots. */
export const BOTS = Object.freeze({
  sprint: definition(
    'sprint',
    'Sprint',
    'Targets light orders first, with seven points of profit per win.',
    'sprint-efficient',
    { bidMargin: 7, openOrders: 5 },
  ),
  marge: definition(
    'marge',
    'Marge',
    'Protects profit and asks for a healthy margin.',
    'marge',
    { minMargin: 4, share: 0.64, reserveOrders: 2 },
  ),
  taktik: definition(
    'taktik',
    'Taktik',
    'Adjusts its price as the playing runs down.',
    'taktik',
    { baseShare: 0.34, urgencyShare: 0.38 },
  ),
  'zufall-fix': definition(
    'zufall-fix',
    'Zufall-fix',
    'Uses a seeded draw to choose whether and how much to bid.',
    'random',
    { passChance: 0.12 },
  ),
  steady: definition(
    'steady',
    'Steady',
    'Takes workable deals and keeps a middle-of-the-road price.',
    'steady',
    { minMargin: 4, share: 0.48, reserveOrders: 4 },
  ),
  opportunist: definition(
    'opportunist',
    'Opportunist',
    'Waits for premium margins, then bids four below the ceiling.',
    'opportunist',
    { minMargin: 6, ceilingStep: 4, reserveOrders: 2 },
  ),
});

/** Named strategy snapshots for version comparison. */
export const BOT_VERSIONS = Object.freeze({
  'sprint-v1': definition(
    'sprint-v1',
    'Sprint v1',
    'More selective about margin and preserves capacity for longer.',
    'sprint',
    { minMargin: 3, reserveOrders: 4 },
  ),
  'sprint-v2': definition(
    'sprint-v2',
    'Sprint v2',
    'Lower margin threshold; commits capacity sooner.',
    'sprint',
    { minMargin: 2, reserveOrders: 2 },
  ),
  'marge-v1': definition(
    'marge-v1',
    'Marge v1',
    'Keeps a larger share of the available margin.',
    'marge',
    { minMargin: 5, share: 0.78, reserveOrders: 3 },
  ),
  'marge-v2': definition(
    'marge-v2',
    'Marge v2',
    'Accepts more deals and prices closer to the middle.',
    'marge',
    { minMargin: 4, share: 0.64, reserveOrders: 2 },
  ),
  'taktik-v1': definition(
    'taktik-v1',
    'Taktik v1',
    'Starts cautiously and raises bids late in the playing.',
    'taktik',
    { baseShare: 0.22, urgencyShare: 0.32 },
  ),
  'taktik-v2': definition(
    'taktik-v2',
    'Taktik v2',
    'Uses a higher starting price and reacts more strongly to urgency.',
    'taktik',
    { baseShare: 0.34, urgencyShare: 0.38 },
  ),
});

function pass() {
  return null;
}

function availableMargin(state) {
  return state.ceiling - state.cost;
}

function capacityIsScarce(state, reserveOrders) {
  return state.capacityLeft <= state.size && state.ordersLeft > reserveOrders;
}

function legalBid(state, desiredBid) {
  const lowest = state.cost + 1;
  const highest = state.ceiling;

  if (
    !Number.isInteger(state.size) ||
    state.size < 1 ||
    !Number.isInteger(state.cost) ||
    !Number.isInteger(state.ceiling) ||
    !Number.isFinite(state.capacityLeft) ||
    state.capacityLeft < state.size ||
    highest < lowest
  ) {
    return null;
  }

  const clamped = Math.max(lowest, Math.min(highest, Math.round(desiredBid)));
  return Number.isInteger(clamped) ? clamped : null;
}

function bidFor(strategy, params, state) {
  const margin = availableMargin(state);

  if (
    state.capacityLeft < state.size ||
    !Number.isInteger(state.ceiling) ||
    !Number.isInteger(state.cost) ||
    margin < 1
  ) {
    return pass();
  }

  if (strategy === 'sprint-efficient') {
    if (state.size > 1 && state.ordersLeft > params.openOrders) return pass();
    if (margin < params.bidMargin) return pass();
    return legalBid(state, state.cost + params.bidMargin);
  }

  if (strategy === 'sprint') {
    if (margin < params.minMargin) return pass();
    if (capacityIsScarce(state, params.reserveOrders)) return pass();
    return legalBid(state, state.cost + 1);
  }

  if (strategy === 'marge') {
    if (margin < params.minMargin) return pass();
    if (capacityIsScarce(state, params.reserveOrders)) return pass();
    return legalBid(state, state.cost + margin * params.share);
  }

  if (strategy === 'taktik') {
    const progress =
      state.ordersLeft <= 1
        ? 1
        : state.orderIndex / Math.max(1, state.orderIndex + state.ordersLeft - 1);
    const scarce = capacityIsScarce(state, 2);

    if (scarce && state.ordersLeft > 2 && margin < 7) return pass();

    const share = Math.min(
      0.92,
      params.baseShare + params.urgencyShare * progress,
    );
    const smallAdjustment = state.random < 0.33 ? 0 : state.random < 0.67 ? 1 : 2;
    return legalBid(state, state.cost + margin * share + smallAdjustment);
  }

  if (strategy === 'random') {
    const random = Number.isFinite(state.random)
      ? Math.max(0, Math.min(0.999999999, state.random))
      : 0.5;
    const scarce = capacityIsScarce(state, 4);

    if (margin < 2 || (scarce && random < 0.65)) return pass();
    if (random < params.passChance) return pass();

    const bidRandom = (random - params.passChance) / (1 - params.passChance);
    return legalBid(state, state.cost + 1 + bidRandom * Math.max(0, margin - 1));
  }

  if (strategy === 'steady') {
    if (margin < params.minMargin) return pass();
    if (capacityIsScarce(state, params.reserveOrders)) return pass();
    return legalBid(state, state.cost + margin * params.share);
  }

  if (strategy === 'opportunist') {
    if (margin < params.minMargin) return pass();
    if (capacityIsScarce(state, params.reserveOrders)) return pass();
    return legalBid(state, state.ceiling - params.ceilingStep);
  }

  throw new Error(`Unknown bot strategy: ${strategy}`);
}

/**
 * Create a deterministic bot instance.
 * The engine supplies a seeded random value in each visible state.
 */
export function createBot(botId, duelSeed, playing) {
  const config = BOTS[botId] || BOT_VERSIONS[botId];

  if (!config) {
    throw new Error(`Unknown bot id: ${botId}`);
  }

  return {
    id: config.id,
    name: config.name,
    tagline: config.tagline,
    bid(visibleState) {
      return bidFor(config.strategy, config.params, visibleState);
    },
  };
}

/** Selectable bots as a list, in registry order (arena pickers, leaderboard). */
export const BOT_LIST = Object.freeze(Object.values(BOTS));

/** Version snapshots as a list, each with its base bot id (taktik-v2 -> taktik). */
export const VERSION_LIST = Object.freeze(
  Object.values(BOT_VERSIONS).map((v) => ({ ...v, baseId: v.id.replace(/-v\d+$/, '') })),
);

/** Display name for any bot or version id; falls back to the id itself. */
export function botName(botId) {
  return (BOTS[botId] || BOT_VERSIONS[botId] || {}).name || botId;
}

/** Tagline for any bot or version id, for picker cards. */
export function botTagline(botId) {
  return (BOTS[botId] || BOT_VERSIONS[botId] || {}).tagline || '';
}
// Revision alpha for makefun-botarena-arena. Keep everything else unchanged.
// Revision alpha for makefun-botarena-arena.
// Revision beta for makefun-botarena-arena. Keep everything else unchanged.
// Revision beta for makefun-botarena-arena.
