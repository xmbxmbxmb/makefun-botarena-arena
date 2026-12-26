import {
  COST_PER_UNIT,
  ORDER_COUNT,
  STARTING_CAPACITY,
  exportDuelLogJson,
  importDuelLogJson,
  runDuel,
} from './duel-engine.js';
import { BOT_LIST, VERSION_LIST } from './bots.js';
import { compareBotVersions, runLeaderboardRoundRobin } from './leaderboard.js';

const app = document.querySelector('#app');
const screens = new Map([
  ['arena', 'Arena'],
  ['replay', 'Replay'],
  ['leaderboard', 'Leaderboard'],
  ['versions', 'Versions'],
  ['developer', 'Developer'],
]);

const DEFAULT_SEED = 'arena-7';
const LAST_MOVE = ORDER_COUNT * 2 - 1;
const PLAY_MS = 900;
const LEAGUE_SEEDS = 4;
const COMPARISON_SEEDS = 8;
const TOP_CHANGES = 8;

const bots = new Map([...BOT_LIST, ...VERSION_LIST].map(bot => [bot.id, bot]));
const versions = new Map(VERSION_LIST.map(version => [version.id, version]));
const seats = ['A', 'B'];

const query = new URLSearchParams(window.location.search);
const shot = query.get('shot');
const initialScreen = screens.has(shot) ? shot : 'arena';
const initialSeed = query.get('seed') ?? DEFAULT_SEED;
const initialA = knownId(bots, query.get('a'), 'marge');
const initialB = knownId(bots, query.get('b'), 'taktik');

const state = {
  screen: initialScreen,
  duel: runDuel(initialA, initialB, initialSeed),
  duelDraft: { a: initialA, b: initialB, seed: initialSeed },
  duelSource: 'seed',
  duelError: '',
  step: initialStep(query.get('step'), initialScreen === 'replay' ? 44 : 20),
  timer: null,
  leagueDraft: { seed: initialSeed },
  league: null,
  versionDraft: {
    x: knownId(versions, query.get('x'), 'taktik-v1'),
    y: knownId(versions, query.get('y'), 'taktik-v2'),
    seed: initialSeed,
  },
  comparison: null,
  developer: {
    importText: '',
    importStatus: null,
    exportStatus: null,
    reading: false,
    readId: 0,
  },
};

const BOT_EXAMPLE = `// visibleState (before the bids):
// orderIndex: 0-based within this playing
// ordersLeft: remaining orders, including this one
// size, ceiling, cost: order facts; cost = ${COST_PER_UNIT} * size
// capacityLeft: your remaining capacity
// seat: 'A' or 'B'; playing: 1 or 2
// random: seeded number in [0, 1) for this bot and move
function bid(visibleState) {
  const { size, ceiling, cost, capacityLeft } = visibleState;
  if (capacityLeft < size || ceiling <= cost) return null;
  return Math.min(ceiling, cost + 2);
}`;

function knownId(catalog, id, fallback) {
  return catalog.has(id) ? id : fallback;
}

function clampStep(step) {
  return Math.max(0, Math.min(LAST_MOVE, step));
}

function initialStep(text, fallback) {
  if (text === null || !/^[+-]?\d+$/.test(text)) return fallback;
  return clampStep(Number(text));
}

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, char => entities[char]);
}

function nameOf(id) {
  // Imported logs may reference bots that are not installed in this build.
  return bots.get(id)?.name ?? id;
}

function seedLabel(seed) {
  return seed === '' ? '(empty seed)' : seed;
}

function signed(number, decimals = 0) {
  const value = Number(number.toFixed(decimals));
  return `${value > 0 ? '+' : ''}${value.toFixed(decimals)}`;
}

function signClass(number) {
  return number > 0 ? 'pos' : number < 0 ? 'neg' : 'muted';
}

function bidText(bid) {
  return bid == null ? 'PASS' : escapeHtml(bid);
}

function focusId(id) {
  document.getElementById(id)?.focus();
}

