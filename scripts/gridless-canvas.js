/**
 * The canvas's side of getting about with no grid (see gridless.js for the
 * search itself): where the walls end, whether the token can go straight
 * from one place to another, what can be seen from a place, and putting
 * shapes together.
 *
 * As on a grid, whether a move is allowed is asked of the token, with
 * `token.constrainMovementPath` on the one straight leg, exactly as a drag
 * would. So it is the system's own answer, and for a player it is only
 * stopped by walls they have seen.
 *
 * What can be reached from a place is everything in a straight line from it
 * that no wall is in the way of: core's own movement polygon, the shape it
 * tests a token's moves against. Core tests the middle of a token against
 * walls and nothing else, on a grid or off one, so a place is a point here
 * too, the middle of the token.
 *
 * Shapes are joined, cut and taken from one another with ClipperLib, which
 * core carries for its own polygons.
 */

import { guarded } from './logger.js';
import { wallCorners, circlePoints } from './gridless.js';
import { doorsBetween } from './doors.js';

/** How far off the end of a wall a route turns, as a fraction of a space. */
const CLEARANCE = 0.08;

/** Shapes are worked on in whole numbers; this many to a pixel. */
const SCALE = 4;

/**
 * @typedef {object} Ground   What a token is asked about a gridless scene.
 * @property {{x: number, y: number}} centre   Where the middle of the token is
 * @property {number} perUnit                  Pixels to one unit of distance
 * @property {(point: object) => {x: number, y: number}} positionOf  A token position (top left) for a middle
 * @property {(radius: number) => object[]} corners  The places a route can turn, within a distance of the centre
 * @property {(from: object, to: object) => boolean} sees
 * @property {(point: object, radius: number) => number[]|null} view  What is in a straight line
 *   from a place, within a distance: a closed shape as flat [x0, y0, …]
 */

/**
 * @param {Token} token
 * @param {object} config
 * @param {string} config.action                    Movement action being planned
 * @param {{x: number, y: number}} [config.from]    A token position to start from instead of where it stands
 * @param {object} [config.constrainOptions]        Defaults to the token's drag options
 * @param {boolean} [config.doors=false]            Let a straight leg go through a closed door
 *   the user could open (see doors.js). For planning a route, never for a range.
 * @returns {Ground}
 */
