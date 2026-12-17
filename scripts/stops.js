/**
 * A route that stops short on purpose.
 *
 * Two things in a token's way can be got past by the person moving it: a
 * closed door they could open (doors.js), and, where the game has a way to do
 * it, an enemy standing in the only way through (tumble.js). A route is
 * planned as far as either, the token walks there, which is as far as core
 * will take it, and then the user is asked. This is what gets the token there,
 * puts the question at the right moment, and sends the token on with the rest
 * of what was dragged: any waypoints placed past the stop, and where the user
 * let go. One stop can follow another, a door behind an enemy or a second
 * door, and each is asked about when the token gets to it.
 */

import { MODULE_ID } from './constants.js';
import { guarded, log } from './logger.js';
import { doorsAsked, doorsBetween, openDoors } from './doors.js';
import { tumbleOffered, tumbleAt } from './tumble.js';

/** How many stops one move may be taken past, one question at a time. */
const MOST_STOPS = 8;

/** How long a token is waited for to get to a stop before the question is dropped, in ms. */
const ARRIVAL_TIMEOUT_MS = 30000;

const samePlace = (a, b) => (Math.abs(a.x - b.x) <= 1) && (Math.abs(a.y - b.y) <= 1);

/* -------------------------------------------- */
/*  What the pathfinder planned                 */
/* -------------------------------------------- */

/**
 * What the route last planned for each token stopped at, noted by the
 * pathfinder. Core only passes on the part of a route it will let the token
 * take, so by the time a token is dropped what it stopped at has to be
 * remembered from here.
 */
const planned = new Map();

/**
 * @param {Token} token
 * @param {{x: number, y: number}} destination   Where the route was going
 * @param {object} [stop]                        What it stopped at first, if anything
 * @param {WallDocument[]|null} [stop.doors]     Closed doors the user could open
 * @param {Token[]|null} [stop.foes]             Enemies there is no way round
 */
export function noteRoutePlan(token, destination, { doors = null, foes = null } = {}) {
  const id = token.document.id;
  if (!doors?.length && !foes?.length) {
    planned.delete(id);
    return;
  }
  planned.set(id, {
    to: { x: destination.x, y: destination.y },
    doors: doors?.length ? doors.map((door) => door.id) : null,
    // Where each stood, so that one that has moved since is not asked about.
    foes: (!doors?.length && foes?.length) ? foes.map((foe) => {
      const source = foe.document._source;
      return { id: foe.document.id, x: source.x, y: source.y };
    }) : null,
  });
}

/** What was noted for a token's route to a destination, if that is the route last planned for it. */
function stopPlan(token, destination) {
  const plan = planned.get(token.document.id);
  return (plan && samePlace(plan.to, destination)) ? plan : null;
}

/* -------------------------------------------- */
/*  When a drag is dropped                      */
/* -------------------------------------------- */

/**
 * What to do about each token when a drag is dropped: the tokens whose route
 * stops at something the user can be asked about, with where they were going.
 * @param {object} contexts   The drag's contexts, by token id (core's own)
 * @param {Token} [dragged]   The token the user has hold of
 * @returns {object[]}
 */
export function stopsAtDrop(contexts, dragged = null) {
  const askDoors = doorsAsked();
  const waiting = [];
  // A rider dragged moves its mount, and the mount is then the only token in
  // the drag. The question is still put about the one the user took hold of.
  const standIn = !!dragged?.document && (Object.keys(contexts ?? {}).length === 1) && !contexts[dragged.document.id];
  for (const context of Object.values(contexts ?? {})) {
    const token = context?.token;
    const beyond = context?.unreachableWaypoints ?? [];
    if (!token?.document || !beyond.length) continue;
    const destination = beyond.at(-1);
    const stop = context.foundPath?.at(-1) ?? token.document._source;
    // Everything the user asked for past the stop: waypoints of their own, and where they let go.
    const rest = beyond.map((waypoint) => ({
      x: waypoint.x,
      y: waypoint.y,
      elevation: waypoint.elevation,
      action: waypoint.action,
      snapped: !!waypoint.snapped,
    }));
    const plan = stopPlan(token, destination);
    let doors = askDoors ? (plan?.doors ?? null) : null;
    const foes = (!doors && plan?.foes)
      ? guarded('tumble offered', () => tumbleOffered(token, plan.foes, destination), null) : null;
    if (!plan && askDoors) {
      // No route was planned (pathfinding is off, say): the door straight ahead, if that is all there is.
      const type = CONFIG.Token.movement.actions[token.document.movementAction]?.walls || 'move';
      const ahead = guarded('door ahead', () => doorsBetween(token, token.document.getCenterPoint(stop),
        token.document.getCenterPoint(destination), type), null);
      doors = ahead ? [ahead[0].id] : null;
    }
    if (!doors && !foes) continue;
    waiting.push({ token, face: standIn ? dragged : token, stop: { x: stop.x, y: stop.y }, rest, doors, foes });
  }
  return waiting;
}

/* -------------------------------------------- */
/*  Getting there, and going on                 */
/* -------------------------------------------- */