function renderHeader() {
  const { seed, hash } = state.duel;
  const tabs = [...screens].map(([id, label]) => `
    <button type="button" id="nav-${id}" data-screen="${id}"
      ${id === state.screen ? 'class="active" aria-current="page"' : ''}>
      ${label}
    </button>
  `).join('');

  return `
    <header>
      <div class="topbar">
        <div>
          <h1 class="logo">Bot<span class="arena">Arena</span></h1>
          <div class="tagline">Sealed-bid delivery duels</div>
        </div>
        <div class="seedchip" aria-label="Current duel">
          <div class="k">Duel seed / log hash</div>
          <div class="v">
            <span class="chip-seed" title="${escapeHtml(seedLabel(seed))}">
              ${escapeHtml(seedLabel(seed))}
            </span>
            <b>${escapeHtml(hash)}</b>
          </div>
        </div>
      </div>
      <nav class="tabs" aria-label="Screens">${tabs}</nav>
      <div class="rules-strip" aria-label="Duel rules">
        <span><b>${ORDER_COUNT} orders</b> &middot; size 1&ndash;5 &middot; ceiling 8&ndash;28</span>
        <span>Cost <b>${COST_PER_UNIT}/unit</b> &middot; ${STARTING_CAPACITY} capacity each playing</span>
        <span><b>Lowest valid bid</b> wins</span>
        <span><b>Seat A</b> wins ties</span>
        <span>No valid bid &rarr; nobody</span>
        <span>Seats swap in playing 2</span>
      </div>
    </header>
  `;
}

function renderSeedInput(form, seed, label = 'Seed') {
  return `
    <div class="grow">
      <label for="${form}-seed">${label}</label>
      <input id="${form}-seed" name="seed" type="text"
        autocomplete="off" spellcheck="false" value="${escapeHtml(seed)}">
    </div>
  `;
}

function renderOption(bot, selected) {
  return `<option value="${escapeHtml(bot.id)}"${bot.id === selected ? ' selected' : ''}>
    ${escapeHtml(bot.name)}
  </option>`;
}

function renderBotSelect(id, name, label, selected, includeVersions) {
  const builtIns = BOT_LIST.map(bot => renderOption(bot, selected)).join('');
  const saved = includeVersions
    ? VERSION_LIST
    : VERSION_LIST.filter(version => version.id === selected);
  const versionOptions = saved.length
    ? `<optgroup label="Version snapshots">
        ${saved.map(version => renderOption(version, selected)).join('')}
      </optgroup>`
    : '';
  const missing = bots.has(selected)
    ? ''
    : renderOption({ id: selected, name: `${selected} (not installed)` }, selected);

  return `
    <div>
      <label for="${id}">${label}</label>
      <select id="${id}" name="${name}">${builtIns}${versionOptions}${missing}</select>
    </div>
  `;
}

function renderDuelForm(replay) {
  const { a, b, seed } = state.duelDraft;
  return `
    <form class="controls" data-form="duel" aria-label="${replay ? 'Open replay' : 'New duel'}">
      ${renderBotSelect('duel-a', 'a', 'Bot A (first playing)', a, replay)}
      ${renderBotSelect('duel-b', 'b', 'Bot B (first playing)', b, replay)}
      ${renderSeedInput('duel', seed)}
      <button id="run-duel" type="submit" class="${replay ? 'teal' : 'primary'}">
        ${replay ? 'Open replay' : 'New duel'}
      </button>
    </form>
    ${state.duelError ? `
      <p id="duel-error" class="status-line err" role="alert" tabindex="-1">
        ${escapeHtml(state.duelError)}
      </p>` : ''}
  `;
}

function renderTransport(autoplay) {
  return `
    <div class="duel-transport" aria-label="Duel transport">
      <div class="transport">
        <button type="button" data-action="restart" title="Restart"
          aria-label="Restart">&#x21BA;</button>
        <button type="button" data-action="back" title="Previous move"
          aria-label="Previous move">&#x2190;</button>
        ${autoplay ? `
          <button type="button" id="play-duel" data-action="play" class="primary">
            &#x25B6; Play
          </button>` : ''}
        <button type="button" data-action="next" title="Next move"
          aria-label="Next move">&#x2192;</button>
        <span id="move-position" class="step-label"></span>
      </div>
      <input id="move-slider" type="range" min="0" max="${LAST_MOVE}" step="1"
        value="${state.step}" aria-label="Duel move">
    </div>
  `;
}

function duelScoreAt(duel, move, seat) {
  if (move.playing === 1) return move.scoreAfter[seat];

  // Scores reset at the swap. The same entrant occupied the other seat in P1.
  const priorSeat = seat === 'A' ? 'B' : 'A';
  return duel.moves[ORDER_COUNT - 1].scoreAfter[priorSeat] + move.scoreAfter[seat];
}

