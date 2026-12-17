/**
 * The reachable-space overlay.
 *
 * Shown while a token is dragged (and optionally pinned with a keybinding).
 * The search itself lives in reachability.js and the drawing in
 * overlay-render.js; this file decides what there is to show and when.
 *
 * Whether a step is allowed and what it costs come from the token itself
 * (see navigation.js), so difficult terrain, a system's movement rules and
 * anything a module layers on top are all honoured without this module
 * knowing about any of them.
 *
 * A scene with no grid has no spaces to search or to paint. There the range
 * is worked out from the ends of the walls (gridless.js) and painted as
 * filled areas; everything else in this file is the same for both.
 *
 * During a drag the overlay can answer either of two questions, and which
 * one is the user's choice (see rangeFollowsDrag in speed.js).
 *
 * Where could the pointer be taken next, and at what price? Core routes the
 * last leg of a drag afresh every time the pointer moves, from the last
 * waypoint the user has dropped (or from the start, with none). So that is
 * where the range is measured from, with whatever the route up to that
 * waypoint leaves. A plain drag then shows the same range from pick-up to
 * drop — dragging back towards the start is still a short move, and is
 * coloured as one — and the range only moves on, dimming the spaces that
 * have gone out of reach, when a waypoint fixes part of the route.
 *
 * Or: what is left once the token has got to where the pointer is? Then the
 * range is measured from the end of the route as it stands, with whatever
 * the whole route leaves, and it moves on and shrinks with every space the
 * pointer crosses. That is how a turn is counted in the three-action
 * systems, where a band is an action: a Stride out, and what the other two
 * actions can still reach from there. The price is that a space back towards
 * the start is coloured as a move on from the pointer, not as the short drag
 * it would be.
 */

import { SETTINGS } from './constants.js';
import { setting } from './settings.js';
import { guarded, log } from './logger.js';
import { getMovementRanges, diagonalsThisTurn, bandColors, routeBands, rangeFollowsDrag } from './speed.js';
import { explore, summarisePath, fixedIndex, samePlace } from './reachability.js';
import { bandAt } from './shapes.js';
import { makeNavigator } from './navigation.js';
import { paintRange, clearRange, forgetRange, overlayStyle, routesStyled } from './overlay-render.js';
import { moverOf } from './mounts.js';
import { reach } from './gridless.js';
import { makeGround, regionsWithin, without, shared, shapesOf, inSight } from './gridless-canvas.js';

/** Longest the search may hold a single frame, in ms. */
const FRAME_BUDGET_MS = 9;

/** While a long search runs, redraw what is known so far this often, in ms. */
const PARTIAL_DRAW_MS = 90;

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const keyOf = (offset) => `${offset.i},${offset.j}`;

/**
 * @typedef {object} LivePlan   The part of a drag's route the range is measured after.
 * @property {{x: number, y: number}} from  The last waypoint the user dropped, or the
 *   end of the route when the range follows the pointer
 * @property {string} action                Movement action the drag goes on with
 * @property {number} spent                 Cost of the route up to there, scene units
 * @property {number} diagonals             Diagonal steps the route takes up to there
 */

/**
 * The waypoints this user has dropped during the drag of a token, in order:
 * the fixed part of the route, without the pointer's own position.
 * @returns {object[]|null}  null when core's drag data is not where it is expected
 */
function droppedWaypoints(token) {
  const contexts = token.layer?._draggedToken?.mouseInteractionManager?.interactionData?.contexts;
  const waypoints = contexts?.[token.document.id]?.waypoints;
  return Array.isArray(waypoints) ? waypoints : null;
}

/**
 * Read how much of the route core is planning for this user's drag the range
 * is measured after: up to the last waypoint dropped, or all of it when the
 * range follows the pointer.
 * @param {Token} token
 * @returns {LivePlan|null}
 *   null when the range is still the one from where the token stands: no
 *   waypoint has been dropped, or the pointer has not left the start.
 *
 * While a pathfinder is still searching, core keeps the part of the route it
 * is sure of — up to the last waypoint already reached — and that is what is
 * read here, so the overlay never stops to wait for a search.
 */
