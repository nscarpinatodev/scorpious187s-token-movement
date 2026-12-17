/**
 * A closed door in the way.
 *
 * To core a closed door is a wall: a route stops at it, and a pathfinder goes
 * round. But a door is the one wall the person moving the token can do
 * something about, and usually wants to. So a route is allowed to go up to a
 * door that the user could open (pathfinding.js lets its searches through
 * one), the token walks as far as the door, which is as far as core will take
 * it, and then the user is asked: open it and carry on, or stop here.
 *
 * Only a door the user could open by clicking it is treated this way: an
 * ordinary door, shut and not locked, that the user is allowed to open and,
 * for a player, can see. A secret door is a wall to everyone here, the GM
 * included, so that nothing a player watches can give one away. A locked door
 * is a wall. Nothing is opened without being asked, and what a range shows is
 * not changed: beyond a closed door is out of reach until it is open.
 *
 * Opening the door is the same update as clicking it, with the same
 * permission. What carrying on costs is whatever the rest of the move costs.
 *
 * Except in combat in a system where opening a door is an action of its own
 * (Interact, in Pathfinder and Starfinder 2e). There the token does not carry
 * on. The move it was making ends at the door, the action is spent, and what
 * is left of its turn is counted from the door: its range, and the colours of
 * its next route, start again from there (see endMoveForAction in speed.js).
 *
 * Getting the token to the door, and on from it, is stops.js.
 */

import { SETTINGS } from './constants.js';
import { setting } from './settings.js';
import { guarded } from './logger.js';
import { actionEndsMove, endMoveForAction } from './speed.js';
import { askBeside } from './prompt.js';

const samePlace = (a, b) => (Math.abs(a.x - b.x) <= 1) && (Math.abs(a.y - b.y) <= 1);

/** Does this user want to be asked about doors? */
export function doorsAsked() {
  return !!setting(SETTINGS.doorPrompt);
}

/**
 * Could this user open this wall by clicking it, as things stand?
 * @param {WallDocument} wall
 * @returns {boolean}
 */
export function openable(wall) {
  if (!wall || (wall.documentName !== 'Wall')) return false;
  if (wall.door !== CONST.WALL_DOOR_TYPES.DOOR) return false;      // not a door, or a secret one
  if (wall.ds !== CONST.WALL_DOOR_STATES.CLOSED) return false;     // open already, or locked
  if (game.user.isGM) return true;
  if (game.paused || !game.user.can('WALL_DOORS')) return false;
  // A player is only offered a door whose handle they can see.
  return wall.object?.doorControl?.visible === true;
}

/**
 * The doors among the walls a straight line runs into, if nothing but doors
 * that could be opened is in the way.
 * @param {{edges?: Iterable<{object: object}>}[]} hits   Where the line meets walls, and the walls met there
 * @param {object} how
 * @param {(wall: object) => boolean} how.canOpen   Could the user open this wall?
 * @param {((hit: object) => boolean)|null} [how.known]   Has the user seen what is at this place?
 *   What they have not seen is left out, as if it were not there. Null if they see everything.
 * @returns {object[]|null} The doors, in the order met; null if there are
 *   none, or if anything else is in the way
 */
export function doorsAmong(hits, { canOpen, known = null }) {
  const doors = [];
  for (const hit of hits ?? []) {
    if (known && !known(hit)) continue;
    for (const edge of hit.edges ?? []) {
      const wall = edge.object;
      if (!canOpen(wall)) return null;
      if (!doors.includes(wall)) doors.push(wall);
    }
  }
  return doors.length ? doors : null;
}