function renderSeat(duel, move, seat) {
  const entry = move.seatBids[seat];
  const label = escapeHtml(nameOf(entry.botId));
  const tagline = escapeHtml(bots.get(entry.botId)?.tagline ?? 'Imported bot');
  const isPass = entry.bid == null;
  const won = move.winnerSeat === seat;
  const capacity = move.capacityAfter[seat];
  const fill = 100 * capacity / STARTING_CAPACITY;
  const reason = escapeHtml(entry.reason);
  const validity = entry.valid
    ? `<span class="ok">${reason}</span>`
    : `<span class="bad">${isPass ? 'No bid' : 'Invalid'}</span> &middot; ${reason}`;

  return `
    <article class="bot-card seat-${seat.toLowerCase()}${won ? ' winner' : ''}">
      <div class="seat-tag">Seat ${seat}</div>
      ${won ? '<div class="winner-badge">Order won</div>' : ''}
      <h3 class="bot-name">${label}</h3>
      <div class="bot-tag">${tagline}</div>
      <div class="bid-row">
        <span class="bid-label">Bid</span>
        <span class="bid-value${isPass ? ' pass' : ''}">${bidText(entry.bid)}</span>
      </div>
      <div class="bid-note">${validity}</div>
      <div class="meters">
        <div class="meter">
          <div class="meter-head">
            <span>Capacity left</span><b>${capacity}/${STARTING_CAPACITY}</b>
          </div>
          <div class="bar" role="meter" aria-label="Seat ${seat} capacity left"
            aria-valuemin="0" aria-valuemax="${STARTING_CAPACITY}" aria-valuenow="${capacity}">
            <div style="width:${fill}%"></div>
          </div>
        </div>
        <div class="score-pair">
          <div><span>This playing</span><b class="score-big">${move.scoreAfter[seat]}</b></div>
          <div><span>Duel so far</span><b class="score-big">${duelScoreAt(duel, move, seat)}</b></div>
        </div>
      </div>
    </article>
  `;
}

function renderOrder(move) {
  return `
    <article class="order-card" aria-label="Current order">
      <div class="order-kicker">Playing ${move.playing} &middot; Order ${move.orderIndex + 1}</div>
      <div class="order-size">${move.size}<small> ${move.size === 1 ? 'unit' : 'units'}</small></div>
      <div class="order-facts">
        <div class="fact"><div class="k">Ceiling</div><div class="v">${move.ceiling}</div></div>
        <div class="fact"><div class="k">Cost</div><div class="v">${move.cost}</div></div>
      </div>
    </article>
  `;
}

function renderVerdict(move) {
  const headline = move.winnerSeat
    ? `Seat ${move.winnerSeat} wins &middot; +${move.profit} profit`
    : 'Nobody wins &middot; 0 profit';

  return `<strong>${headline}</strong><span class="why">${escapeHtml(move.why)}</span>`;
}

function renderFinalResult(duel) {
  const a = duel.totals.botA.score;
  const b = duel.totals.botB.score;
  const result = a === b ? 'Draw' : `${escapeHtml(nameOf(duel.winner))} wins`;

  return `
    <div id="duel-finish" class="finish-banner" hidden>
      <strong>Final result: ${result}</strong>
      <span>Bot A: ${escapeHtml(nameOf(duel.botA))} <b>${a}</b></span>
      <span>Bot B: ${escapeHtml(nameOf(duel.botB))} <b>${b}</b></span>
    </div>
  `;
}

function renderTimeline() {
  const rows = [1, 2].map(playing => {
    const rowStart = (playing - 1) * ORDER_COUNT;
    const buttons = Array.from({ length: ORDER_COUNT }, (_, index) => `
      <button type="button" class="tl-cell" data-move="${rowStart + index}">
        ${index + 1}
      </button>
    `).join('');

    return `
      <div class="timeline-line" role="group" aria-label="Playing ${playing}">
        <span class="timeline-label" aria-hidden="true">P${playing}</span>
        <div class="timeline-scroll"><div class="tl-row">${buttons}</div></div>
      </div>
    `;
  }).join('');

  return `
    <section class="timeline" aria-label="Order timeline">
      <div class="tl-head">
        <span>Order timeline</span>
        <span><b class="key-a">Seat A</b> &middot; <b class="key-b">Seat B</b> &middot; Nobody</span>
      </div>
      ${rows}
    </section>
  `;
}