function readLivePlan(token) {
  const planned = token._plannedMovement?.[game.user.id];
  if (!planned) return null;
  const path = planned.foundPath ?? [];
  if (path.length < 2) return null;

  const arrived = !planned.unreachableWaypoints?.length;
  const dropped = droppedWaypoints(token);
  const follows = rangeFollowsDrag();
  const index = follows ? path.length - 1 : fixedIndex(path, dropped, arrived);
  if (index === 0) return null;

  // Core has already priced every step of the route, continuing from this
  // turn's movement history, so its numbers are used as they are.
  const grid = canvas.grid;
  const document = token.document;
  const toOffset = (waypoint) => {
    const center = document.getCenterPoint(waypoint);
    return grid.getOffset({ x: center.x, y: center.y });
  };
  const measured = (waypoint) => {
    const config = CONFIG.Token.movement.actions[waypoint.action];
    return !config?.teleport && (config?.measure !== false);
  };
  const { cost, diagonals } = summarisePath(path.slice(0, index + 1), { toOffset, measured, square: grid.isSquare });

  // A waypoint dropped back on the start, having gone nowhere, fixes nothing.
  // Where the waypoint is, is asked of the waypoint itself when it can be:
  // the path's own copy may be the one core stopped a pixel short.
  const reached = path[index];
  const at = (follows ? null : dropped?.findLast((waypoint) => samePlace(waypoint, reached))) ?? reached;
  if ((cost === 0) && samePlace(at, path[0])) return null;

  // The leg still to come is made in whatever action the drag is in now.
  const action = token._getDragMovementAction?.() ?? reached.action;
  return { from: { x: at.x, y: at.y }, action, spent: cost, diagonals };
}

/**
 * Where the spaces a token covers lie, relative to its own centre. Worked
 * out once per drag: asking core for a token's footprint is not cheap, and
 * the route asks it for every step.
 */
function footprintOf(token) {
  const grid = canvas.grid;
  const document = token.document;
  const source = document._source;
  const anchor = document.getSnappedPosition({ x: source.x, y: source.y });
  const center = document.getCenterPoint({ x: anchor.x, y: anchor.y });
  let occupied = guarded('token footprint',
    () => document.getOccupiedGridSpaceOffsets({ x: anchor.x, y: anchor.y }), []);
  if (!occupied?.length) occupied = [grid.getOffset({ x: center.x, y: center.y })];
  return occupied.map((offset) => {
    const point = grid.getCenterPoint(offset);
    return { x: point.x - center.x, y: point.y - center.y };
  });
}

/**
 * The route being dragged, as shapes to draw: the spaces it crosses and the
 * centre of each step. The part that can be reached is split by band, so
 * each stretch can be drawn in the colour of the band its distance falls in;
 * the part that cannot be reached is kept apart.
 * @returns {{strips: {color: number, alpha: number, polygons: object[][]}[], blocked: object[][],
 *   steps: object[], signature: string}|null}
 */
function readRoute(token, footprint) {
  const planned = token._plannedMovement?.[game.user.id];
  if (!planned) return null;
  const found = planned.foundPath ?? [];
  const unreachable = planned.unreachableWaypoints ?? [];
  if ((found.length < 2) && !unreachable.length) return null;

  const grid = canvas.grid;
  const document = token.document;
  const action = token._getDragMovementAction?.() ?? document.movementAction;
  const { ranges, start } = routeBands(token, action);
  const seen = new Set();
  const steps = [];
  const spacesOf = (waypoint, blocked) => {
    const list = [];
    const center = document.getCenterPoint({ x: waypoint.x, y: waypoint.y });
    steps.push({ x: center.x, y: center.y, blocked });
    for (const part of footprint) {
      const offset = grid.getOffset({ x: center.x + part.x, y: center.y + part.y });
      const key = keyOf(offset);
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(grid.getVertices(offset));
    }
    return list;
  };

  // Core has priced every step; adding them up says which band each is in.
  const byBand = new Map();
  let used = start;
  for (const waypoint of found) {
    if (Number.isFinite(waypoint.cost)) used += waypoint.cost;
    const band = bandAt(ranges, used);
    if (!byBand.has(band)) byBand.set(band, { color: band.color, alpha: band.alpha, polygons: [] });
    byBand.get(band).polygons.push(...spacesOf(waypoint, false));
  }
  const strips = [...byBand.values()].filter((strip) => strip.polygons.length);
  const blocked = unreachable.flatMap((waypoint) => spacesOf(waypoint, true));
  return {
    strips,
    blocked,
    steps,
    signature: [
      steps.map((step) => `${Math.round(step.x)},${Math.round(step.y)}${step.blocked ? '!' : ''}`).join(' '),
      strips.map((strip) => `${strip.color.toString(16)}x${strip.polygons.length}`).join(' '),
    ].join('|'),
  };
}

