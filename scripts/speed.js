/**
 * How far can this token go? Turns "a token and its movement action" into the
 * bands the overlay draws, in scene distance units.
 */

import { MODULE_ID, FLAGS, HOOKS, SETTINGS } from './constants.js';
import { setting } from './settings.js';
import { guarded, log } from './logger.js';
import { SYSTEM_PRESETS, DEFAULT_BANDS, parseBands, bandsForActions, resolveSpeed } from './systems.js';
import { hudBandColors } from './theme.js';
import { shadeOf, SHADE_COUNT } from './shapes.js';
import { moverOf, ridersOf, carriesCombatant } from './mounts.js';
import { spentAfterAction, tumbleStart } from './reachability.js';

/** How a system's own band colours compare with the opacity setting, in the tiles look. */
const SYSTEM_FADE = 1.2;

/** No band is ever drawn more solid than this, whatever the settings multiply out to. */
const MAX_ALPHA = 0.85;

/**
 * @typedef {object} MovementRange
 * @property {number} distance   Reach in scene distance units
 * @property {number} color      0xRRGGBB
 * @property {number} alpha      Fill opacity
 */

function colorNumber(value, fallback) {
  try {
    const color = foundry.utils.Color.from(value);
    const number = Number(color);
    return Number.isFinite(number) ? number : fallback;
  } catch {
    return fallback;
  }
}

/** The preset in force: a custom data path if one is set, else the system's. */
function activePreset() {
  const system = SYSTEM_PRESETS[game.system.id];
  const custom = (setting(SETTINGS.speedPath) ?? '').trim();
  if (!custom) return system ?? null;
  return {
    paths: [custom],
    // A custom path still benefits from the system's vocabulary, so
    // `system.movement.speeds.{action}` works on pf2e without spelling "land".
    aliases: system?.aliases,
    unit: setting(SETTINGS.speedUnit) === 'spaces' ? 'spaces' : 'distance',
  };
}

/**
 * Does the range move on with the pointer during a drag?
 *
 * It can answer either of two questions. Left where the token was picked
 * up, it says what each space costs to drag the token to. Following the
 * pointer, it says what is left once the token has got to where the pointer
 * is. The user chooses; left to suit the system, it follows where the
 * system's preset says so.
 * @returns {boolean}
 */
export function rangeFollowsDrag() {
  const choice = setting(SETTINGS.dragRange);
  if (choice === 'follow') return true;
  if (choice === 'stay') return false;
  return !!SYSTEM_PRESETS[game.system.id]?.follow;
}

/**
 * Is this token taking part in a combat that has begun? On its own account,
 * or as the mount of someone who is: a mount moves on its rider's turn.
 */
export function inActiveCombat(token) {
  const combat = token.combatant?.combat ?? null;
  return !!combat?.started || carriesCombatant(token.document);
}

/**
 * A token's speed for an action, in scene distance units, or 0 if unknown.
 * @param {Token} token
 * @param {string} action
 * @returns {number}
 */
export function getSpeed(token, action) {
  const found = resolveSpeed(token.document.actor, action, activePreset());
  if (found) {
    let speed = found.unit === 'spaces' ? found.value * canvas.grid.distance : found.value;
    // A speed that is the ground an action covers, where core charges more
    // than the ground for it (see `covered` in systems.js).
    if (activePreset()?.covered?.includes(found.action)) {
      // Core turns an action's cost multiplier into a function of the cost of
      // the ground, so what it charges for ground that costs 1 is the multiplier.
      const charged = guarded('action cost', () => Number(
        CONFIG.Token.movement.actions[found.action]?.getCostFunction?.(token.document, {})?.(1)), 1);
      if (Number.isFinite(charged) && (charged > 0)) speed *= charged;
    }
    log.debug(`speed ${speed} for "${action}" from ${found.path}`);
    return speed;
  }
  // What the world says, or failing that what the system's preset says.
  const fallback = Number(setting(SETTINGS.defaultSpeed)) || SYSTEM_PRESETS[game.system.id]?.fallback || 0;
  log.debug(`no speed found for "${action}"; fallback ${fallback}`);
  return Math.max(fallback, 0);
}

