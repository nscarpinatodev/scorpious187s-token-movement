/**
 * Pathfinding: the route a drag takes, space by space.
 *
 * Core's `Token#findMovementPath` is a hook, not a pathfinder. On its own it
 * takes the straight line between the waypoints and stops it at the first
 * wall. This fills the hook in, and does two things with it.
 *
 * It looks for a better route when there is one to find: if the straight
 * route is stopped short, the cheapest way round; and if the straight route
 * gets there but crosses something that costs extra (difficult terrain, in
 * dnd5e another creature's space), a cheaper way if there is one. The range
 * overlay prices every space by its cheapest route, so the route a drag shows
 * has to be that route, or the two disagree about what a move costs.
 *
 * And it marks every turn of the route as a waypoint. Core prices and draws a
 * leg as the run of spaces under it, a staircase when the leg is at a shallow
 * angle, but moves the token along the leg itself, straight from one end to
 * the other. With a waypoint on each turn of the staircase the token walks
 * the spaces that were drawn and paid for.
 *
 * Either way the answer is only ever extra waypoints. Core then does
 * everything it always does with a list of waypoints: constrains it, prices
 * it, draws it, moves the token along it.
 *
 * "In the way" is whatever the token's own class says blocks a step (see
 * navigation.js), so this routes round dnd5e's enemy-occupied spaces as well
 * as walls, and a player's route is only bent by walls they have seen.
 *
 * The answer is given straight away. Core treats a pathfinder that answers
 * later as "searching": it draws a dashed line, holds it for at least half a
 * second, and has no route to show or price in the meantime — so the range
 * overlay would have nothing to follow either. A search here takes a few
 * milliseconds, less once the first one of a drag has been paid for, so it is
 * simply done on the spot. Only a search too long for one frame is finished
 * over the following frames.
 *
 * A scene with no grid has no spaces to route through. There a route that is
 * stopped short is taken round the ends of the walls in the way (see
 * gridless.js), and the answer is the same: extra waypoints.
 */

import { SETTINGS } from './constants.js';
import { setting } from './settings.js';
import { log } from './logger.js';
import { makeNavigator } from './navigation.js';
import { findRoute, priceCells, turningPoints } from './reachability.js';
import { diagonalsThisTurn } from './speed.js';
import { route as openRoute } from './gridless.js';
import { makeGround } from './gridless-canvas.js';
import { doorsAsked } from './doors.js';
import { noteRoutePlan } from './stops.js';
import { barrierOn, passageKey } from './barrier.js';

/** Longest a search may run before it is put off to later frames, in ms. */
const SYNC_BUDGET_MS = 30;

/** Longest a put-off search may hold each later frame, in ms. */
const FRAME_BUDGET_MS = 8;

/** A navigator is kept between searches for this long after its last use, in ms. */
const NAVIGATOR_TTL_MS = 3000;

/** How many navigators are kept at once: one for each leg of a drag with waypoints. */
const NAVIGATORS_KEPT = 6;

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const sameSpot = (a, b) => (Math.abs(a.x - b.x) <= 1) && (Math.abs(a.y - b.y) <= 1);

/* -------------------------------------------- */
/*  Keeping what a drag has already worked out  */
/* -------------------------------------------- */

/**
 * During a drag the search is repeated from the same spot for every space the
 * pointer crosses, and most of the work is asking the token "may I take this
 * step, and what does it cost" for the same pairs of spaces. The navigator
 * remembers its answers, so it is kept for as long as it stays true.
 */
const kept = new Map();
let revision = 0;

/** Something that decides where tokens can go has changed. */
export function forgetRoutes() {
  revision++;
  kept.clear();
}

function navigatorFor(token, from, action, options) {
  const doors = doorsAsked();
  const key = [
    token.document.uuid, Math.round(from.x), Math.round(from.y), action, revision,
    JSON.stringify(options.constrainOptions ?? null), doors, barrierOn(), passageKey(token),
  ].join('|');
  const now = performance.now();
  let entry = kept.get(key);
  if (!entry || (now - entry.used >= NAVIGATOR_TTL_MS)) {
    for (const [other, { used }] of kept) if (now - used >= NAVIGATOR_TTL_MS) kept.delete(other);
    kept.delete(key);
    if (kept.size >= NAVIGATORS_KEPT) kept.delete(kept.keys().next().value);
    entry = {
      navigator: makeNavigator(token, {
        action,
        from,
        constrainOptions: options.constrainOptions,
        measureOptions: options.measureOptions,
        terrainOptions: options.terrainOptions,
        doors,
      }),
    };
    kept.set(key, entry);
  }
  entry.used = now;
  return entry.navigator;
}