/**
 * The bands to show for one token, and the movement action they are for; null
 * if there is nothing to draw (unknown speed, teleporting…).
 * @param {Token} token
 * @param {LivePlan|null} [live]  Take off what a planned route has used so far
 * @returns {{action: string, ranges: object[], accent: number}|null}
 */
function bandsFor(token, live = null) {
  const action = live?.action ?? token._getDragMovementAction?.() ?? token.document.movementAction;
  const actionConfig = CONFIG.Token.movement.actions[action];
  if (!actionConfig || actionConfig.teleport || (actionConfig.measure === false)) return null;

  let ranges = getMovementRanges(token, action);
  if (!ranges.length) return null;
  const accent = ranges[0].color;

  // Clip absurd speeds so a drag can never stall on the search.
  const cap = (setting(SETTINGS.maxSpaces) ?? 30) * canvas.grid.distance;
  if (ranges.at(-1).distance > cap) {
    log.debug(`range ${ranges.at(-1).distance} clipped to ${cap}`);
    ranges = ranges.map((range) => ({ ...range, distance: Math.min(range.distance, cap) }));
  }

  // What the route has used so far is no longer available. Each band keeps
  // its own colour as it shrinks; a band that is used up drops out.
  if (live) {
    ranges = ranges
      .map((range) => ({ ...range, distance: range.distance - live.spent }))
      .filter((range) => range.distance > 0);
  }
  return { action, ranges, accent };
}

/**
 * The same for a scene with no grid: the bands, and the token's answers
 * about the ground it stands on.
 * @param {Token} token
 * @param {LivePlan|null} [live]
 */
function buildAreaPlan(token, live = null) {
  if (!canvas.ready || !canvas.grid.isGridless) return null;
  const bands = bandsFor(token, live);
  if (!bands) return null;
  const ground = makeGround(token, { action: bands.action, from: live?.from ?? null });
  return { ...bands, ground, distances: bands.ranges.map((range) => range.distance * ground.perUnit) };
}

/**
 * Gather everything the search needs for one token on a grid, or null if
 * there is nothing to draw (unknown speed, teleporting…).
 * @param {Token} token
 * @param {LivePlan|null} [live]  Start from where a planned route has got to
 *   (see LivePlan) instead of from where the token stands.
 */