/**
 * How many diagonal steps the token has already taken this turn.
 *
 * Under the alternating rules (1/2/1 and 2/1/2) the price of the next diagonal
 * depends on how many came before it, and core counts across the whole turn:
 * its ruler measures the recorded history and the planned path as one. The
 * range has to start from the same count or it is a space out.
 * @param {Token} token
 * @returns {number}
 */
export function diagonalsThisTurn(token) {
  // A rider who steers spends the mount's movement, so the mount's count.
  token = moverOf(token) ?? token;
  if (!inActiveCombat(token) || !setting(SETTINGS.subtractUsed)) return 0;
  const grid = canvas.grid;
  if (!grid.isSquare) return 0;
  const document = token.document;
  let count = 0;
  let previous = null;
  for (const waypoint of document.movementHistory ?? []) {
    const center = document.getCenterPoint(waypoint);
    const offset = grid.getOffset({ x: center.x, y: center.y });
    const config = CONFIG.Token.movement.actions[waypoint.action];
    const measured = !config?.teleport && (config?.measure !== false);
    if (previous && measured) {
      count += Math.min(Math.abs(offset.i - previous.i), Math.abs(offset.j - previous.j));
    }
    previous = offset;
  }
  return count;
}

/** The combat whose turn a token's movement belongs to: its own, or its rider's. */
function combatOf(token) {
  const own = token.combatant?.combat;
  if (own?.started) return own;
  for (const rider of ridersOf(token)) {
    const combat = rider.combatant?.combat;
    if (combat?.started) return combat;
  }
  return null;
}

/** What one token's flag says was written off in the turn now being taken, or null. */
function noteOn(document, combat) {
  const note = document?.getFlag?.(MODULE_ID, FLAGS.spent);
  if (!note || (note.combat !== combat.id) || (note.round !== combat.round) || (note.turn !== combat.turn)) return null;
  return (Number.isFinite(note.lost) && (note.lost > 0)) ? note : null;
}

/**
 * What has been written off this turn without being walked (see
 * endMoveForAction). It is noted on the token that moved, or on its rider if
 * the user who was moving it may not write to the mount, so both are looked at.
 * @returns {{lost: number, marks: {at: number, lost: number}[]}|null}
 */
function writeOffNote(token) {
  const combat = combatOf(token);
  if (!combat) return null;
  let found = noteOn(token.document, combat);
  for (const rider of ridersOf(token)) {
    const other = noteOn(rider.document, combat);
    if (other && (!found || (other.lost > found.lost))) found = other;
  }
  return found;
}

/** Movement written off this turn without being walked. */
function writtenOff(token) {
  return writeOffNote(token)?.lost ?? 0;
}

/**
 * How much had been written off by the time a token had walked a given
 * distance this turn: nothing up to where its first move was cut short, and
 * from there on what that cost. A trail colours each step by this.
 * @param {Token} token
 * @returns {(walked: number) => number}
 */
function writeOffsAlong(token) {
  const marks = (writeOffNote(token)?.marks ?? []).filter((mark) => Number.isFinite(mark?.at) && Number.isFinite(mark?.lost));
  if (!marks.length) return () => 0;
  return (walked) => {
    let lost = 0;
    for (const mark of marks) if (mark.at < walked - 1e-6) lost = Math.max(lost, mark.lost);
    return lost;
  };
}

/** Movement already spent this turn: what core recorded as walked, and what was written off. */
function spentThisTurn(token) {
  let spent = 0;
  for (const waypoint of token.document.movementHistory ?? []) {
    if (Number.isFinite(waypoint.cost)) spent += waypoint.cost;
  }
  return spent + writtenOff(token);
}