function renderDuelBoard() {
  return `
    <div id="move-stage" class="stage"></div>
    <div id="move-verdict" class="verdict" role="status" aria-atomic="true"></div>
    ${renderFinalResult(state.duel)}
    ${renderTimeline()}
  `;
}

function renderArena() {
  return `
    <main class="duel-screen" aria-labelledby="screen-heading">
      <h2 class="screen-title" id="screen-heading" tabindex="-1">Arena</h2>
      ${renderDuelForm(false)}
      ${renderTransport(true)}
      ${renderDuelBoard()}
    </main>
  `;
}

function renderReplay() {
  const { seed, hash } = state.duel;
  return `
    <main class="duel-screen replay-screen" aria-labelledby="screen-heading">
      <section class="replay-hero" aria-labelledby="screen-heading">
        <div class="note">
          <h2 class="screen-title" id="screen-heading" tabindex="-1">Replay</h2>
          ${state.duelSource === 'import' ? 'Validated JSON log' : 'Generated from seed'}
        </div>
        <div class="replay-seed">
          <div class="k">Seed</div>
          <div class="big" title="${escapeHtml(seedLabel(seed))}">${escapeHtml(seedLabel(seed))}</div>
        </div>
        <div>
          <div class="k">Duel log hash</div>
          <div class="big hash">${escapeHtml(hash)}</div>
        </div>
      </section>
      ${renderDuelForm(true)}
      ${renderTransport(false)}
      ${renderDuelBoard()}
    </main>
  `;
}

function runLeague() {
  const { duelCount, table } = runLeaderboardRoundRobin(state.leagueDraft.seed, LEAGUE_SEEDS);
  // The UI only needs aggregates, not all of the underlying duel logs.
  state.league = { seed: state.leagueDraft.seed, duelCount, table };
}

function renderLeagueRow(row) {
  return `
    <tr${row.rank === 1 ? ' class="leader"' : ''}>
      <td class="rank num">${row.rank}</td>
      <td><strong>${escapeHtml(row.name)}</strong><span class="row-note">${escapeHtml(row.tagline)}</span></td>
      <td class="num">${row.played}</td>
      <td class="num">${row.wins}</td>
      <td class="num">${row.draws}</td>
      <td class="num">${row.losses}</td>
      <td class="num pts">${row.leaguePoints}</td>
      <td class="num">${row.averageScore.toFixed(1)}</td>
      <td class="num ${signClass(row.averageMargin)}">${signed(row.averageMargin, 1)}</td>
      <td class="num">${row.ordersWon}</td>
    </tr>
  `;
}

function renderLeaderboard() {
  const { seed, duelCount, table } = state.league;
  return `
    <main class="stats-screen" aria-labelledby="screen-heading">
      <h2 class="screen-title" id="screen-heading" tabindex="-1">Leaderboard</h2>
      <p class="screen-sub">
        <strong>${duelCount} duels</strong> &middot; Each pair in both seat orders
        &middot; ${LEAGUE_SEEDS} seeds per pairing and seat order
        &middot; Base seed: <b>${escapeHtml(seedLabel(seed))}</b>
      </p>
      <form class="controls stats-controls" data-form="league" aria-label="Configure round-robin">
        ${renderSeedInput('league', state.leagueDraft.seed, 'Base seed')}
        <button class="primary" id="run-league" type="submit">Run round-robin</button>
      </form>
      <div class="table-wrap">
        <table aria-label="Round-robin standings">
          <thead><tr>
            <th scope="col" class="num">Rank</th><th scope="col">Bot</th>
            <th scope="col" class="num">Played</th>
            <th scope="col" class="num" title="Wins">W</th>
            <th scope="col" class="num" title="Draws">D</th>
            <th scope="col" class="num" title="Losses">L</th>
            <th scope="col" class="num">League pts</th>
            <th scope="col" class="num">Avg score</th>
            <th scope="col" class="num">Avg margin</th>
            <th scope="col" class="num">Orders won</th>
          </tr></thead>
          <tbody>${table.map(renderLeagueRow).join('')}</tbody>
        </table>
      </div>
      <p class="small muted points-note">League points: 3 per win, 1 per draw.</p>
      <aside class="dev-strip" aria-label="Developer tools">
        <span class="small muted"><code>bid(visibleState)</code> &rarr; integer bid or <code>null</code></span>
        <button type="button" data-action="jump-export">Export JSON</button>
        <button type="button" data-action="jump-import">Import JSON</button>
      </aside>
    </main>
  `;
}

