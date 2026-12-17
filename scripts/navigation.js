/**
 * How a token gets from one grid space to the next.
 *
 * Both the range overlay and pathfinding need the same three answers about a
 * pair of adjacent spaces: is the step allowed, what does it cost, and where
 * does the token sit afterwards. A navigator works those out for one token
 * from one starting position, by asking the token itself:
 *
 *  - allowed?  `token.constrainMovementPath` on the one-step path, exactly as
 *    a drag would. That is the system's own answer, so it already includes
 *    whatever the system counts as blocking — walls, surfaces between levels,
 *    dnd5e's enemy-occupied spaces — and core's rule that a player's preview
 *    is only stopped by walls they have actually seen.
 *  - cost?     `document.measureMovementPath` with the token's cost function,
 *    over the terrain core lays along the step, so difficult terrain and
 *    movement-action rules are honoured.
 */

import { guarded } from './logger.js';
import { makeStepMetric, affinePrice } from './reachability.js';
import { doorsBetween } from './doors.js';
import { makeBarrier } from './barrier.js';

/**
 * What a step through a closed door counts as when a route is chosen, in
 * steps over open ground. More than one, so that an open way that is only a
 * little longer is taken first and nobody is asked about a door for nothing.
 * It is only for choosing: what the move costs is still core's figure.
 */
const DOOR_STEP = 3;

/**
 * What a step into an enemy's space counts as when a route is looked for that
 * goes as far as the enemy (see `edgeThrough`), in steps over the same ground.
 */
const FOE_STEP = 2;

/**
 * What a step into the space of an enemy the token has been let past costs,
 * against the same step over open ground (see grantPassage in barrier.js).
 * The space of a creature that has been tumbled through is difficult terrain:
 * every space of it costs double. Ground that is harder going already is not
 * made harder still.
 */
const PASSED_FOE_COST = 2;

/**
 * Where the regions that do something are: a box round each, or null for one
 * whose extent cannot be told, which is then taken to be everywhere. A region
 * with nothing switched on in it changes no cost and is left out.
 * @param {Scene} scene
 * @returns {({left: number, right: number, top: number, bottom: number}|null)[]}
 */
function regionBoxes(scene) {
  const boxes = [];
  for (const region of scene?.regions ?? []) {
    if (region.active === false) continue;
    if (!region.behaviors?.some((behavior) => !behavior.disabled)) continue;
    const bounds = guarded('region bounds', () => region.bounds, null);
    const known = !!bounds && [bounds.left, bounds.right, bounds.top, bounds.bottom].every(Number.isFinite);
    boxes.push(known ? { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom } : null);
  }
  return boxes;
}

/**
 * @param {Token} token
 * @param {object} config
 * @param {string} config.action                    Movement action being planned
 * @param {{x: number, y: number}} [config.from]    Start here instead of where the token stands
 * @param {object} [config.constrainOptions]        Defaults to the token's drag options
 * @param {object} [config.measureOptions]          Defaults to the token's drag options
 * @param {object} [config.terrainOptions]          Defaults to the token's drag options
 * @param {boolean} [config.doors=false]            Let a step go through a closed door the user
 *   could open (see doors.js). For planning a route, never for a range.
 */