/* -------------------------------------------- */
/*  The search                                  */
/* -------------------------------------------- */

/** Fill in the fields a partial waypoint leaves to its predecessor. */
function complete(token, waypoints) {
  const source = token.document._source;
  let previous = { x: source.x, y: source.y, elevation: source.elevation, action: token.document.movementAction };
  return waypoints.map((waypoint) => {
    const full = {
      ...waypoint,
      x: Math.round(waypoint.x ?? previous.x),
      y: Math.round(waypoint.y ?? previous.y),
      elevation: waypoint.elevation ?? previous.elevation,
      action: waypoint.action ?? previous.action,
    };
    previous = full;
    return full;
  });
}

/** A lower bound on the number of steps between two spaces. */
function makeHeuristic(grid, goal) {
  if (grid.isSquare) {
    const noDiagonals = grid.diagonals === CONST.GRID_DIAGONALS.ILLEGAL;
    return (offset) => {
      const di = Math.abs(offset.i - goal.i);
      const dj = Math.abs(offset.j - goal.j);
      return noDiagonals ? di + dj : Math.max(di, dj);
    };
  }
  // Hex centres are one grid size apart, so straight-line distance in grid
  // sizes can never exceed the number of steps.
  const target = grid.getCenterPoint(goal);
  return (offset) => {
    const center = grid.getCenterPoint(offset);
    return Math.hypot(center.x - target.x, center.y - target.y) / grid.size;
  };
}

/** Can a leg be laid out on the grid? Teleports and changes of height are left alone. */
function plannable(from, to) {
  if ((from.elevation ?? 0) !== (to.elevation ?? 0)) return false; // routes are planned on the flat
  const config = CONFIG.Token.movement.actions[to.action];
  return !!config && !config.teleport && (config.measure !== false) && !!config.walls;
}

/**
 * Plan one leg, from one waypoint to the next. A generator, so the caller
 * decides how long it may run at a stretch.
 * @param {Token} token
 * @param {object} from
 * @param {object} to
 * @param {object} options           As passed to findMovementPath
 * @param {object} how
 * @param {boolean} how.reached      Does the straight leg get there?
 * @param {boolean} how.search       May a route other than the straight one be looked for?
 * @param {number} how.parity        Diagonal steps taken before this leg, odd or even
 * @returns {Generator<void, {corners: object[], diagonals: number, door?: WallDocument[], stop?: object}|null>}
 *   Waypoints to insert between the two and the diagonal steps the leg takes,
 *   or null to leave the leg as it is. If the leg goes through a closed door
 *   the user could open, `door` is that door, the corners are those on the way
 *   to it and `stop` is the space before it, where the route is to end.
 *   Likewise `foes` when the leg is cut short at an enemy it cannot go round.
 */