function runComparison() {
  const { x, y, seed } = state.versionDraft;
  state.comparison = compareBotVersions(x, y, seed, COMPARISON_SEEDS);
}

function renderVersionSelect(side, id) {
  return `
    <div>
      <label for="version-${side}">Version ${side.toUpperCase()}</label>
      <select id="version-${side}" name="${side}">
        ${VERSION_LIST.map(version => renderOption(version, id)).join('')}
      </select>
    </div>
  `;
}

function renderVersionCard(side, versionName, total, wins, duelCount) {
  return `
    <div class="version-card ${side}">
      <div class="vname">${escapeHtml(versionName)}</div>
      <div class="vtotal">${total}</div>
      <div class="small muted">${wins} wins / ${duelCount} duels</div>
    </div>
  `;
}

function renderOpponentRow(row) {
  return `
    <tr>
      <td>${escapeHtml(row.opponentName)}</td>
      <td class="num">${row.seeds}</td>
      <td class="num">${row.scoreX} <span class="muted">(${row.opponentVsX})</span></td>
      <td class="num">${row.scoreY} <span class="muted">(${row.opponentVsY})</span></td>
      <td class="num ${signClass(row.difference)}">${signed(row.difference)}</td>
    </tr>
  `;
}

function renderChangedOrder(row) {
  const seed = escapeHtml(row.seed);
  return `
    <tr>
      <td>${escapeHtml(row.opponentName)} <span class="table-seed" title="${seed}">${seed}</span></td>
      <td>P${row.playing} / ${row.orderIndex + 1}</td>
      <td class="num">${row.size} / ${row.ceiling} / ${row.cost}</td>
      <td class="num">${bidText(row.bidX)} / <span class="${row.wonX ? 'pos' : 'muted'}">${row.profitX}</span></td>
      <td class="num">${bidText(row.bidY)} / <span class="${row.wonY ? 'pos' : 'muted'}">${row.profitY}</span></td>
      <td class="num ${signClass(row.profitDifference)}">${signed(row.profitDifference)}</td>
    </tr>
  `;
}

function renderVersionResults(result) {
  const changed = [...result.changedOrders]
    .sort((a, b) => Math.abs(b.profitDifference) - Math.abs(a.profitDifference))
    .slice(0, TOP_CHANGES);

  return `
    <div class="vs-grid" aria-label="Comparison totals">
      ${renderVersionCard('x', result.versionXName, result.totalX, result.winsX, result.duelCount)}
      <div class="delta-card">
        <div class="small muted">Score difference (Y &minus; X)</div>
        <div class="delta ${signClass(result.difference)}">${signed(result.difference)}</div>
      </div>
      ${renderVersionCard('y', result.versionYName, result.totalY, result.winsY, result.duelCount)}
    </div>
    <div class="two-col comparison-results">
      <section>
        <h3 class="section-title">By opponent</h3>
        <p class="small muted section-note">Score totals (opponent total in parentheses).</p>
        <div class="table-wrap">
          <table class="opponent-table" aria-label="Version totals by opponent">
            <thead><tr>
              <th scope="col">Opponent</th><th scope="col" class="num">Seeds</th>
              <th scope="col" class="num">X</th><th scope="col" class="num">Y</th>
              <th scope="col" class="num">&Delta;</th>
            </tr></thead>
            <tbody>${result.perOpponent.map(renderOpponentRow).join('')}</tbody>
          </table>
        </div>
      </section>
      <section>
        <h3 class="section-title">Changed orders <span class="muted">(${result.changedOrders.length})</span></h3>
        <p class="small muted section-note">${changed.length
          ? `Top ${changed.length} by absolute profit difference.`
          : 'No bids, win outcomes, or profits differed.'}</p>
        ${changed.length ? `
          <div class="table-wrap">
            <table class="change-table" aria-label="Orders with the largest profit changes">
              <thead><tr>
                <th scope="col">Opponent / seed</th><th scope="col">Playing / order</th>
                <th scope="col" class="num">Size / cap / cost</th>
                <th scope="col" class="num">X bid / profit</th>
                <th scope="col" class="num">Y bid / profit</th>
                <th scope="col" class="num">&Delta;</th>
              </tr></thead>
              <tbody>${changed.map(renderChangedOrder).join('')}</tbody>
            </table>
          </div>` : ''}
      </section>
    </div>
  `;
}