function buildPlan(token, live = null) {
  if (!canvas.ready) return null;
  const grid = canvas.grid;
  if (grid.isGridless) return null;

  const bands = bandsFor(token, live);
  if (!bands) return null;
  const { action, ranges, accent } = bands;
  const document = token.document;
  const maxCost = ranges.at(-1)?.distance ?? 0;

  // Laid out from where the token stands, or from the last waypoint dropped.
  const navigator = makeNavigator(token, { action, from: live?.from ?? null });
  const { anchor, start, startCenter, deltaOf } = navigator;

  // The spaces a (possibly large) token covers, relative to its reference space.
  let occupied = guarded('token footprint',
    () => document.getOccupiedGridSpaceOffsets({ x: anchor.x, y: anchor.y }), []);
  if (!occupied?.length) occupied = [start];
  const footprint = occupied.map((offset) => {
    const center = grid.getCenterPoint(offset);
    return { x: center.x - startCenter.x, y: center.y - startCenter.y };
  });

  // Players are only shown spaces they have seen, so the tint never spills
  // into parts of the map that are still unexplored.
  const limited = !game.user.isGM && !!canvas.visibility?.tokenVision;
  const known = (point) => canvas.fog.isPointExplored(point)
    || canvas.visibility.testVisibility(point, { tolerance: 1 });

  return {
    grid,
    action,
    ranges,
    accent,
    footprint,
    limited,
    known,
    deltaOf,
    startCenter,
    // With nothing left there is nothing to search; the caller still paints,
    // because the spaces the route has cost are worth showing.
    search: !ranges.length ? null : {
      start,
      maxCost,
      unit: grid.distance,
      neighbors: navigator.neighbors,
      step: navigator.step,
      edge: navigator.edge,
      surcharge: navigator.surcharge,
      // Under the alternating diagonal rules, carry on counting from the
      // diagonals already taken this turn and along the planned route.
      startParity: (diagonalsThisTurn(token) + (live?.diagonals ?? 0)) % 2,
    },
  };
}

/**
 * Turn a search result into the grid spaces to paint.
 * @returns {Map<string, {offset: object, band: number, vertices: object[]}>}
 */
function collectCells(plan, reached) {
  const { grid, ranges, footprint, limited, known, deltaOf, startCenter } = plan;

  // Which band does each grid space fall in? A large token covers several
  // spaces per position; a space takes the nearest band of any that cover it.
  const epsilon = grid.distance * 1e-6;
  const cells = new Map();
  for (const node of reached.values()) {
    const band = ranges.findIndex((range) => node.cost <= range.distance + epsilon);
    if (band < 0) continue;
    const delta = deltaOf(node);
    for (const part of footprint) {
      const offset = grid.getOffset({
        x: startCenter.x + delta.x + part.x,
        y: startCenter.y + delta.y + part.y,
      });
      const key = keyOf(offset);
      const existing = cells.get(key);
      if (!existing) cells.set(key, { offset, band });
      else if (band < existing.band) existing.band = band;
    }
  }

  // A large token near the edge overhangs the canvas; do not paint out there.
  // And never tint somewhere the player has not seen.
  const bounds = canvas.dimensions.rect;
  for (const [key, cell] of cells) {
    const center = grid.getCenterPoint(cell.offset);
    if (!bounds.contains(center.x, center.y) || (limited && !known(center))) cells.delete(key);
    else cell.vertices = grid.getVertices(cell.offset);
  }
  return cells;
}

class RangeOverlay {
  /** Bumped on every show/clear; a search that finds it changed gives up. */
  #generation = 0;

  /** The token being dragged, while a drag is in progress. */
  #dragged = null;

  /** A token whose range is pinned with the keybinding. */
  #pinned = null;

  /** What the dragged token could reach when the drag began. */
  #baseline = null;

  /** What that search was a search for: the movement action and its bands. */
  #baselineKey = null;

  /** The dragged token's footprint, for laying out the route. */
  #footprint = null;

  /** The planned route the overlay currently reflects ("start" = none). */
  #signature = null;

  /** What was last painted, for `snapshot()`. */
  #painted = null;

  get pinned() {
    return this.#pinned;
  }