/**
 * Does doing something that takes an action end this token's move? In combat,
 * in a system where it does (see `doorAction` in systems.js).
 * @param {Token} token   The token that is moving (the mount, for a rider)
 * @returns {boolean}
 */
export function actionEndsMove(token) {
  return !!SYSTEM_PRESETS[game.system.id]?.doorAction && inActiveCombat(token);
}

/**
 * A token has stopped on its way to do something that takes an action. Write
 * off what was left of the move it was making, and a move's worth for the
 * action, so that its range and its routes count what is left of the turn
 * from where it now stands.
 * @param {Token} token    The token that was moving (the mount, for a rider)
 * @param {Token} [face]   The token the user had hold of, if it is another
 * @returns {Promise<void>}
 */
export async function endMoveForAction(token, face = token) {
  if (!combatOf(token)) return;
  const { ranges, custom } = baseBands(token, token.document.movementAction);
  if (custom || !ranges.length) return;
  const moved = spentThisTurn(token);
  await writeOff(token, face, spentAfterAction(moved, ranges.map((range) => range.distance)) - moved);
}

/**
 * Write off some more of a token's movement this turn, without its being walked.
 * @param {Token} token     The token whose movement it is (the mount, for a rider)
 * @param {Token} face      The token the user had hold of, if it is another
 * @param {number} more     How much more, in scene distance units
 * @param {object} [also]   Anything else to keep with the note
 * @returns {Promise<void>}
 */
async function writeOff(token, face, more, also = {}) {
  const combat = combatOf(token);
  if (!combat || !(more > 0)) return;
  const before = writeOffNote(token);
  const already = before?.lost ?? 0;
  const lost = already + more;
  // Where along the turn's walking each write-off happened, so that the
  // trail can show the steps before it and after it for what they were.
  const walked = spentThisTurn(token) - already;
  const marks = [...(before?.marks ?? []), { at: walked, lost }];
  const note = {
    combat: combat.id,
    round: combat.round,
    turn: combat.turn,
    lost,
    marks,
    // Always written, so that one left from an earlier turn does not stay.
    tumbledUntil: also.tumbledUntil ?? before?.tumbledUntil ?? 0,
  };
  // On the token whose movement it is, if this user may write there.
  const keeper = [token, face].find((one) => one?.document?.canUserModify(game.user, 'update'));
  if (!keeper) return;
  await keeper.document.setFlag(MODULE_ID, FLAGS.spent, note);
}

/**
 * Where a token's turn stands as it goes to tumble through an enemy's space
 * (see tumbleStart in reachability.js, and tumble.js).
 * @param {Token} token    The token that is moving (the mount, for a rider)
 * @param {number} needs   What it costs to get through and out the far side
 * @returns {{counted: boolean, fits: boolean, moved?: number, again?: boolean, from?: number, room?: number, end?: number, fresh?: boolean}}
 *   `counted` is false when nobody is counting: out of combat, or where the
 *   bands are not one action's movement each. `again` says that the action
 *   in hand has already been used to go through an enemy.
 */
export function tumbleAccount(token, needs) {
  if (!combatOf(token)) return { counted: false, fits: true };
  const { ranges, custom } = baseBands(token, token.document.movementAction);
  if (custom || !ranges.length) return { counted: false, fits: true };
  const moved = spentThisTurn(token);
  const again = (writeOffNote(token)?.tumbledUntil ?? 0) > moved + 1e-6;
  return { counted: true, moved, again, ...tumbleStart(moved, ranges.map((range) => range.distance), needs, again) };
}