function renderVersions() {
  const { x, y, seed } = state.versionDraft;
  const result = state.comparison;

  return `
    <main class="stats-screen version-screen" aria-labelledby="screen-heading">
      <h2 class="screen-title" id="screen-heading" tabindex="-1">Versions</h2>
      <p class="screen-sub">
        Same ${result.perOpponent.length} opponents and ${COMPARISON_SEEDS} seeds per opponent
        &middot; ${result.duelCount} duels per version
        &middot; Base seed: <b>${escapeHtml(seedLabel(result.baseSeed))}</b>
      </p>
      <form class="controls stats-controls" data-form="versions" aria-label="Configure comparison">
        ${renderVersionSelect('x', x)}
        ${renderVersionSelect('y', y)}
        ${renderSeedInput('versions', seed, 'Base seed')}
        <button id="run-versions" class="teal" type="submit">Run comparison</button>
      </form>
      ${renderVersionResults(result)}
    </main>
  `;
}

function renderDeveloper() {
  return `
    <main aria-labelledby="screen-heading">
      <h2 class="screen-title" id="screen-heading" tabindex="-1">Developer</h2>
      <div class="dev-grid">
        <section aria-labelledby="interface-heading">
          <h3 class="section-title" id="interface-heading">Bot interface</h3>
          <pre class="code"><code>${escapeHtml(BOT_EXAMPLE)}</code></pre>
          <p>
            Return an integer with <code>cost &lt; bid &lt;= ceiling</code> and enough capacity
            for <code>size</code>, or return <code>null</code> to pass.
            Use <code>visibleState.random</code> rather than <code>Math.random()</code>.
          </p>
          <h3 class="section-title">Add a bot</h3>
          <p>
            In <code>bots.js</code>, add a <code>definition(id, name, tagline, strategy, params)</code>
            entry to <code>BOTS</code>. Reuse a strategy or add a branch in <code>bidFor</code>.
            Keep the ID unique. The arena and leaderboard pick up the new entry from
            <code>BOT_LIST</code>; version snapshots live in <code>BOT_VERSIONS</code>.
          </p>
        </section>
        <section aria-labelledby="json-heading">
          <h3 class="section-title" id="json-heading">Duel log JSON</h3>
          <label for="export-log">Export current duel</label>
          <textarea id="export-log" class="logbox" readonly spellcheck="false"></textarea>
          <div class="transport">
            <button type="button" data-action="download">Download JSON</button>
            <button type="button" data-action="copy">Copy JSON</button>
          </div>
          <div id="export-status" class="status-line" role="status"></div>

          <label for="import-log">Import duel log</label>
          <textarea id="import-log" class="logbox" spellcheck="false"></textarea>
          <div class="import-actions">
            <div>
              <label for="log-file">Or choose a JSON file</label>
              <input id="log-file" type="file" accept=".json,application/json">
            </div>
            <button type="button" id="import-duel" data-action="import" class="teal">
              Import &amp; open Replay
            </button>
          </div>
          <div id="import-status" class="status-line" role="status"></div>
        </section>
      </div>
    </main>
  `;
}

const renderers = {
  arena: renderArena,
  replay: renderReplay,
  leaderboard: renderLeaderboard,
  versions: renderVersions,
  developer: renderDeveloper,
};

function render() {
  app.innerHTML = `${renderHeader()}${renderers[state.screen]()}`;
  if (state.screen === 'arena' || state.screen === 'replay') updateDuelView();
  if (state.screen === 'developer') {
    app.querySelector('#export-log').value = exportDuelLogJson(state.duel);
    app.querySelector('#import-log').value = state.developer.importText;
    updateDeveloperStatus();
  }
}

function openScreen(screen, focus = '') {
  stopPlaying();
  state.screen = screen;
  if (screen === 'leaderboard' && !state.league) runLeague();
  if (screen === 'versions' && !state.comparison) runComparison();
  render();
  if (focus) focusId(focus);
}