  /**
   * Is the route this user is dragging for `token` being drawn here? Core's
   * ruler asks, and stands its own line down when the answer is yes.
   * @param {Token} token
   */
  drawsRouteFor(token) {
    return (this.#dragged === token) && routesStyled();
  }

  onDragStart(token) {
    if (!setting(SETTINGS.rangeOverlay)) return;
    // A passenger's drag goes nowhere, so it is left to core's ruler: no
    // range, and no lit route promising a move that will not happen.
    if (!moverOf(token)) return;
    this.#dragged = token;
    this.#baseline = null;
    this.#footprint = null;
    this.#signature = 'start';
    this.#show(token);
  }

  onDragEnd(token) {
    if (this.#dragged !== token) return;
    this.#dragged = null;
    this.#baseline = null;
    this.#footprint = null;
    this.#signature = null;
    this.refresh();
  }

  #route(token) {
    if (!this.drawsRouteFor(token)) return null;
    this.#footprint ??= footprintOf(token);
    return readRoute(token, this.#footprint);
  }

  /**
   * Core has (re)planned the dragged token's route. Called whenever the
   * token's ruler refreshes, which is often; nothing is recomputed unless the
   * route actually changed.
   */
  onPlanChanged(token) {
    if ((this.#dragged !== token) || !setting(SETTINGS.rangeOverlay)) return;
    const live = readLivePlan(token);
    const route = this.#route(token);
    const signature = live
      ? [Math.round(live.from.x), Math.round(live.from.y), live.action, live.spent.toFixed(3), live.diagonals,
        route?.signature ?? ''].join('|')
      : `start|${route?.signature ?? ''}`;
    if (signature === this.#signature) return;
    this.#signature = signature;
    this.#show(token, live);
  }

  /**
   * A waypoint was dropped or taken back during the drag. The route may be
   * just as it was, in which case core reports nothing, but how much of it
   * is fixed is not.
   */
  onWaypointsChanged() {
    if (this.#dragged) this.onPlanChanged(this.#dragged);
  }

  /** Pin the range of `token`, or unpin if it is already pinned (or null). */
  togglePin(token) {
    this.#pinned = (!token || (this.#pinned === token)) ? null : token;
    this.refresh();
  }

  /** Forget a token that has gone away or been deselected. */
  release(token) {
    if (this.#pinned === token) this.#pinned = null;
    if (this.#dragged === token) this.#dragged = null;
    this.refresh();
  }

  /** Redraw for whatever should currently be showing, or clear. */
  refresh() {
    const token = this.#dragged ?? this.#pinned;
    if (!token || token.destroyed || !setting(SETTINGS.rangeOverlay)) {
      this.clear();
      return;
    }
    // Something the range depends on changed (a wall, a setting, the HUD's
    // colours), so what was reachable at the start of a drag is stale too.
    if (token === this.#dragged) {
      this.#baseline = null;
      this.#show(token, readLivePlan(token));
    } else this.#show(token);
  }

  clear() {
    this.#generation++;
    this.#painted = null;
    if (canvas.ready) clearRange();
  }

  /** Drop all state. Called when the canvas is torn down. */
  reset() {
    this.#generation++;
    this.#dragged = null;
    this.#pinned = null;
    this.#baseline = null;
    this.#footprint = null;
    this.#signature = null;
    this.#painted = null;
    forgetRange();
  }

  /**
   * What is on screen, in plain data. For tests and for other packages.
   * @returns {{style: string, bands: object[], spaces: Record<string, number>, spent: string[],
   *   route: {spaces: number, blocked: number, steps: number}|null}|null}
   *   `spaces` maps "x,y" (the top-left corner of a grid space, in pixels) to
   *   the index of the band it is in. On a scene with no grid `gridless` is
   *   true, `spaces` is empty, and `areas` holds for each band the shapes of
   *   everything within it, with `dimmed` for what a route has put out of reach.
   */
  snapshot() {
    return this.#painted;
  }

  #paint(plan, cells, before, route) {
    const grid = canvas.grid;
    const spent = [];
    const spentKeys = [];
    if (before) {
      for (const [key, cell] of before) {
        if (cells.has(key)) continue;
        spent.push(cell.vertices);
        spentKeys.push(cell.offset);
      }
    }
    const ranges = plan?.ranges ?? [];
    const accent = plan?.accent ?? bandColors()[0];
    paintRange({ ranges, cells, spent, accent, route });

    const corner = (offset) => {
      const point = grid.getTopLeftPoint(offset);
      return `${Math.round(point.x)},${Math.round(point.y)}`;
    };
    const spaces = {};
    for (const cell of cells.values()) spaces[corner(cell.offset)] = cell.band;
    this.#painted = {
      style: overlayStyle(),
      bands: ranges.map((range) => ({ distance: range.distance, color: range.color })),
      spaces,
      spent: spentKeys.map(corner),
      route: route ? {
        spaces: route.strips.reduce((sum, strip) => sum + strip.polygons.length, 0),
        blocked: route.blocked.length,
        steps: route.steps.length,
        colors: route.strips.map((strip) => strip.color),
      } : null,
    };
  }

  /**
   * Run a search across as many frames as it needs.
   * @returns {Promise<Map|null>} The result, or null if it was superseded.
   */
  async #search(plan, generation, onPartial = null) {
    const search = explore(plan.search);
    let lastDraw = performance.now();
    for (;;) {
      const sliceStart = performance.now();
      let result;
      do result = search.next();
      while (!result.done && (performance.now() - sliceStart < FRAME_BUDGET_MS));
      if (result.done) return result.value;
      if (onPartial && (performance.now() - lastDraw > PARTIAL_DRAW_MS)) {
        onPartial(result.value);
        lastDraw = performance.now();
      }
      await nextFrame();
      if ((generation !== this.#generation) || !canvas.ready) return null;
    }
  }

  /**
   * Work out what can be reached on a scene with no grid, over as many
   * frames as it takes.
   * @returns {Promise<{regions: object[][][], places: number}|null>} For each
   *   band the shapes of everything within it; null if it was superseded.
   */
  async #searchArea(plan, generation) {
    const { ground, distances } = plan;
    const limit = distances.at(-1) ?? 0;
    if (!(limit > 0)) return { regions: [], places: 0 };

    let slice = performance.now();
    const carryOn = async () => {
      if (performance.now() - slice < FRAME_BUDGET_MS) return true;
      await nextFrame();
      slice = performance.now();
      return (generation === this.#generation) && canvas.ready;
    };

    // The corners that can be got to, then what is in view from each.
    const search = reach({ start: ground.centre, limit, corners: ground.corners(limit), sees: ground.sees });
    let step = search.next();
    while (!step.done) {
      if (!(await carryOn())) return null;
      step = search.next();
    }
    const places = [];
    for (const place of step.value) {
      if (!(await carryOn())) return null;
      places.push({ x: place.x, y: place.y, cost: place.cost, view: ground.view(place, limit - place.cost) });
    }

    let regions = regionsWithin(places, distances);
    const sight = inSight();
    if (sight) regions = regions.map((region) => shared(region, sight));
    return { regions, places: places.length };
  }

  /**
   * @param {object|null} plan     From buildAreaPlan
   * @param {{regions: object[][][], places: number}} area
   * @param {{regions: object[][][]}|null} before  What could be reached when the drag began
   */
  #paintArea(plan, area, before) {
    const ranges = plan?.ranges ?? [];
    const accent = plan?.accent ?? bandColors()[0];
    const regions = area?.regions ?? [];
    const whole = regions.at(-1) ?? [];

    // What each band adds to the one inside it.
    const rings = [];
    regions.forEach((region, band) => {
      const shapes = shapesOf(band ? without(region, regions[band - 1]) : region);
      if (shapes.length) rings.push({ band, shapes });
    });
    // A line where one band gives way to the next; the outside has its own edge.
    const outermost = rings.at(-1)?.band;
    const within = rings
      .filter((ring) => ring.band !== outermost)
      .map((ring) => ({ band: ring.band, shapes: shapesOf(regions[ring.band]) }));
    const lost = before ? shapesOf(without(before.regions.at(-1) ?? [], whole)) : [];

    paintRange({ ranges, accent, route: null, area: { rings, within, whole: shapesOf(whole), spent: lost } });
    this.#painted = {
      style: overlayStyle(),
      gridless: true,
      bands: ranges.map((range) => ({ distance: range.distance, color: range.color })),
      spaces: {},
      spent: [],
      // Everything within each band, as outlines with their holes.
      areas: regions.map((region, band) => ({
        distance: ranges[band]?.distance, color: ranges[band]?.color, shapes: shapesOf(region),
      })),
      dimmed: lost,
      places: area?.places ?? 0,
      route: null,
    };
  }

  /** The range on a scene with no grid. The same steps as on a grid, with areas for spaces. */
  async #showArea(token, live, generation) {
    const started = performance.now();
    const dragging = this.#dragged === token;
    let before = dragging ? this.#baseline : null;

    if (!live || (dragging && !before)) {
      const plan = buildAreaPlan(token);
      if (!plan) {
        this.clear();
        return;
      }
      const key = ['area', plan.action, ...plan.ranges.map((range) => `${range.distance}:${range.color}`)].join('|');
      if (!live && before && (key === this.#baselineKey)) {
        this.#paintArea(plan, before, null);
        return;
      }
      const area = await this.#searchArea(plan, generation);
      if (!area || !canvas.ready) return;
      if (dragging) {
        this.#baseline = before = area;
        this.#baselineKey = key;
      }
      if (!live) {
        this.#paintArea(plan, area, null);
        log.debug(`range: ${area.places} places in ${(performance.now() - started).toFixed(1)} ms`);
        return;
      }
    }

    const plan = buildAreaPlan(token, live);
    if (!plan) {
      this.clear();
      return;
    }
    const area = await this.#searchArea(plan, generation);
    if (!area || !canvas.ready) return;
    this.#paintArea(plan, area, before);
    log.debug(`range after route (${live.spent} used): ${area.places} places in `
      + `${(performance.now() - started).toFixed(1)} ms`);
  }

  /**
   * @param {Token} token
   * @param {LivePlan|null} [live]  The drag's planned route, if it has one
   */
  async #show(token, live = null) {
    const generation = ++this.#generation;
    try {
      if (canvas.ready && canvas.grid.isGridless) {
        await this.#showArea(token, live, generation);
        return;
      }
      const started = performance.now();
      const dragging = this.#dragged === token;
      const route = dragging ? this.#route(token) : null;
      let before = dragging ? this.#baseline : null;

      // The range from where the token stands. Always what a pinned range
      // shows; during a drag it is also what the route is compared against.
      if (!live || (dragging && !before)) {
        const plan = buildPlan(token);
        if (!plan) {
          // No range to show (unknown speed, say), but the route still is.
          if (route) this.#paint(null, new Map(), null, route);
          else this.clear();
          return;
        }
        // In a plain drag only the route changes from one pointer step to
        // the next, not the range under it. What was found at pick-up is
        // used again for as long as it answers the same question.
        const key = [plan.action, ...plan.ranges.map((range) => `${range.distance}:${range.color}`)].join('|');
        if (!live && before && (key === this.#baselineKey)) {
          this.#paint(plan, before, null, route);
          return;
        }
        // Usually done well inside one frame. A very fast token on a busy map
        // is spread across several instead of freezing the drag, and the
        // nearer bands are painted as soon as they are known.
        const reached = await this.#search(plan, generation,
          live ? null : (partial) => this.#paint(plan, collectCells(plan, partial), null, route));
        if (!reached || !canvas.ready) return;
        const cells = collectCells(plan, reached);
        if (dragging) {
          this.#baseline = before = cells;
          this.#baselineKey = key;
        }
        if (!live) {
          this.#paint(plan, cells, null, route);
          log.debug(`range: ${reached.size} spaces in ${(performance.now() - started).toFixed(1)} ms`);
          return;
        }
      }

      // The range from the last waypoint dropped, with what the route up to
      // it leaves. No partial painting here: a half-finished search would
      // show spaces as lost that are merely not reached yet.
      const plan = buildPlan(token, live);
      if (!plan) {
        if (route) this.#paint(null, new Map(), null, route);
        else this.clear();
        return;
      }
      const reached = plan.search ? await this.#search(plan, generation) : new Map();
      if (!reached || !canvas.ready) return;
      this.#paint(plan, collectCells(plan, reached), before, route);
      log.debug(`range after route (${live.spent} used): ${reached.size} spaces in `
        + `${(performance.now() - started).toFixed(1)} ms`);
    } catch (err) {
      log.error('range overlay failed', err);
      guarded('range overlay cleanup', () => clearRange());
    }
  }
}

export const rangeOverlay = new RangeOverlay();