/**
 * A token has tried to tumble through an enemy's space. Write off what that
 * cost it beyond what it walks.
 *
 * If it got through, that is whatever was left of the move it gave up to
 * start a new action, and the extra that the enemy's space costs over open
 * ground. If it did not, its movement ends where it stands and the action is
 * spent whole.
 * @param {Token} token       The token that was moving (the mount, for a rider)
 * @param {Token} face        The token the user had hold of, if it is another
 * @param {object} account    From tumbleAccount, as it stood before the attempt
 * @param {object} how
 * @param {boolean} how.success
 * @param {number} [how.extra]   What the enemy's space costs over open ground
 * @returns {Promise<void>}
 */
export async function settleTumble(token, face, account, { success, extra = 0 }) {
  if (!account?.counted) return;
  const more = success ? (account.from - account.moved) + extra : account.end - account.moved;
  await writeOff(token, face, more, { tumbledUntil: account.end });
}

/**
 * Whose movement a move of this token spends, and by which action.
 *
 * Nearly always the token itself. A rider who steers a mount spends the
 * mount's movement instead: its speed, what it has used this turn, and its
 * own movement action, since the rider's drag is turned into a move of the
 * mount (see mounts.js).
 * @param {Token} token
 * @param {string} action   The action the token itself is planning
 * @returns {{token: Token, action: string}|null} null for a passenger, who
 *   cannot move on their own.
 */
function spender(token, action) {
  const mover = moverOf(token);
  if (!mover) return null;
  if (mover === token) return { token, action };
  return { token: mover, action: mover.document.movementAction ?? action };
}

/**
 * How each band is coloured, nearest first.
 *
 *  - Left to suit the system, a system that has band colours of its own
 *    uses them: green, yellow and red for the three Strides of Pathfinder
 *    and Starfinder 2e.
 *  - Otherwise the HUD decides. In the tiles look the whole range is one
 *    colour, the device's main colour, each band further out a darker,
 *    fainter shade of it. In the flat look the HUD's three colours are used as they are.
 *  - With no HUD, or when the user has chosen their own, the three colour
 *    settings are used as they are.
 * @returns {{color: number, fade: number}[]} `fade` scales the band's opacity
 */
function bandLooks() {
  const scheme = setting(SETTINGS.colorScheme);
  const tiles = setting(SETTINGS.overlayStyle) !== 'flat';
  if (scheme === 'auto') {
    const own = SYSTEM_PRESETS[game.system.id]?.colors;
    if (own?.length) return own.map((color) => ({ color, fade: tiles ? SYSTEM_FADE : 1 }));
  }
  const hud = hudBandColors();
  if (hud && tiles) return Array.from({ length: SHADE_COUNT }, (_, index) => shadeOf(hud[0], index));
  const colors = hud ?? [
    colorNumber(setting(SETTINGS.rangeColor), 0x3ddc84),
    colorNumber(setting(SETTINGS.dashColor), 0xff9d2e),
    colorNumber(setting(SETTINGS.farColor), 0xff5a5a),
  ];
  return colors.map((color) => ({ color, fade: 1 }));
}

/** The colour of each band, nearest first. */
export function bandColors() {
  return bandLooks().map((look) => look.color);
}

/**
 * A token's bands before anything is taken off for movement already used.
 * @returns {{ranges: MovementRange[], custom: boolean}}
 *   `custom` when a hook supplied them, in which case they are used as given.
 */