function updateDuelView() {
  const slider = app.querySelector('#move-slider');
  if (!slider) return;

  const { duel, step } = state;
  const move = duel.moves[step];
  const position = `Move ${step + 1} / ${duel.moves.length}`;
  const detail = `Playing ${move.playing}, order ${move.orderIndex + 1}`;

  // Keep the transport and timeline nodes mounted so scrubbing and focus are stable.
  slider.value = step;
  slider.setAttribute('aria-valuetext', `${position}; ${detail}`);
  app.querySelector('#move-position').textContent = `${position} · ${detail}`;
  app.querySelector('[data-action="back"]').disabled = step === 0;
  app.querySelector('[data-action="next"]').disabled = step === LAST_MOVE;
  app.querySelector('#move-stage').innerHTML = [
    renderSeat(duel, move, seats[0]),
    renderOrder(move),
    renderSeat(duel, move, seats[1]),
  ].join('');
  app.querySelector('#move-verdict').innerHTML = renderVerdict(move);

  const finalResult = app.querySelector('#duel-finish');
  if (finalResult) finalResult.hidden = step !== LAST_MOVE;

  const play = app.querySelector('#play-duel');
  if (play) {
    play.innerHTML = state.timer === null ? '&#x25B6; Play' : '&#x23F8; Pause';
    play.setAttribute('aria-pressed', String(state.timer !== null));
  }

  for (const cell of app.querySelectorAll('.tl-cell')) {
    const index = Number(cell.dataset.move);
    const item = duel.moves[index];
    const future = index > step;
    const current = index === step;
    const outcome = item.winnerSeat ? `Seat ${item.winnerSeat} won` : 'Nobody won';
    const cls = item.winnerSeat ? `won-${item.winnerSeat.toLowerCase()}` : 'nobody';
    const description = `Playing ${item.playing}, order ${item.orderIndex + 1}: ${
      future ? 'not yet viewed' : outcome
    }`;
    cell.className = `tl-cell ${future ? 'future' : cls}${current ? ' current' : ''}`;
    cell.title = description;
    cell.setAttribute('aria-label', description);
    if (current) cell.setAttribute('aria-current', 'step');
    else cell.removeAttribute('aria-current');
  }
}

function stopPlaying() {
  if (state.timer === null) return;
  window.clearInterval(state.timer);
  state.timer = null;
}

function seek(step) {
  stopPlaying();
  state.step = clampStep(step);
  updateDuelView();
}

function togglePlay() {
  if (state.timer !== null) {
    stopPlaying();
  } else {
    if (state.step === LAST_MOVE) state.step = 0;
    state.timer = window.setInterval(() => {
      state.step = clampStep(state.step + 1);
      if (state.step === LAST_MOVE) stopPlaying();
      updateDuelView();
    }, PLAY_MS);
  }
  updateDuelView();
}

function setDuel(log, source) {
  stopPlaying();
  state.duel = log;
  state.duelSource = source;
  state.duelDraft = { a: log.botA, b: log.botB, seed: log.seed };
  state.duelError = '';
  state.step = 0;
  state.developer.exportStatus = null;
}

function openSeedDuel() {
  stopPlaying();
  const { a, b, seed } = state.duelDraft;
  try {
    if (!bots.has(a) || !bots.has(b)) {
      throw new Error('Choose two installed bots to regenerate a duel from seed.');
    }
    setDuel(runDuel(a, b, seed), 'seed');
    render();
    focusId(state.screen === 'arena' ? 'play-duel' : 'move-slider');
  } catch (error) {
    state.duelError = error.message;
    render();
    focusId('duel-error');
  }
}

function updateDeveloperStatus() {
  if (state.screen !== 'developer') return;

  for (const kind of ['import', 'export']) {
    const node = app.querySelector(`#${kind}-status`);
    const status = state.developer[`${kind}Status`];
    node.className = `status-line${status?.tone ? ` ${status.tone}` : ''}`;
    node.textContent = status?.text ?? '';
  }
  app.querySelector('#import-duel').disabled = state.developer.reading;
}

function setStatus(kind, tone, text) {
  state.developer[`${kind}Status`] = { tone, text };
  updateDeveloperStatus();
}