function* planLeg(token, from, to, options, { reached, search, parity }) {
  if (!plannable(from, to)) return null;
  const navigator = navigatorFor(token, from, to.action, options);
  const goal = navigator.offsetOf(to);
  if ((goal.i === navigator.start.i) && (goal.j === navigator.start.j)) return null;

  const grid = navigator.grid;
  const unit = grid.distance;
  const rules = { unit, step: navigator.step, edge: navigator.edge, surcharge: navigator.surcharge, startParity: parity };
  // Which way a step goes, by where it leads on the map: on a hex grid the
  // same direction changes the offset differently on odd and even rows.
  const direction = (a, b) => {
    const p = navigator.deltaOf(a);
    const q = navigator.deltaOf(b);
    return `${Math.round(q.x - p.x)},${Math.round(q.y - p.y)}`;
  };

  // The straight leg as core lays it out: the run of spaces it draws, prices
  // and (in dnd5e) tests for creatures in the way.
  let straight = null;
  if (reached) {
    const cells = token.document.getCompleteMovementPath([from, to]).map((step) => navigator.offsetOf(step));
    straight = { cells, ...priceCells(cells, rules) };
  }
  const walkable = !!straight && Number.isFinite(straight.cost);

  // Look for another route if the straight one is stopped short, if one of
  // its steps is not allowed, or if something on it costs extra.
  let route = null;
  if (search && (!walkable || (straight.cost > straight.open + (unit * 1e-6)))) {
    // Far enough to get round most things, short enough that a route which
    // does not exist is given up on quickly.
    const limit = (setting(SETTINGS.maxSpaces) ?? 30) * unit * 2;
    route = yield* findRoute({
      start: navigator.start,
      goal,
      unit,
      // A route that gets there already is only replaced by a cheaper one.
      maxCost: walkable ? Math.min(limit, straight.cost - (unit * 1e-3)) : limit,
      neighbors: navigator.neighbors,
      step: navigator.step,
      edge: navigator.edge,
      surcharge: navigator.surcharge,
      heuristic: makeHeuristic(grid, goal),
      startParity: parity,
      direction,
    });
  }

  let cells = route?.cells ?? (walkable ? straight.cells : null);

  // Nothing gets there, and an enemy is part of why (see barrier.js). Then
  // the route goes as near as it can: the way there would be with the enemy
  // gone, as far as the space in front of it.
  let upToFoes = false;
  if (!cells && navigator.barsSteps()) {
    const through = { ...rules, edge: navigator.edgeThrough };
    let near = null;
    if (search) {
      near = (yield* findRoute({
        start: navigator.start,
        goal,
        unit,
        maxCost: (setting(SETTINGS.maxSpaces) ?? 30) * unit * 2,
        neighbors: navigator.neighbors,
        step: navigator.step,
        edge: navigator.edgeThrough,
        surcharge: navigator.surcharge,
        heuristic: makeHeuristic(grid, goal),
        startParity: parity,
        direction,
      }))?.cells ?? null;
    }
    near ??= (straight && Number.isFinite(priceCells(straight.cells, through).cost)) ? straight.cells : null;
    cells = near;
    upToFoes = !!near;
  }
  if (!cells) return null;

  const waypointAt = (cell) => ({
    ...to,
    ...navigator.positionOf(cell),
    snapped: true,
    explicit: false,
    checkpoint: false,
    intermediate: false,
  });

  // A route may have been let through a closed door (see doors.js). The token
  // can only be taken as far as the door, so the route handed on ends in the
  // space before it, and the door is passed back to be asked about there.
  // (Ending the route there, and not at the far side for core to cut short,
  // is what leaves the token standing squarely in that space.)
  // The same goes for an enemy that cannot be got round: the route ends in
  // the space in front of it, and there is nothing to ask.
  for (let n = 1; n < cells.length; n++) {
    const door = navigator.doorAt(cells[n - 1], cells[n]);
    const foes = (!door && upToFoes) ? navigator.foesAt(cells[n - 1], cells[n]) : null;
    if (!door && !foes) continue;
    const walked = cells.slice(0, n);
    return {
      corners: turningPoints(walked, direction).map(waypointAt),
      diagonals: priceCells(walked, rules).diagonals,
      door,
      foes,
      // Null if it is the very first step: the token is there already.
      stop: (n > 1) ? waypointAt(cells[n - 1]) : null,
    };
  }

  // Only the corners matter: between two corners the route is a straight run
  // of identical steps, which is exactly the line core will draw.
  const corners = turningPoints(cells, direction).map(waypointAt);
  return { corners, diagonals: route ? priceCells(cells, rules).diagonals : straight.diagonals };
}

/**
 * Work out the whole route, leg by leg.
 * @param {Token} token
 * @param {object[]} full         Complete waypoints, origin first
 * @param {object} options        As passed to findMovementPath
 * @param {(waypoints: object[], options: object) => object} findBelow
 * @param {boolean} search        May routes other than the straight one be looked for?
 * @returns {Generator<void, {path: object[], stopped: boolean}|null>} The
 *   route, and whether it was ended short of where it was going on purpose
 *   (at a door, or an enemy); or null to keep the straight one.
 */
function* plan(token, full, options, findBelow, search) {
  const quick = { ...options, delay: 0 };
  const unconstrained = !!options.constrainOptions?.ignoreWalls;
  const expanded = [full[0]];
  let parity = canvas.grid.isSquare ? diagonalsThisTurn(token) % 2 : 0;
  let changed = false;
  let door = null;
  let foes = null;
  let stopped = false;
  for (let n = 1; n < full.length; n++) {
    const from = full[n - 1];
    const to = full[n];
    const legEnd = findBelow([from, to], quick)?.result?.at(-1);
    const reached = !!legEnd && sameSpot(legEnd, to);

    // With walls ignored, whatever stops a leg is not something to go round.
    const leg = (reached || (search && !unconstrained))
      ? yield* planLeg(token, from, to, options, { reached, search, parity })
      : null;
    if (!leg && !reached) {
      // No way round this leg. Hand the rest over as it was, and core will
      // take the route as far as it goes.
      expanded.push(...full.slice(n));
      break;
    }
    if (leg?.door || leg?.foes) {
      // As far as the door, or the enemy, and no further. What is left of the
      // route core shows as out of reach. Past a door it is gone on with once
      // the door is open.
      door = leg.door ?? null;
      foes = door ? null : (leg.foes ?? null);
      expanded.push(...leg.corners);
      if (leg.stop) expanded.push(leg.stop);
      changed = true;
      stopped = true;
      break;
    }
    if (leg) {
      parity = (parity + leg.diagonals) % 2;
      if (leg.corners.length) {
        expanded.push(...leg.corners);
        changed = true;
      }
    }
    expanded.push(to);
  }
  noteRoutePlan(token, full.at(-1), { doors: door, foes });
  if (!changed) return null;

  // One pass over the whole route, so limits that apply to the route as a
  // whole are applied to the whole route.
  const path = findBelow(expanded, quick)?.result ?? null;
  return path ? { path, stopped } : null;
}

