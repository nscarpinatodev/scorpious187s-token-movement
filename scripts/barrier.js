/**
 * Enemies in the way.
 *
 * Core lets a token walk through any other token. Most games do not: in
 * Pathfinder and Starfinder 2e you cannot move through an enemy's space. Some
 * systems tell Foundry so themselves (D&D 5e stops a move at an enemy), and
 * then there is nothing to do here. Where the system does not, this is what
 * says which spaces a token may not step into because an enemy is in them.
 *
 * It is for planning: the range does not reach through an enemy, and a route
 * goes round one, or stops in front of it if there is no way round. It does
 * not stop a move that is made some other way.
 *
 * Who counts:
 *  - an enemy, by the system's own word for it where there is one (a
 *    creature's alliance in Pathfinder and Starfinder), or else by token
 *    disposition: friendly against hostile. Neutral and secret tokens are
 *    nobody's enemy.
 *  - not a token the GM has hidden, and for a player not one they cannot see,
 *    so that a route never bends round something the player has not found.
 *  - not one the system says can be passed: the dead, and in Pathfinder and
 *    Starfinder a creature three sizes larger or smaller, or anything at all
 *    for a Tiny creature.
 *  - not one above or below: only tokens whose heights overlap.
 *  - not the token's own mount or riders.
 *
 * One enemy can be let past for a moment: the one a creature has just tumbled
 * through (tumble.js). Its space is then no bar to that creature, and is hard
 * going instead (navigation.js prices it).
 */

import { SETTINGS } from './constants.js';
import { setting } from './settings.js';
import { guarded } from './logger.js';
import { SYSTEM_PRESETS } from './systems.js';
import { carrierOf, ridersOf } from './mounts.js';

/** Are enemies treated as being in the way in this world? */
export function barrierOn() {
  const choice = setting(SETTINGS.enemyBarrier);
  if (choice === 'on') return true;
  if (choice === 'off') return false;
  return !!SYSTEM_PRESETS[game.system.id]?.barrier;
}

/** Friendly against hostile, either way round. */
function opposed(a, b) {
  const { FRIENDLY, HOSTILE } = CONST.TOKEN_DISPOSITIONS;
  return ((a === FRIENDLY) && (b === HOSTILE)) || ((a === HOSTILE) && (b === FRIENDLY));
}

/**
 * Where a token is, or is on its way to. While a token is being animated its
 * document's position and elevation are wherever the animation has got to, so
 * a look taken as it sets off would find it where it no longer is. The source
 * data is where it will be.
 */
function placeOf(document) {
  const source = document._source ?? document;
  return { x: source.x, y: source.y, elevation: Number(source.elevation) || 0 };
}

/** How much of the scene's height a token takes up: from its feet, in distance units. */
function heightOf(document) {
  const from = placeOf(document).elevation;
  const tall = (Number(document.depth) || 1) * canvas.grid.distance;
  return { from, to: from + tall };
}

const keyOf = (offset) => `${offset.i},${offset.j}`;

/**
 * Whose space each token may go through for now: the ids of the tokens, by
 * the id of the token that is moving.
 * @type {Map<string, Set<string>>}
 */
const passages = new Map();

/** Counts every change, so that anything worked out before one can be told to be stale. */
let passagesChanged = 0;

/**
 * Let a token through another's space, until `revokePassage`.
 * @param {Token} token   The token that is moving
 * @param {Token} foe     The token whose space it may go through
 */
export function grantPassage(token, foe) {
  const id = token.document.id;
  if (!passages.has(id)) passages.set(id, new Set());
  passages.get(id).add(foe.document.id);
  passagesChanged++;
}

/** Take back whatever a token was let through. */
export function revokePassage(token) {
  if (passages.delete(token.document.id)) passagesChanged++;
}

/** Something that is different whenever what a token is let through is: for keeping what was planned apart. */
export function passageKey(token) {
  const let_ = passages.get(token.document.id);
  return let_ ? `${passagesChanged}:${[...let_].join(',')}` : '';
}

/**
 * The enemies that are in a token's way on the scene it is on.
 * @param {Token} token
 * @param {object} [constrain]   The constrain options the move is planned with
 * @returns {{at: (position: {x: number, y: number}) => Token[]|null,
 *   through: (position: {x: number, y: number}) => Token[]|null}|null}
 *   `at` says which enemies a token standing at a position would be standing
 *   in; null where there are none. `through` says the same of the enemies it
 *   has been let past. The whole thing is null when no enemy is anywhere,
 *   which is the usual case and costs nothing afterwards.
 */
export function makeBarrier(token, constrain = {}) {
  if (!barrierOn() || constrain?.ignoreWalls || canvas.grid.isGridless) return null;
  const document = token.document;
  const actor = token.actor;
  const rules = SYSTEM_PRESETS[game.system.id]?.barrier ?? null;
  const own = new Set([token, carrierOf(token), ...ridersOf(token)]);
  const mine = heightOf(document);

  /** @type {Map<string, Token[]>} */
  const taken = new Map();
  /** The same, for the enemies this token has been let past. */
  const passed = new Map();
  const letPast = passages.get(document.id);
  for (const other of canvas.tokens.placeables) {
    if (own.has(other) || other.destroyed || !other.document) continue;
    if (other.document.hidden || (!game.user.isGM && !other.visible)) continue;
    const foe = guarded('barrier foes', () => {
      const said = (actor && other.actor) ? rules?.foes?.(actor, other.actor) : null;
      return (typeof said === 'boolean') ? said : opposed(document.disposition, other.document.disposition);
    }, false);
    if (!foe) continue;
    if (actor && other.actor && guarded('barrier passes', () => !!rules?.passes?.(actor, other.actor), false)) continue;
    const theirs = heightOf(other.document);
    if ((mine.from >= theirs.to) || (theirs.from >= mine.to)) continue;
    const spaces = letPast?.has(other.document.id) ? passed : taken;
    const { x, y } = placeOf(other.document);
    for (const offset of other.document.getOccupiedGridSpaceOffsets({ x, y })) {
      const key = keyOf(offset);
      if (!spaces.has(key)) spaces.set(key, []);
      spaces.get(key).push(other);
    }
  }
  if (!taken.size && !passed.size) return null;

  /** The tokens, of those in `spaces`, that a token standing at a position would be standing in. */
  const standingIn = (spaces, position) => {
    if (!spaces.size) return null;
    let found = null;
    for (const offset of document.getOccupiedGridSpaceOffsets({ x: position.x, y: position.y })) {
      for (const other of spaces.get(keyOf(offset)) ?? []) {
        found ??= [];
        if (!found.includes(other)) found.push(other);
      }
    }
    return found;
  };

  return {
    at: (position) => standingIn(taken, position),
    through: (position) => standingIn(passed, position),
  };
}