export function makeGround(token, { action, from = null, constrainOptions = null, doors = false }) {
  const grid = canvas.grid;
  const document = token.document;
  const source = from ?? document._source;
  const elevation = source.elevation ?? document._source.elevation ?? 0;

  // Core keeps a token's position in whole pixels, so every place worked with
  // is one where the token's corner is on a whole pixel.
  const pivot = document.getCenterPoint({ x: 0, y: 0 });
  const middle = (point) => ({
    x: Math.round(point.x - pivot.x) + pivot.x,
    y: Math.round(point.y - pivot.y) + pivot.y,
  });
  const positionOf = (point) => ({ x: Math.round(point.x - pivot.x), y: Math.round(point.y - pivot.y) });
  const centre = { x: Math.round(source.x) + pivot.x, y: Math.round(source.y) + pivot.y };

  const level = token.scene?.levels?.get(document._source.level) ?? canvas.level ?? null;
  const bounds = canvas.dimensions.rect;

  const corners = (radius) => {
    const edges = level?.edges ?? canvas.edges;
    if (!edges) return [];
    const area = new PIXI.Rectangle(centre.x - radius, centre.y - radius, radius * 2, radius * 2);
    const walls = [];
    for (const edge of edges.getEdges(area, { includeInnerBounds: false, includeOuterBounds: false })) {
      if (edge.move) walls.push({ a: edge.a, b: edge.b });
    }
    const seen = new Set();
    const found = [];
    for (const corner of wallCorners(walls, Math.max(grid.size * CLEARANCE, 3))) {
      const point = middle(corner);
      if (!bounds.contains(point.x, point.y)) continue;
      if (Math.hypot(point.x - centre.x, point.y - centre.y) > radius) continue;
      const key = `${point.x},${point.y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(point);
    }
    return found;
  };

  // The drag options also carry the GM's "unconstrained movement" toggle.
  const constrain = {
    ...(constrainOptions ?? guarded('constrain options', () => token._getDragConstrainOptions(), {}) ?? {}),
    preview: true,
  };

  // Asking the token is thorough and, on a map crowded with walls, asked
  // thousands of times. Most of the answers are "there is a wall in the way",
  // which core can say several times faster on its own. So core's wall test
  // goes first wherever it is bound to agree with the token: not for a player
  // under token vision, whose preview is only stopped by walls they have
  // seen, and not when walls are being ignored. A line it clears is still put
  // to the token, unless the token's class has left that test as core wrote
  // it and so has nothing to add.
  const wallType = CONFIG.Token.movement.actions[action]?.walls || null;
  const previewed = !!canvas.visibility?.tokenVision && !game.user.isGM;
  const wallsFirst = !!wallType && !previewed && !constrain.ignoreWalls;
  const coreOnly = wallsFirst && (token.constrainMovementPath === foundry.canvas.placeables.Token.prototype.constrainMovementPath);

  // Legs that are only stopped by a door the user could open, and the doors.
  const doorways = new Map();

  const answers = new Map();
  const sees = (a, b) => {
    const origin = positionOf(a);
    const destination = positionOf(b);
    const key = `${origin.x},${origin.y}>${destination.x},${destination.y}`;
    let answer = answers.get(key);
    if (answer === undefined) {
      if (wallsFirst && token.checkCollision(b, { origin: a, type: wallType, mode: 'any' })) answer = false;
      else if (coreOnly) answer = true;
      else {
        const [path] = token.constrainMovementPath([
          { ...origin, elevation, action },
          { ...destination, elevation, action },
        ], constrain);
        const end = path.at(-1);
        // Anything short of arriving exactly is a wall in the way (see navigation.js).
        answer = !!end && (path.length >= 2) && (end.x === destination.x) && (end.y === destination.y);
      }
      if (!answer && doors) {
        const through = guarded('door leg', () => doorsBetween(token, a, b, wallType || 'move'), null);
        if (through) {
          doorways.set(key, through);
          answer = true;
        }
      }
      answers.set(key, answer);
    }
    return answer;
  };

  const backend = CONFIG.Canvas.polygonBackends.move;
  const view = (point, radius) => {
    const origin = { x: point.x, y: point.y, elevation };
    const config = { type: 'move', radius, level: level ?? undefined };
    const polygon = guarded('movement polygon', () => backend.create(origin, config), null);
    const points = polygon?.points;
    return (points?.length >= 6) ? points : null;
  };

  /** The doors a straight leg goes through, if it is one that was let through a door. */
  const doorsOn = (a, b) => {
    const origin = positionOf(a);
    const destination = positionOf(b);
    return doorways.get(`${origin.x},${origin.y}>${destination.x},${destination.y}`) ?? null;
  };

  return { centre, perUnit: grid.size / grid.distance, positionOf, corners, sees, view, doorsOn };
}

/* -------------------------------------------- */
/*  Shapes                                      */
/* -------------------------------------------- */

/** A closed shape as ClipperLib wants it, wound the way that counts as solid. */
function toPath(points) {
  const path = [];
  for (let n = 0; n + 1 < points.length; n += 2) {
    path.push({ X: Math.round(points[n] * SCALE), Y: Math.round(points[n + 1] * SCALE) });
  }
  if (!ClipperLib.Clipper.Orientation(path)) path.reverse();
  return path;
}

const fromPath = (path) => path.flatMap((point) => [point.X / SCALE, point.Y / SCALE]);

function clip(type, subject, other = null) {
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(subject, ClipperLib.PolyType.ptSubject, true);
  if (other?.length) clipper.AddPaths(other, ClipperLib.PolyType.ptClip, true);
  const solution = new ClipperLib.Paths();
  const fill = ClipperLib.PolyFillType.pftNonZero;
  clipper.Execute(type, solution, fill, fill);
  return solution;
}

/** Everything in any of these shapes. */
export const joined = (paths) => (paths.length ? clip(ClipperLib.ClipType.ctUnion, paths) : []);

/** What is in the first set of shapes and not in the second. */
export const without = (paths, taken) => {
  if (!paths.length) return [];
  return taken.length ? clip(ClipperLib.ClipType.ctDifference, paths, taken) : paths;
};

/** What is in both sets of shapes. */
export const shared = (paths, other) => ((paths.length && other.length)
  ? clip(ClipperLib.ClipType.ctIntersection, paths, other) : []);

/**
 * Shapes ready to draw: each an outline and the holes in it, flat [x0, y0, …].
 * @param {object[][]} paths
 * @returns {{outer: number[], holes: number[][]}[]}
 */
export function shapesOf(paths) {
  if (!paths.length) return [];
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(paths, ClipperLib.PolyType.ptSubject, true);
  const tree = new ClipperLib.PolyTree();
  const fill = ClipperLib.PolyFillType.pftNonZero;
  clipper.Execute(ClipperLib.ClipType.ctUnion, tree, fill, fill);
  const shapes = [];
  // An outline's children are its holes; a hole's children are outlines again.
  const walk = (node) => {
    for (const child of node.Childs()) {
      if (child.IsHole()) {
        walk(child);
        continue;
      }
      const holes = [];
      for (const hole of child.Childs()) {
        if (hole.Contour().length >= 3) holes.push(fromPath(hole.Contour()));
        walk(hole);
      }
      if (child.Contour().length >= 3) shapes.push({ outer: fromPath(child.Contour()), holes });
    }
  };
  walk(tree);
  return shapes;
}

/**
 * What can be reached within each of a set of distances, given the places
 * a search got to and what is in view from each.
 *
 * From a place reached with some movement left, everything in a straight line
 * within that much can be reached too. Joined up over every place, that is
 * the whole of what can be reached.
 *
 * @param {{x: number, y: number, cost: number, view: number[]|null}[]} places
 *   The start and the corners reached, each with what is in view from it out
 *   to the furthest distance still left there
 * @param {number[]} distances   Nearest first, in pixels
 * @returns {object[][][]} For each distance, the shapes of everything within it
 */
export function regionsWithin(places, distances) {
  const furthest = distances.at(-1) ?? 0;
  return distances.map((distance) => {
    const parts = [];
    for (const place of places) {
      const left = distance - place.cost;
      if (!place.view || (left < 1)) continue;
      const seen = [toPath(place.view)];
      // The view was taken out to the furthest distance; nearer ones are cut from it.
      if (distance >= furthest) parts.push(...seen);
      else parts.push(...shared(seen, [toPath(circlePoints(place.x, place.y, left))]));
    }
    return joined(parts);
  });
}

/**
 * What this user can see right now, as shapes, or null if they see
 * everything. A player is never shown a range reaching into places they
 * cannot see: its outline would draw the walls for them.
 * @returns {object[][]|null}
 */
export function inSight() {
  if (game.user.isGM || !canvas.visibility?.tokenVision) return null;
  const parts = [];
  for (const vision of canvas.effects?.visionSources ?? []) {
    const points = vision.los?.points ?? vision.shape?.points;
    if (points?.length >= 6) parts.push(toPath(points));
  }
  return joined(parts);
}
