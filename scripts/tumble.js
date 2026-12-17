/**
 * An enemy in the only way through.
 *
 * Where enemies block the way (barrier.js), a route that has no way round one
 * stops in the space in front of it. Some games have a way past: in
 * Pathfinder and Starfinder 2e a creature can Tumble Through, an Acrobatics
 * check against the enemy's Reflex DC, made as it tries to enter the enemy's
 * space. So when a token gets to that space the user is asked, as they are at
 * a door, and if they say yes the check is rolled by the system's own action.
 *
 *  - On a success the token goes on to where it was dropped, through the
 *    enemy's space. Every space of that space is difficult terrain and costs
 *    double, so a Large creature, two spaces across, costs double twice. The
 *    route is planned at that price, and in combat the extra is counted
 *    against the turn: core records a move at what open ground costs.
 *  - On a failure the movement ends where the token stands, and in combat the
 *    action is spent whole.
 *
 * Tumble Through is one action: a Stride, during which the creature may go
 * through one enemy. Movement already made with the action in hand counts as
 * the start of it, if what is left is enough to get all the way through and
 * out. If it is not, the move so far is taken to have been a Stride, and the
 * tumble starts the next action; what was left of the Stride is given up.
 * Getting through has to be done inside the one action. The user is told
 * when it cannot be, and may try all the same: that is the table's call.
 *
 * Only one enemy is asked about at a time, and only where the token was not
 * dropped on an enemy: a move may not end in an enemy's space. Nothing is
 * rolled without being asked. Whose camera moves, and who is asked, is as for
 * a door: the person dragging, and nobody else.
 */

import { SETTINGS } from './constants.js';
import { setting } from './settings.js';
import { guarded, log } from './logger.js';
import { SYSTEM_PRESETS } from './systems.js';
import { makeBarrier, grantPassage, revokePassage } from './barrier.js';
import { makeNavigator } from './navigation.js';
import { diagonalsThisTurn, tumbleAccount, settleTumble } from './speed.js';
import { askBeside } from './prompt.js';

const samePlace = (a, b) => (Math.abs(a.x - b.x) <= 1) && (Math.abs(a.y - b.y) <= 1);

/** How this system lets a creature through an enemy's space, if it does. */
const tumbleRules = () => SYSTEM_PRESETS[game.system.id]?.tumble ?? null;

/**
 * Is the user to be asked about these enemies, in the way of a token that was
 * going somewhere?
 * @param {Token} token                                   The token that is moving
 * @param {{id: string, x: number, y: number}[]} foes     The enemies its route stopped at
 * @param {{x: number, y: number}} destination            Where it was going
 * @returns {object[]|null} The enemies, if so
 */
export function tumbleOffered(token, foes, destination) {
  if (!tumbleRules() || !setting(SETTINGS.tumblePrompt)) return null;
  // One action takes a creature through one enemy.
  if (!token.actor || (foes?.length !== 1)) return null;
  // Dropped on an enemy: that is not a move through one, and may not end there.
  if (makeBarrier(token, {})?.at(destination)) return null;
  return foes;
}

/**
 * What going through an enemy's space costs on a route that was planned
 * through it. The enemy has to be let past at the time (see grantPassage).
 * @param {Token} token
 * @param {object[]} path   The route, origin first
 * @returns {{spaces: number, needs: number, extra: number, out: boolean}}
 *   `spaces` of the enemy's space the route goes into; `needs`, what it costs
 *   from where the token stands to the first space beyond the enemy; `extra`,
 *   how much of the whole route's cost is there only because the enemy is;
 *   and `out`, whether the route does come out on the far side.
 */
function measureCrossing(token, path) {
  const document = token.document;
  const action = path[1]?.action ?? document.movementAction;
  const navigator = makeNavigator(token, { action, from: path[0] });
  const unit = navigator.grid.distance;
  const cells = [];
  for (const step of document.getCompleteMovementPath(path)) {
    const cell = navigator.offsetOf(step);
    const last = cells.at(-1);
    if (!last || (last.i !== cell.i) || (last.j !== cell.j)) cells.push(cell);
  }
  // Core counts diagonals across the whole turn, so the count starts where the turn has got to.
  let parity = navigator.grid.isSquare ? diagonalsThisTurn(token) % 2 : 0;
  let spaces = 0;
  let needs = 0;
  let extra = 0;
  let inside = false;
  let out = false;
  for (let n = 1; n < cells.length; n++) {
    const from = cells[n - 1];
    const to = cells[n];
    const priced = navigator.step(to.i - from.i, to.j - from.j, parity);
    parity = priced.parity;
    const factor = navigator.edge(from, to);
    const crossing = navigator.crossingAt(from, to);
    const cost = (priced.units * unit * factor) + navigator.surcharge(from, to);
    if (crossing) {
      spaces++;
      inside = true;
      extra += priced.units * unit * (crossing.through - crossing.open);
    } else if (inside) {
      // The first space beyond: the token has to be able to get out to it.
      inside = false;
      if (!out) needs += cost;
      out = true;
    }
    if (!out) needs += cost;
  }
  return { spaces, needs, extra, out: out && !inside };
}

/** A distance for showing to someone: no more decimals than it needs. */
function shown(distance) {
  return String(Math.round(distance * 100) / 100);
}