function downloadLog() {
  const json = app.querySelector('#export-log').value;
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `botarena-${state.duel.hash}.json`;
  link.hidden = true;
  app.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus('export', 'ok', 'JSON download requested.');
}

async function copyLog() {
  const box = app.querySelector('#export-log');
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(box.value);
      if (box.isConnected) setStatus('export', 'ok', 'JSON copied.');
      return;
    }
  } catch {
    // Some local browser contexts deny Clipboard API access.
  }

  if (!box.isConnected) return;
  box.focus();
  box.select();
  try {
    if (document.execCommand('copy')) {
      setStatus('export', 'ok', 'JSON copied.');
      return;
    }
  } catch {
    // Leave the text selected for a manual copy.
  }
  setStatus('export', 'err', 'Automatic copy was blocked. The JSON is selected.');
}

async function readLogFile(input) {
  const file = input.files?.[0];
  if (!file) return;
  input.value = '';

  const dev = state.developer;
  const readId = ++dev.readId;
  dev.reading = true;
  setStatus('import', '', `Reading ${file.name}…`);

  try {
    const text = await file.text();
    if (readId !== dev.readId) return;
    dev.importText = text;
    dev.reading = false;
    const box = app.querySelector('#import-log');
    if (box) box.value = text;
    setStatus('import', 'ok', 'File loaded. Import to validate and open the replay.');
  } catch {
    if (readId !== dev.readId) return;
    dev.reading = false;
    setStatus('import', 'err', 'Could not read that file.');
  }
}

function openImportedLog() {
  if (state.developer.reading) return;
  let log;
  try {
    log = importDuelLogJson(state.developer.importText);
  } catch (error) {
    setStatus('import', 'err', error.message);
    return;
  }

  setDuel(log, 'import');
  setStatus('import', 'ok', `Validated ${log.hash} and opened it in Replay.`);
  openScreen('replay', 'screen-heading');
}

function updateDraft(input) {
  switch (input.form?.dataset.form) {
    case 'duel':
      if (['a', 'b', 'seed'].includes(input.name)) state.duelDraft[input.name] = input.value;
      break;
    case 'league':
      if (input.name === 'seed') state.leagueDraft.seed = input.value;
      break;
    case 'versions':
      if (['x', 'y', 'seed'].includes(input.name)) state.versionDraft[input.name] = input.value;
      break;
  }
}

app.addEventListener('input', event => {
  const input = event.target;
  if (input.id === 'move-slider') {
    seek(Number(input.value));
  } else if (input.id === 'import-log') {
    const dev = state.developer;
    dev.importText = input.value;
    dev.readId += 1;
    dev.reading = false;
    setStatus('import', '', '');
  } else {
    updateDraft(input);
  }
});

app.addEventListener('change', event => {
  if (event.target.id === 'log-file') void readLogFile(event.target);
  else updateDraft(event.target);
});

app.addEventListener('submit', event => {
  const form = event.target;
  if (!form.dataset.form) return;
  event.preventDefault();

  // FormData also captures autofill or edits that did not dispatch an input event.
  const values = new FormData(form);
  switch (form.dataset.form) {
    case 'duel':
      state.duelDraft = { a: values.get('a'), b: values.get('b'), seed: values.get('seed') };
      openSeedDuel();
      break;
    case 'league':
      state.leagueDraft = { seed: values.get('seed') };
      runLeague();
      render();
      focusId('run-league');
      break;
    case 'versions':
      state.versionDraft = { x: values.get('x'), y: values.get('y'), seed: values.get('seed') };
      runComparison();
      render();
      focusId('run-versions');
      break;
  }
});

app.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  const { screen, move, action } = button.dataset;

  if (screens.has(screen)) {
    if (state.screen !== screen) openScreen(screen, `nav-${screen}`);
    return;
  }
  if (move !== undefined) {
    seek(Number(move));
    return;
  }

  switch (action) {
    case 'restart': seek(0); break;
    case 'back': seek(state.step - 1); break;
    case 'next': seek(state.step + 1); break;
    case 'play': togglePlay(); break;
    case 'jump-export': openScreen('developer', 'export-log'); break;
    case 'jump-import': openScreen('developer', 'import-log'); break;
    case 'download': downloadLog(); break;
    case 'copy': void copyLog(); break;
    case 'import': openImportedLog(); break;
  }
});

openScreen(initialScreen);