/* -------------------------------------------- */
/*  With no grid                                */
/* -------------------------------------------- */

/**
 * What a token says about the ground round one starting place, kept for the
 * length of a drag like a navigator and for the same reason: the search is
 * repeated for every move of the pointer, and most of it is asking whether
 * one corner can be got to from another.
 */
function groundFor(token, from, action, options) {
  const key = [
    'ground', token.document.uuid, Math.round(from.x), Math.round(from.y), action, revision,
    JSON.stringify(options.constrainOptions ?? null),
  ].join('|');
  const now = performance.now();
  let entry = kept.get(key);
  if (!entry || (now - entry.used >= NAVIGATOR_TTL_MS)) {
    for (const [other, { used }] of kept) if (now - used >= NAVIGATOR_TTL_MS) kept.delete(other);
    kept.delete(key);
    if (kept.size >= NAVIGATORS_KEPT) kept.delete(kept.keys().next().value);
    const ground = makeGround(token, { action, from, constrainOptions: options.constrainOptions, doors: doorsAsked() });
    entry = { ground, corners: null };
    kept.set(key, entry);
  }
  entry.used = now;
  return entry;
}

/**
 * Plan one leg on a scene with no grid: the corners to turn at to get round
 * what stops the straight line, and the first door the way goes through if
 * it goes through one; or null if there is no way.
 */
function planOpenLeg(token, from, to, options) {
  if (!plannable(from, to)) return null;
  const entry = groundFor(token, from, to.action, options);
  const { ground } = entry;
  const start = ground.centre;
  const goal = { x: start.x + (Math.round(to.x) - Math.round(from.x)), y: start.y + (Math.round(to.y) - Math.round(from.y)) };

  // As far as a route on a grid may go: enough to get round most things,
  // short enough that a route which does not exist is given up on quickly.
  const limit = (setting(SETTINGS.maxSpaces) ?? 30) * canvas.grid.size * 2;
  if (Math.hypot(goal.x - start.x, goal.y - start.y) > limit) return null;
  entry.corners ??= ground.corners(limit);
  // A corner so far off that the way out to it and back is too long is no use.
  const corners = entry.corners.filter((corner) => Math.hypot(corner.x - start.x, corner.y - start.y)
    + Math.hypot(goal.x - corner.x, goal.y - corner.y) <= limit);

  // Answered now or not at all. What the token has said about the corners is
  // kept, so a search that runs out of time gets further at the next move of
  // the pointer.
  const started = performance.now();
  const search = openRoute({ start, goal, corners, sees: ground.sees, limit });
  let step;
  do step = search.next();
  while (!step.done && (performance.now() - started < SYNC_BUDGET_MS));
  if (!step.done || !step.value) return null;

  // The first leg that was let through a closed door, if any (see doors.js).
  const points = [start, ...step.value.corners, goal];
  let door = null;
  for (let n = 1; (n < points.length) && !door; n++) door = ground.doorsOn(points[n - 1], points[n]);

  return {
    door,
    corners: step.value.corners.map((corner) => ({
      ...to,
      ...ground.positionOf(corner),
      snapped: false,
      explicit: false,
      checkpoint: false,
      intermediate: false,
    })),
  };
}

/**
 * `routeAround` for a scene with no grid. There is nothing to mark on a route
 * that arrives, since a straight leg is walked as it is drawn; only a route
 * that is stopped short is looked at again.
 */