function baseBands(token, action) {
  const opacity = setting(SETTINGS.rangeOpacity) ?? 0.28;
  // Nearest band first; the last look repeats for any bands beyond it.
  const looks = bandLooks();
  const lookOf = (index) => looks[Math.min(index, looks.length - 1)];
  const alphaOf = (index) => Math.min(opacity * lookOf(index).fade, MAX_ALPHA);

  // Let a system module or a world script take over completely.
  const custom = [];
  Hooks.callAll(HOOKS.getMovementRanges, token.document, action, custom);
  const supplied = custom
    .filter((range) => Number.isFinite(range?.distance) && (range.distance > 0))
    .map((range, index) => ({
      distance: range.distance,
      color: colorNumber(range.color, lookOf(index).color),
      alpha: Number.isFinite(range.alpha) ? range.alpha : alphaOf(index),
    }))
    .sort((a, b) => a.distance - b.distance);
  if (supplied.length) return { ranges: supplied, custom: true };

  // How many actions the creature has to move with, where the system counts
  // in actions and its conditions say (see `actions` in systems.js).
  const preset = SYSTEM_PRESETS[game.system.id];
  const actions = setting(SETTINGS.conditions)
    ? guarded('actions this turn', () => preset?.actions?.(token.document.actor) ?? null, null) : null;
  // None: it cannot move. Nothing is in reach, which is not the same as not knowing its speed.
  if (actions === 0) return { ranges: [], custom: false, halted: true };

  const speed = getSpeed(token, action);
  if (!(speed > 0)) return { ranges: [], custom: false };
  const bands = bandsForActions(parseBands(setting(SETTINGS.rangeBands))
    ?? preset?.bands ?? DEFAULT_BANDS, actions);
  return {
    ranges: bands.map((multiple, index) => ({
      distance: speed * multiple,
      color: lookOf(index).color,
      alpha: alphaOf(index),
    })),
    custom: false,
  };
}

/**
 * What a route needs to colour each of its steps by how far along it is.
 *
 * A step is drawn in the colour of the band it falls in, so a route shows
 * where the token's move ends and its dash begins. Both the route being
 * dragged and the trail of a walking token ask here.
 * @param {Token} token
 * @param {string} action
 * @returns {{ranges: MovementRange[], start: number, lossAt: (walked: number) => number}}
 *   `ranges` are the token's whole bands, nothing taken off, and never empty:
 *   a token with no known speed gets one band without end, in the first
 *   band's colour. `start` is the movement already used this turn, which a
 *   route planned from where the token stands has to count from. `lossAt`
 *   says how much of that had been written off, not walked, by the time the
 *   token had walked a given distance, for a trail that counts its own steps.
 */
export function routeBands(token, action) {
  ({ token, action } = spender(token, action) ?? { token, action });
  const { ranges, halted } = baseBands(token, action);
  const counted = inActiveCombat(token) && !!setting(SETTINGS.subtractUsed);
  if (ranges.length) {
    return {
      ranges,
      start: counted ? spentThisTurn(token) : 0,
      lossAt: counted ? writeOffsAlong(token) : () => 0,
    };
  }
  const opacity = setting(SETTINGS.rangeOpacity) ?? 0.28;
  // A creature that cannot move has every step of a route out of reach, in
  // the colour of the furthest band. One whose speed is not known has none.
  const looks = bandLooks();
  const look = halted ? looks[Math.min(2, looks.length - 1)] : looks[0];
  return {
    ranges: [{ distance: halted ? 0 : Infinity, color: look.color, alpha: Math.min(opacity * look.fade, MAX_ALPHA) }],
    start: 0,
    lossAt: () => 0,
  };
}

/**
 * The bands to draw for a token, nearest first. Empty means draw nothing.
 * @param {Token} token
 * @param {string} action   The movement action being planned
 * @returns {MovementRange[]}
 */
export function getMovementRanges(token, action) {
  // A passenger goes nowhere until they dismount: nothing to draw.
  const spends = spender(token, action);
  if (!spends) return [];
  ({ token, action } = spends);
  const combat = inActiveCombat(token);
  if (setting(SETTINGS.combatOnly) && !combat) return [];

  const { ranges, custom } = baseBands(token, action);
  if (custom) return ranges;
  const spent = (combat && setting(SETTINGS.subtractUsed)) ? spentThisTurn(token) : 0;

  // Colour follows the band's place in the list, not its place among the
  // survivors: once the first Stride is spent, what remains is still drawn in
  // the second band's colour.
  return ranges
    .map((range) => ({ ...range, distance: range.distance - spent }))
    .filter((range) => range.distance > 0);
}