/**
 * Ask whether to tumble through.
 * @returns {Promise<boolean>} True to roll
 */
async function ask(token, face, crossing, account) {
  const L = (key, data) => (data ? game.i18n.format(`S187MOVE.Tumble.${key}`, data) : game.i18n.localize(`S187MOVE.Tumble.${key}`));
  const units = canvas.scene?.grid?.units ?? '';
  const notes = [`${L('Check')} ${L('Cost', { cost: shown(crossing.needs), units })}`.trim()];
  if (account.counted) {
    if (!account.fits) notes.push(account.room > 0 ? L('NoFit', { room: shown(account.room), units }) : L('NoneLeft'));
    else if (account.fresh) notes.push(L(account.again ? 'Again' : 'Fresh'));
  }
  const choice = await askBeside(token, {
    face,
    title: L('Title'),
    icon: 'fa-solid fa-person-running',
    question: L('Question'),
    notes,
    buttons: [
      { action: 'roll', label: L(account.fits ? 'Roll' : 'Try'), icon: 'fa-solid fa-dice-d20', default: account.fits },
      { action: 'stop', label: L('Stop'), icon: 'fa-solid fa-hand', default: !account.fits },
    ],
  });
  return choice === 'roll';
}

/** The check was made but its result cannot be read: ask. */
async function askOutcome(token, face) {
  const L = (key) => game.i18n.localize(`S187MOVE.Tumble.${key}`);
  const choice = await askBeside(token, {
    face,
    title: L('OutcomeTitle'),
    icon: 'fa-solid fa-person-running',
    question: L('Outcome'),
    buttons: [
      { action: 'success', label: L('Succeeded'), icon: 'fa-solid fa-check' },
      { action: 'failure', label: L('Failed'), icon: 'fa-solid fa-xmark' },
    ],
  });
  return (choice === 'success') || (choice === 'failure') ? choice : null;
}

/**
 * Plan the rest of the way with one enemy let past, and say what going
 * through it costs.
 */
async function planThrough(token, foe, rest, tools) {
  grantPassage(token, foe);
  try {
    const route = await tools.planRest(token, rest);
    const crossing = route.path ? guarded('tumble crossing', () => measureCrossing(token, route.path), null) : null;
    return { route, crossing };
  } finally {
    revokePassage(token);
  }
}

/**
 * A token has walked up to an enemy its route stopped at. Ask, roll, and take
 * the token through if it gets through.
 * @param {object} waiting           From stops.js
 * @param {Token} waiting.token      The token that is moving (the mount, for a rider)
 * @param {Token} waiting.face       The token the user had hold of
 * @param {{x: number, y: number}} waiting.stop   Where the token stopped
 * @param {object[]} waiting.rest    What is still to be gone through, the destination last
 * @param {{id: string, x: number, y: number}[]} waiting.foes
 * @param {object} tools             From stops.js: planRest, walk, nextStop
 * @returns {Promise<'stay'|'clear'|{next: object|null}>} 'stay' if the token
 *   is to stop where it is, 'clear' if the enemy is no longer where it was
 *   and the way may be open, or what the token stopped at next once it has
 *   been taken through
 */
export async function tumbleAt({ token, face, stop, rest, foes }, tools) {
  const rules = tumbleRules();
  if (!rules || !token.actor) return 'stay';
  const noted = foes[0];
  const foe = token.document.parent?.tokens.get(noted.id)?.object ?? null;
  // Gone, or moved on while the token walked up.
  if (!foe || foe.document.hidden || !samePlace(foe.document._source, noted)) return 'clear';

  const { crossing } = await planThrough(token, foe, rest, tools);
  // No way through even so: a wall behind it, or somebody else.
  if (!crossing?.spaces) return 'stay';
  if (!crossing.out) {
    ui.notifications.info(game.i18n.localize('S187MOVE.Tumble.NoWayOut'));
    return 'stay';
  }

  const account = guarded('tumble account', () => tumbleAccount(token, crossing.needs), { counted: false, fits: true });
  if (!(await ask(token, face, crossing, account))) return 'stay';
  if (token.destroyed || !samePlace(token.document._source, stop)) return 'stay';

  let result;
  try {
    result = await rules.roll(token.actor, foe);
  } catch (err) {
    log.warn('Tumble Through could not be rolled', err);
    ui.notifications.warn(game.i18n.localize('S187MOVE.Tumble.NoRoll'));
    return 'stay';
  }
  // Called off before anything was rolled: nothing has been spent.
  if (!result?.rolled) return 'stay';
  const outcome = result.outcome ?? await askOutcome(token, face);
  if (!outcome) return 'stay';
  if (token.destroyed || !samePlace(token.document._source, stop)) return 'stay';

  if (outcome !== 'success') {
    await settleTumble(token, face, account, { success: false });
    return 'stay';
  }

  // Through. The way is planned again, since the roll took a while and things move.
  grantPassage(token, foe);
  try {
    const route = await tools.planRest(token, rest);
    const now = route.path ? guarded('tumble crossing', () => measureCrossing(token, route.path), null) : null;
    await settleTumble(token, face, account, { success: true, extra: now?.extra ?? 0 });
    await tools.walk(token, route);
    return { next: tools.nextStop(token, route, rest) };
  } finally {
    revokePassage(token);
  }
}