/**
 * What is in the way of a token going straight from one place to another, if
 * it is nothing but doors that could be opened.
 *
 * For a player under token vision only walls they have seen count, the rule
 * core has for a move that is being planned (see navigation.js). A wall they
 * have not seen is no wall to them yet: if one behind a door could stop the
 * question being asked, not being asked would give the wall away.
 * @param {Token} token
 * @param {{x: number, y: number}} from   Where the middle of the token is
 * @param {{x: number, y: number}} to     Where it is to go
 * @param {string} [type='move']          The kind of wall that stops this movement
 * @returns {WallDocument[]|null} The doors, nearest first; null if the way is
 *   clear of walls, or if anything else is in it
 */
export function doorsBetween(token, from, to, type = 'move') {
  const hits = token.checkCollision(to, { origin: from, type, mode: 'all' });
  if (!Array.isArray(hits) || !hits.length) return null;
  const limited = !game.user.isGM && !!canvas.visibility?.tokenVision;
  const known = limited
    ? (hit) => canvas.fog.isPointExplored(hit) || canvas.visibility.testVisibility(hit, { tolerance: 1 })
    : null;
  return doorsAmong(hits, { canOpen: openable, known });
}

/* -------------------------------------------- */
/*  At the door                                 */
/* -------------------------------------------- */

/**
 * Ask whether to open the door. Resolves to true for "open and carry on".
 * @param {Token} token      The token at the door
 * @param {WallDocument[]} doors
 * @param {Token} [face]     The token to name, if it is another (a rider, for its mount)
 * @param {boolean} [ends]   Does opening the door end the move here?
 */
async function ask(token, doors, face = token, ends = false) {
  const L = (key) => game.i18n.localize(`S187MOVE.Door.${key}`);
  const several = doors.length > 1;
  const choice = await askBeside(token, {
    face,
    title: L('Title'),
    icon: 'fa-solid fa-door-closed',
    question: ends ? L(several ? 'SeveralAction' : 'OneAction') : L(several ? 'Several' : 'One'),
    notes: ends ? [L('ActionNote')] : [],
    buttons: [
      { action: 'open', label: L(ends ? 'OpenAction' : 'Open'), icon: 'fa-solid fa-door-open', default: true },
      { action: 'stop', label: L(ends ? 'StopAction' : 'Stop'), icon: 'fa-solid fa-hand' },
    ],
  });
  return choice === 'open';
}

/**
 * A token has walked up to the doors its route stopped at. Ask about them and
 * open them.
 * @param {object} waiting           From stops.js
 * @param {Token} waiting.token      The token at the doors
 * @param {Token} waiting.face       The token the user had hold of
 * @param {{x: number, y: number}} waiting.stop   Where the token stopped
 * @param {string[]} waiting.doors   The ids of the doors
 * @param {Set<string>} declined     Doors the user has said to leave shut, for the tokens dropped together
 * @returns {Promise<boolean>} Is the token to carry on from here?
 */
export async function openDoors({ token, face, stop, doors: ids }, declined) {
  const scene = token.document.parent;
  const doors = ids.map((id) => scene.walls.get(id)).filter(Boolean);
  // Someone may have opened it while the token walked up. Then there is nothing to ask.
  const shut = doors.filter((door) => door.ds !== CONST.WALL_DOOR_STATES.OPEN);
  if (!shut.length) return true;
  if (!shut.every(openable)) return false;
  // Tokens dragged together are asked about a door once between them.
  if (shut.some((door) => declined.has(door.id))) return false;
  // Where opening a door is an action, it is the end of this move.
  const ends = guarded('door action', () => actionEndsMove(token), false);
  if (!(await ask(token, shut, face, ends))) {
    for (const door of shut) declined.add(door.id);
    return false;
  }
  const source = token.document?._source;
  if (token.destroyed || !source || !samePlace(source, stop)) return false;
  await Promise.all(shut.filter(openable).map((door) => door.update({ ds: CONST.WALL_DOOR_STATES.OPEN })));
  if (ends) {
    await endMoveForAction(token, face);
    return false;
  }
  // The walls the token is tested against are rebuilt as the update lands.
  await new Promise((resolve) => setTimeout(resolve, 80));
  return true;
}