function routeOpenGround(token, waypoints, options, direct, findBelow) {
  if (!Array.isArray(waypoints) || (waypoints.length < 2)) return direct;
  if (!direct || (direct.result === undefined)) return direct;
  if (!setting(SETTINGS.pathfinding) || options.constrainOptions?.ignoreWalls) return direct;

  const given = complete(token, waypoints);
  const destination = given.at(-1);
  noteRoutePlan(token, destination);
  const end = direct.result.at(-1);
  if (end && sameSpot(end, destination)) return direct;

  const started = performance.now();
  const quick = { ...options, delay: 0 };
  const expanded = [given[0]];
  let changed = false;
  let door = null;
  for (let n = 1; n < given.length; n++) {
    const from = given[n - 1];
    const to = given[n];
    const legEnd = findBelow([from, to], quick)?.result?.at(-1);
    if (!(legEnd && sameSpot(legEnd, to))) {
      const leg = planOpenLeg(token, from, to, options);
      if (!leg) {
        // No way round this leg. Hand the rest over as it was.
        expanded.push(...given.slice(n));
        break;
      }
      door ??= leg.door ?? null;
      if (leg.corners.length) {
        expanded.push(...leg.corners);
        changed = true;
      }
    }
    expanded.push(to);
  }
  noteRoutePlan(token, destination, { doors: door });
  if (!changed) return direct;

  const path = findBelow(expanded, quick)?.result;
  log.debug(`pathfinding (no grid): ${path ? 'route planned' : 'no way round'} in `
    + `${(performance.now() - started).toFixed(1)} ms`);
  if (!path) return direct;
  return { result: path, promise: Promise.resolve(path), cancel: () => {} };
}

/**
 * Decide what `Token#findMovementPath` should return.
 * @param {Token} token
 * @param {object[]} waypoints                 As passed to findMovementPath
 * @param {object} options                     As passed to findMovementPath
 * @param {object} direct                      What the class below us returned
 * @param {(waypoints: object[], options: object) => object} findBelow
 *   Calls the class below us again, for a different list of waypoints
 * @returns {object} A TokenFindMovementPathJob
 */
export function routeAround(token, waypoints, options, direct, findBelow) {
  if (!canvas.ready) return direct;
  if (canvas.grid.isGridless) return routeOpenGround(token, waypoints, options, direct, findBelow);
  if (!Array.isArray(waypoints) || (waypoints.length < 2)) return direct;

  // An unfinished job means a pathfinder further down is already at work.
  // It was installed on purpose; leave the route to it.
  if (!direct || (direct.result === undefined)) return direct;

  const given = complete(token, waypoints);
  const destination = given.at(-1);
  noteRoutePlan(token, destination);
  const end = direct.result.at(-1);
  const arrives = !!end && sameSpot(end, destination);

  // A route that arrives is taken as it was found, so one that something
  // further down has already bent keeps its bends. Its turns are still marked.
  const full = arrives ? direct.result.map((waypoint) => ({ ...waypoint })) : given;
  const search = !!setting(SETTINGS.pathfinding);
  if (!arrives && !search) return direct;

  const started = performance.now();
  const work = plan(token, full, options, findBelow, search);
  const finish = (planned, how) => {
    let path = planned?.path ?? null;
    // Never trade a route that arrives for one that does not, unless stopping
    // short is the point: core will walk a token through an enemy.
    const last = path?.at(-1);
    if (path && arrives && !planned.stopped && !(last && sameSpot(last, destination))) path = null;
    if (!arrives || path) {
      log.debug(`pathfinding: ${path ? 'route planned' : 'no way round'} in `
        + `${(performance.now() - started).toFixed(1)} ms (${how})`);
    }
    return path ?? direct.result;
  };

  // Answer now if at all possible.
  let step;
  do step = work.next();
  while (!step.done && (performance.now() - started < SYNC_BUDGET_MS));
  if (step.done) {
    const path = finish(step.value, 'at once');
    return { result: path, promise: Promise.resolve(path), cancel: () => {} };
  }

  // Too long for one frame: finish it over the next few. Until then core
  // shows the route as far as it is known.
  let cancelled = false;
  const promise = (async () => {
    for (;;) {
      await nextFrame();
      if (cancelled || !canvas.ready) return null;
      const sliceStart = performance.now();
      let result;
      do result = work.next();
      while (!result.done && (performance.now() - sliceStart < FRAME_BUDGET_MS));
      if (result.done) return finish(result.value, 'over several frames');
    }
  })().catch((err) => {
    log.error('pathfinding failed; using the straight route', err);
    return direct.result;
  });

  return {
    result: undefined,
    promise,
    cancel: () => {
      cancelled = true;
      direct.cancel?.();
    },
  };
}
