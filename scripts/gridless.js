/**
 * Getting about on a scene with no grid.
 *
 * With no spaces to count, movement is measured in a straight line, and the
 * shortest way from one place to another round a set of walls is a string
 * pulled tight: straight from the start to a corner of a wall, straight on to
 * the next corner, and straight to the end. So the only places a route ever
 * turns are just off the ends of walls, and those are the only places that
 * have to be searched.
 *
 * That gives the two things asked for here:
 *
 *  - the range: every corner that can be got to with movement to spare, and
 *    how much is left there. What can be reached is then whatever can be seen
 *    from the start or from one of those corners, within what is left at each
 *    (the shapes are put together in overlay.js);
 *  - a route: the cheapest chain of corners from one place to another.
 *
 * Pure: no Foundry globals, so tools/check.mjs can run it. Whether one place
 * can be got to from another in a straight line is asked of the caller, who
 * asks the token.
 */

const TAU = Math.PI * 2;

/**
 * The places a route can turn: one just off every end of a wall that a route
 * could bend round.
 *
 * Where walls meet, a route can only bend round the corner on its open side,
 * the side where the gap between the walls is more than a half turn; going
 * round the inside of a corner is never shorter than going straight. The
 * free end of a wall is open all the way round. Walls that carry straight on
 * through a point, or that close it in on every side, leave nothing there to
 * turn at.
 *
 * @param {{a: {x: number, y: number}, b: {x: number, y: number}}[]} walls
 * @param {number} clearance   How far off the end of the wall a turn is made, in pixels
 * @returns {{x: number, y: number}[]}
 */
export function wallCorners(walls, clearance) {
  const ends = new Map();
  const add = (end, other) => {
    if ((end.x === other.x) && (end.y === other.y)) return;
    const key = `${Math.round(end.x)},${Math.round(end.y)}`;
    let entry = ends.get(key);
    if (!entry) ends.set(key, entry = { x: end.x, y: end.y, angles: [] });
    entry.angles.push(Math.atan2(other.y - end.y, other.x - end.x));
  };
  for (const wall of walls) {
    add(wall.a, wall.b);
    add(wall.b, wall.a);
  }

  const corners = [];
  for (const end of ends.values()) {
    const angles = end.angles.sort((m, n) => m - n);
    for (let i = 0; i < angles.length; i++) {
      const from = angles[i];
      const to = i + 1 < angles.length ? angles[i + 1] : angles[0] + TAU;
      const gap = to - from;
      if (gap <= Math.PI + 1e-6) continue;
      const middle = from + (gap / 2);
      corners.push({
        x: end.x + (Math.cos(middle) * clearance),
        y: end.y + (Math.sin(middle) * clearance),
      });
    }
  }
  return corners;
}

/**
 * Every corner that can be reached within a distance, and how far each is.
 *
 * A generator, so the caller decides how long it may run at a stretch: it
 * yields what it has settled so far, every `every` questions asked.
 *
 * @param {object} search
 * @param {{x: number, y: number}} search.start
 * @param {number} search.limit                      How far can be gone, in pixels
 * @param {{x: number, y: number}[]} search.corners  Where a route can turn
 * @param {(from: object, to: object) => boolean} search.sees
 *   Can the token go straight from one of these places to another?
 * @param {number} [search.every=48]
 * @returns {Generator<object[], {x: number, y: number, cost: number, via: object|null}[]>}
 *   The start and every corner within reach, nearest first. `cost` is the
 *   distance travelled to get there and `via` the place it was reached from.
 */
export function* reach({ start, limit, corners, sees, every = 48 }) {
  const nodes = [
    { x: start.x, y: start.y, cost: 0, via: null, done: false },
    ...corners.map((corner) => ({ x: corner.x, y: corner.y, cost: Infinity, via: null, done: false })),
  ];
  const settled = [];
  let asked = 0;
  for (;;) {
    let best = null;
    for (const node of nodes) {
      if (!node.done && (node.cost < limit) && (!best || (node.cost < best.cost))) best = node;
    }
    if (!best) break;
    best.done = true;
    settled.push(best);
    const left = limit - best.cost;
    for (const node of nodes) {
      if (node.done) continue;
      const distance = Math.hypot(node.x - best.x, node.y - best.y);
      if ((distance >= left) || (best.cost + distance >= node.cost)) continue;
      if (++asked % every === 0) yield settled;
      if (sees(best, node)) {
        node.cost = best.cost + distance;
        node.via = best;
      }
    }
  }
  return settled;
}

/**
 * The shortest way from one place to another, turning only at corners.
 *
 * @param {object} search
 * @param {{x: number, y: number}} search.start
 * @param {{x: number, y: number}} search.goal
 * @param {{x: number, y: number}[]} search.corners
 * @param {(from: object, to: object) => boolean} search.sees
 * @param {number} [search.limit=Infinity]   Give up on routes longer than this, in pixels
 * @param {number} [search.every=32]
 * @returns {Generator<void, {corners: {x: number, y: number}[], cost: number}|null>}
 *   The corners to turn at, in order, and the length of the route; null if
 *   there is no way within the limit.
 */
export function* route({ start, goal, corners, sees, limit = Infinity, every = 32 }) {
  const toGoal = (point) => Math.hypot(goal.x - point.x, goal.y - point.y);
  const end = { x: goal.x, y: goal.y, cost: Infinity, guess: 0, via: null, done: false, corner: null };
  const nodes = [
    { x: start.x, y: start.y, cost: 0, guess: toGoal(start), via: null, done: false, corner: null },
    ...corners.map((corner) => ({
      x: corner.x, y: corner.y, cost: Infinity, guess: toGoal(corner), via: null, done: false, corner,
    })),
    end,
  ];
  let asked = 0;
  for (;;) {
    let best = null;
    for (const node of nodes) {
      if (node.done || !Number.isFinite(node.cost)) continue;
      if (!best || (node.cost + node.guess < best.cost + best.guess)) best = node;
    }
    if (!best || (best.cost + best.guess > limit)) return null;
    if (best === end) {
      const turns = [];
      for (let node = end.via; node?.via; node = node.via) turns.unshift(node.corner);
      return { corners: turns, cost: end.cost };
    }
    best.done = true;
    for (const node of nodes) {
      if (node.done) continue;
      const cost = best.cost + Math.hypot(node.x - best.x, node.y - best.y);
      if ((cost >= node.cost) || (cost + node.guess > limit)) continue;
      if (++asked % every === 0) yield;
      if (sees(best, node)) {
        node.cost = cost;
        node.via = best;
      }
    }
  }
}

/**
 * A circle as a closed run of straight pieces, flat [x0, y0, x1, y1, …].
 * Fine enough that the pieces are not seen: one every `step` pixels of the
 * rim, within sensible bounds.
 */
export function circlePoints(x, y, radius, step = 14) {
  const count = Math.max(24, Math.min(180, Math.ceil((TAU * radius) / step)));
  const points = [];
  for (let n = 0; n < count; n++) {
    const angle = (TAU * n) / count;
    points.push(x + (Math.cos(angle) * radius), y + (Math.sin(angle) * radius));
  }
  return points;
}