export function makeNavigator(token, {
  action, from = null, constrainOptions = null, measureOptions = null, terrainOptions = null, doors = false,
}) {
  const grid = canvas.grid;
  const document = token.document;

  // Everything is laid out relative to a snapped starting position. Space
  // centres form a lattice on both square and hex grids, so the token's
  // position for any other space is the start plus the difference of centres.
  const source = from ?? document._source;
  const anchor = document.getSnappedPosition({ x: source.x, y: source.y });
  const tokenCenter = document.getCenterPoint({ x: anchor.x, y: anchor.y });
  const start = grid.getOffset({ x: tokenCenter.x, y: tokenCenter.y });
  const startCenter = grid.getCenterPoint(start);

  const deltas = new Map();
  const deltaOf = (offset) => {
    const key = `${offset.i},${offset.j}`;
    let delta = deltas.get(key);
    if (!delta) {
      const center = grid.getCenterPoint(offset);
      delta = { x: center.x - startCenter.x, y: center.y - startCenter.y };
      deltas.set(key, delta);
    }
    return delta;
  };

  /** The token's top-left position when its reference space is `offset`. */
  const positionOf = (offset) => {
    const delta = deltaOf(offset);
    return { x: Math.round(anchor.x + delta.x), y: Math.round(anchor.y + delta.y) };
  };

  /** The reference space of the token when it stands at `position`. */
  const offsetOf = (position) => {
    const snapped = document.getSnappedPosition({ x: position.x, y: position.y });
    const center = document.getCenterPoint({ x: snapped.x, y: snapped.y });
    return grid.getOffset({ x: center.x, y: center.y });
  };

  // The drag options also carry the GM's "unconstrained movement" toggle.
  const constrain = {
    ...(constrainOptions ?? guarded('constrain options', () => token._getDragConstrainOptions(), {}) ?? {}),
    preview: true,
  };
  // Where the token really is. Core can leave a token a pixel off the grid
  // (see below), and which side of a wall that pixel is on decides everything.
  const actual = { x: Math.round(source.x), y: Math.round(source.y) };
  const startKey = `${start.i},${start.j}`;
  const standingAt = (offset) => (`${offset.i},${offset.j}` === startKey ? actual : positionOf(offset));

  const blocked = (from_, to) => {
    const origin = standingAt(from_);
    const destination = positionOf(to);
    const [path] = token.constrainMovementPath([
      { ...origin, action, snapped: origin !== actual },
      { ...destination, action, snapped: true },
    ], constrain);
    const end = path.at(-1);
    // Anything short of arriving exactly counts as blocked, including by a
    // single pixel. That pixel is what core does when a token's centre would
    // land on a wall: it stops it just short, on the side it came from. A
    // token two spaces wide has its centre on the grid lines, which is where
    // walls are usually drawn, so this is the normal case for Large creatures.
    // Treating the near miss as "arrived" would let the next step leave from
    // on top of the wall, and the token would walk straight through it.
    return !end || (path.length < 2) || (end.x !== destination.x) || (end.y !== destination.y);
  };

  // Price of a step against open ground, straight from core's measurement.
  const costFunction = guarded('movement cost function', () => token._getMovementCostFunction({
    ...(measureOptions ?? token._getDragMeasureOptions?.() ?? {}),
    preview: true,
  }), undefined);

  // Regions can make ground cost more: core's Modify Movement Cost, and
  // whatever a system adds of its own. Core does not hand that to the cost
  // function by itself. It lays terrain along a path first, and the cost
  // function reads it from there, so the same is done for each step. Asked
  // for as a preview, it is core that leaves out the ground a player has not
  // seen, as it does for the cost on their ruler: a route never bends round,
  // and a range is never shaped by, terrain they have not found.
  const laying = {
    ...(terrainOptions ?? guarded('terrain options', () => token._getDragTerrainOptions?.(), {}) ?? {}),
    preview: true,
  };
  // Only worth doing near a region that does something.
  const rough = guarded('regions', () => regionBoxes(token.scene), []);
  const reach = Math.max(grid.sizeX ?? grid.size, grid.sizeY ?? grid.size);
  const span = guarded('token size', () => {
    const size = document.getSize?.();
    return { x: size?.width ?? reach, y: size?.height ?? reach };
  }, { x: reach, y: reach });
  const nearRegion = (a, b) => rough.some((box) => !box || (
    (Math.max(a.x, b.x) + span.x + reach >= box.left) && (Math.min(a.x, b.x) - reach <= box.right)
    && (Math.max(a.y, b.y) + span.y + reach >= box.top) && (Math.min(a.y, b.y) - reach <= box.bottom)));

  /**
   * What a step costs, as a multiple of its length (`times`) and an amount on
   * top (`plus`). Systems price hard going in one of two ways: so many times
   * the distance (core, D&D 5e), or so much more for each space however long
   * the step (5 ft in Pathfinder 2e, where a diagonal can be 5 ft or 10). One
   * measurement cannot tell the two apart, and the difference shows on every
   * other diagonal. So a step that costs more than its length is measured
   * again as if it were twice as long, and the two answers give both parts.
   */
  const priceOf = (from_, to) => {
    const origin = positionOf(from_);
    const destination = positionOf(to);
    let path = [{ ...origin, action }, { ...destination, action }];
    if (rough.length && nearRegion(origin, destination)) {
      path = guarded('terrain on a step', () => token.createTerrainMovementPath(path, laying), null) ?? path;
    }
    const measured = document.measureMovementPath(path, { cost: costFunction });
    return affinePrice(measured.distance, measured.cost, () => (costFunction
      ? document.measureMovementPath(path, {
        cost: (a, b, distance, segment) => costFunction(a, b, distance * 2, segment),
      }).cost
      : NaN));
  };

  const answers = new Map();
  // What each step costs on top of its length (see priceOf). Nothing, for most.
  const extras = new Map();

  // Enemies whose space the token may not move through, where that is the
  // rule and the system leaves it to us (barrier.js), and the steps they bar.
  const barrier = guarded('enemy barrier', () => makeBarrier(token, constrain), null);
  const barred = new Map();
  // Steps into the space of an enemy the token has been let past, and what they cost.
  const crossings = new Map();

  // Steps that are only stopped by a door the user could open, and the doors.
  const doorways = new Map();
  const wallType = CONFIG.Token.movement.actions[action]?.walls || 'move';
  const doorStep = (from_, to) => doorsBetween(token,
    document.getCenterPoint(standingAt(from_)), document.getCenterPoint(positionOf(to)), wallType);

  const bounds = canvas.dimensions.rect;
  const neighbors = (offset) => grid.getAdjacentOffsets(offset).filter((next) => {
    const delta = deltaOf(next);
    return bounds.contains(tokenCenter.x + delta.x, tokenCenter.y + delta.y);
  });

  const keyFor = (from_, to) => `${from_.i},${from_.j}>${to.i},${to.j}`;

  /**
   * 1 on open ground, more on difficult terrain, Infinity if not allowed.
   * Remembered, because a navigator that is kept for the length of a drag is
   * asked about the same pairs of spaces over and over.
   */
  const edge = (from_, to) => {
    const key = keyFor(from_, to);
    let answer = answers.get(key);
    if (answer === undefined) {
      let plus = 0;
      if (!blocked(from_, to)) {
        const price = priceOf(from_, to);
        answer = price.times;
        plus = Number.isFinite(answer) ? price.plus : 0;
      } else {
        const through = doors ? guarded('door step', () => doorStep(from_, to), null) : null;
        if (through) doorways.set(key, through);
        answer = through ? DOOR_STEP : Infinity;
      }
      // A step nothing else stops, into a space an enemy is in.
      const foes = (barrier && Number.isFinite(answer)) ? barrier.at(positionOf(to)) : null;
      if (foes) {
        barred.set(key, { foes, open: answer });
        answer = Infinity;
      } else if (barrier && Number.isFinite(answer) && !doorways.has(key) && barrier.through(positionOf(to))) {
        // Ground that costs more already, either way of counting, is left as it is.
        const through = (plus > 0) ? answer : Math.max(answer, PASSED_FOE_COST);
        crossings.set(key, { open: answer, through });
        answer = through;
      }
      answers.set(key, answer);
      if (plus > 0) extras.set(key, plus);
    }
    return answer;
  };

  /** What a step costs on top of its length times `edge`, in distance units. Nothing, for most. */
  const surcharge = (from_, to) => {
    if (!Number.isFinite(edge(from_, to))) return 0;
    return extras.get(keyFor(from_, to)) ?? 0;
  };

  return {
    grid,
    action,
    anchor,
    start,
    startCenter,
    deltaOf,
    positionOf,
    offsetOf,
    neighbors,
    // The scene's grid carries the world's "Square Grid Diagonals" setting, so
    // the rule in force is whatever the GM has chosen there.
    step: makeStepMetric(grid, CONST.GRID_DIAGONALS),
    edge,
    surcharge,
    /**
     * The same, but with enemies no bar: a step into an enemy's space costs
     * extra and is allowed. For finding how near a route can get to somewhere
     * that enemies shut off, never for a range.
     */
    edgeThrough: (from_, to) => {
      const answer = edge(from_, to);
      const bar = barred.get(keyFor(from_, to));
      return bar ? bar.open * FOE_STEP : answer;
    },
    /** The enemies that bar a step, if that is all that does. */
    foesAt: (from_, to) => barred.get(keyFor(from_, to))?.foes ?? null,
    /**
     * What a step into the space of an enemy the token has been let past
     * costs, `through`, and what it would cost with nobody there, `open`.
     * Null for any other step. Ask `edge` about the step first.
     */
    crossingAt: (from_, to) => crossings.get(keyFor(from_, to)) ?? null,
    /** Has any step asked about so far been barred by an enemy? */
    barsSteps: () => barred.size > 0,
    /** The doors a step goes through, if it is one that was let through a door. */
    doorAt: (from_, to) => doorways.get(keyFor(from_, to)) ?? null,
  };
}