/** Wait for a token to finish moving and say whether it ended where it was expected to. */
async function arrived(token, place) {
  const started = performance.now();
  for (;;) {
    if (token.destroyed || !canvas.ready) return false;
    const source = token.document._source;
    const moving = token.animationContexts?.has(token.movementAnimationName)
      || ['pending', 'paused'].includes(token.document.movement?.state);
    if (!moving && samePlace(source, place)) return true;
    if (performance.now() - started > ARRIVAL_TIMEOUT_MS) return false;
    // Not moving and somewhere else: the move went another way, or did not happen.
    if (!moving && (performance.now() - started > 1500)) return false;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

/**
 * Plan the rest of the way from where a token stands.
 * @param {Token} token
 * @param {object[]} rest   The waypoints still to be gone through, the destination last
 * @returns {Promise<object>} The route, origin first (`path`, null if there is
 *   none), and what it stops at next, if it does not get there (`next`)
 */
async function planRest(token, rest) {
  const document = token.document;
  const source = document._source;
  const origin = { x: source.x, y: source.y, elevation: source.elevation, action: document.movementAction };
  const goals = rest.map((waypoint) => ({
    ...waypoint,
    action: waypoint.action ?? document.movementAction,
    elevation: waypoint.elevation ?? source.elevation,
    explicit: true,
  }));
  const goal = goals.at(-1);
  const constrainOptions = guarded('constrain options', () => token._getDragConstrainOptions(), {}) ?? {};
  const job = token.findMovementPath([origin, ...goals], {
    delay: 0,
    constrainOptions,
    measureOptions: guarded('measure options', () => token._getDragMeasureOptions(), {}) ?? {},
    terrainOptions: guarded('terrain options', () => token._getDragTerrainOptions(), {}) ?? {},
  });
  const path = (job?.result ?? await job?.promise) ?? null;
  const plan = stopPlan(token, goal);
  return { origin, goal, path: (path?.length >= 2) ? path : null, constrainOptions, next: plan };
}

/** Send a token along a route that was planned for it. */
async function walk(token, { path, constrainOptions }) {
  if (!path) return;
  const waypoints = path.slice(1).map((waypoint) => ({
    x: waypoint.x,
    y: waypoint.y,
    elevation: waypoint.elevation,
    action: waypoint.action,
    snapped: !!waypoint.snapped,
    explicit: false,
    checkpoint: !!waypoint.checkpoint,
    intermediate: !!waypoint.intermediate,
  }));
  await token.document.move(waypoints, { method: 'dragging', showRuler: true, constrainOptions });
}

/**
 * What is next in a token's way once it has been sent along a planned route:
 * the stop the route ended at, with what is still to be gone through after it.
 * @returns {object|null} As from stopsAtDrop, without the face; null if the route got there
 */
function nextStop(token, { origin, goal, path, next }, rest) {
  if (!next) return null;
  const stop = next.doors ? { doors: next.doors, foes: null }
    : { doors: null, foes: guarded('tumble offered', () => tumbleOffered(token, next.foes, goal), null) };
  if (!stop.doors && !stop.foes) return null;
  // Nowhere to go but the next stop, right here.
  if (!path) return { token, stop: { x: origin.x, y: origin.y }, rest, ...stop };
  const end = path.at(-1);
  if (samePlace(end, goal)) return null;
  // What the route got to is done with; the rest is for after the next stop.
  let reached = 0;
  for (const waypoint of path) if ((reached < rest.length) && samePlace(waypoint, rest[reached])) reached++;
  return { token, stop: { x: end.x, y: end.y }, rest: rest.slice(reached), ...stop };
}

/** What tumble.js is lent to plan and walk the way through an enemy. */
const tools = Object.freeze({ planRest, walk, nextStop });

/** Is this token still on the canvas? */
const present = (token) => !!token && !token.destroyed && !!token.document;

/**
 * One token and what its route stopped at: wait for it to get there, ask, and
 * go on, to the next stop or to where it was going.
 * @param {object} waiting         From stopsAtDrop
 * @param {Set<string>} declined   Doors the user has said to leave shut, for the tokens dropped together
 */
async function seeTo(waiting, declined) {
  for (let count = 0; waiting && (count < MOST_STOPS); count++) {
    const { token, stop, rest } = waiting;
    const face = present(waiting.face) ? waiting.face : token;
    if (!(await arrived(token, stop))) return;

    if (waiting.foes) {
      // Tumbling past an enemy plans and walks its own way through, since
      // that enemy is only out of the way for as long as it takes.
      const went = await tumbleAt({ token, face, stop, rest, foes: waiting.foes }, tools);
      if (went === 'stay') return;
      if (went !== 'clear') {
        waiting = went.next ? { ...went.next, face } : null;
        continue;
      }
    } else if (!(await openDoors({ token, face, stop, doors: waiting.doors }, declined))) return;

    const route = await planRest(token, rest);
    await walk(token, route);
    const next = nextStop(token, route, rest);
    waiting = next ? { ...next, face } : null;
  }
}

/** Tokens are seen to their stops one after another, so two questions are never up at once. */
let queue = Promise.resolve();

/**
 * See each of these tokens past what its route stopped at.
 * @param {object[]} waiting   From stopsAtDrop
 */
export function seeToStops(waiting) {
  const declined = new Set();
  for (const one of waiting) {
    queue = queue.then(() => seeTo(one, declined)).catch((err) => log.warn(`${MODULE_ID}: prompt on the way failed`, err));
  }
}
