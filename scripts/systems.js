/**
 * Where each game system keeps a token's speed.
 *
 * A preset is a list of candidate data paths on the actor, tried in order.
 * `{action}` is replaced by the token's movement action after `aliases` are
 * applied (pf2e calls walking speed "land"). `unit` says whether the number
 * is in scene distance units or in grid spaces. `bands` are the multiples of
 * that speed worth drawing: a move and a dash by default, three Strides for
 * the three-action systems. `colors` gives those bands colours of the
 * system's own, used when the colour scheme is left to suit the system: in
 * the three-action systems green, yellow and red for one, two and three
 * actions' worth of movement. `follow` says the range moves on with the
 * pointer during a drag when the user leaves that to the system: in the
 * three-action systems, where a band is an action, what matters as a token
 * is dragged is how many actions are left from where it has got to.
 *
 * `doorAction` says that opening a door is an action of its own in this
 * system (Interact, in the three-action systems), where each band of the range
 * is one action's movement. In combat a token that opens a door on its way
 * therefore stops there: the move it was making is over, the action is spent,
 * and what is left of its turn is counted from the door (see doors.js).
 *
 * `covered` lists the movement actions whose speed is the ground one action
 * covers, not a rate to spend at whatever that action costs. Core charges
 * double for every space crawled, and the three-action systems give a Crawl
 * as the 5 feet it moves you. Left as it is, a prone creature would need two
 * actions for each space. So for these the speed is scaled by what core
 * charges, and one action's band reaches as far as one action goes.
 *
 * `actions` says how many of those bands a creature gets this turn, from
 * what it is suffering from: fewer when slowed or stunned, one more when
 * quickened, none when it cannot move at all. Left out, a creature always
 * gets every band.
 *
 * `barrier` says whose space a creature may not move through, where the
 * system does not tell Foundry so itself (see barrier.js): `foes` whether one
 * actor is another's enemy, `passes` whether it may go through all the same.
 *
 * `tumble` says how a creature may try to move through an enemy's space all
 * the same, where the game has a way (Tumble Through, in Pathfinder and
 * Starfinder 2e; see tumble.js): `roll` makes the check for an actor against
 * the token in its way, and resolves to whether a check was `rolled` at all
 * and its `outcome`, 'success' or 'failure', or null if that cannot be read.
 *
 * `fallback` is a speed, in scene distance units, for every token whose speed
 * the paths do not find: the whole answer in a system that has no speeds,
 * where everyone moves the same distance. The world's Fallback speed
 * setting, when it is set, is used in its place.
 *
 * Values may be a number, a numeric string, or an object carrying the number
 * in `value` or `total` — see `readNumber`.
 *
 * `armor` reads what the actor is wearing, for the step sounds: it returns
 * the system's own word for the armor (see `armorCategory`) or nothing.
 *
 * Verified against installed systems: dnd5e 6.1, pf2e 8.7, sf2e 1.7, D35E 3.1,
 * and fallout 11.17 by reading its source (it was not run).
 * The rest are best-effort from each system's published data model; a path
 * that does not resolve simply falls through to the fallback speed.
 */

/** pf2e and sf2e: the equipped armor item says which category it is in. */
const wornArmorCategory = (actor) => actor?.wornArmor?.category ?? actor?.wornArmor?.system?.category;

/**
 * fallout: what is worn is a set of apparel items, each of a type. Power
 * armor is power armor (and the heaviest armor there is, for anything that
 * only asks the weight); a robot's plating is plate; any other piece of
 * armor is the middle weight; clothing, outfits and headgear are cloth.
 */
function falloutArmor(actor) {
  let worn;
  for (const item of actor?.items ?? []) {
    const system = item?.system;
    if (!system?.equipped) continue;
    if (item.type === 'apparel') {
      if ((system.apparelType === 'powerArmor') || system.powerArmor?.isFrame) return 'heavy power armor';
      if (system.apparelType === 'armor') worn = 'medium';
    } else if (item.type === 'robot_armor') {
      if (system.apparelType === 'plating') return 'heavy';
      worn ??= 'medium';
    }
  }
  return worn;
}

/* -------------------------------------------- */
/*  Pathfinder and Starfinder 2e                */
/* -------------------------------------------- */

/** Conditions under which a creature cannot move from where it is. */
const HELD = ['immobilized', 'grabbed', 'restrained', 'paralyzed', 'petrified', 'unconscious'];

/**
 * How many actions a creature has in a turn in the three-action systems.
 * Three, one more when quickened, less whatever slowed or stunned takes
 * (stunned overrides slowed, so the greater of the two), and none if it is
 * held where it is.
 * @param {{held: boolean, quickened: boolean, slowed: number, stunned: number}} state
 * @returns {number}
 */
export function actionsFromConditions({ held = false, quickened = false, slowed = 0, stunned = 0 }) {
  if (held) return 0;
  return Math.max(3 + (quickened ? 1 : 0) - Math.max(slowed, stunned, 0), 0);
}

/** pf2e and sf2e: read those conditions from the actor. Null for an actor that has none to read. */
function threeActions(actor) {
  if (typeof actor?.hasCondition !== 'function') return null;
  const valueOf = (slug) => (actor.hasCondition(slug)
    ? Math.max(Number(actor.getCondition?.(slug)?.value) || 1, 1) : 0);
  return actionsFromConditions({
    held: HELD.some((slug) => actor.hasCondition(slug)),
    quickened: actor.hasCondition('quickened'),
    slowed: valueOf('slowed'),
    stunned: valueOf('stunned'),
  });
}

/** Creature sizes in the three-action systems, smallest first. */
const SIZES = ['tiny', 'sm', 'med', 'lg', 'huge', 'grg'];

/**
 * May a creature move through the space of another on size alone? A Tiny
 * creature may move through anyone's, and anyone through the space of a
 * creature three sizes larger or smaller than itself.
 * @param {string} mover   The system's word for the size of the one moving
 * @param {string} other
 * @returns {boolean}
 */
export function passesBySize(mover, other) {
  const a = SIZES.indexOf(mover);
  const b = SIZES.indexOf(other);
  if ((a < 0) || (b < 0)) return false;
  return (a === 0) || (Math.abs(a - b) >= 3);
}

/** pf2e and sf2e: enemies are of the other alliance; the dead, and the far bigger or smaller, can be passed. */
const threeActionBarrier = Object.freeze({
  foes: (mover, other) => ((typeof mover?.isEnemyOf === 'function') ? !!mover.isEnemyOf(other) : null),
  passes: (mover, other) => !!other?.isDead || passesBySize(mover?.size, other?.size),
});

/**
 * pf2e and sf2e: Tumble Through, rolled by the system's own action, so that
 * it is the check, the modifiers, the chat card and the visibility of the DC
 * that the table is used to. Starfinder 2e keeps its actions in the same place.
 */
const threeActionTumble = Object.freeze({
  async roll(actor, foe) {
    const action = game.pf2e?.actions?.get?.('tumble-through');
    if (!action) throw new Error('the system has no Tumble Through action to roll');
    const results = await action.use({ actors: [actor], target: foe });
    // Nothing comes back when the roll is called off.
    if (!results?.length) return { rolled: false, outcome: null };
    return { rolled: true, outcome: tumbleOutcome(results[0]?.outcome) };
  },
});

/**
 * What a degree of success means for getting through: a critical is no more
 * than a success, and no less than a failure.
 * @param {string|null|undefined} degree   The system's word for it
 * @returns {'success'|'failure'|null} Null if it is not one of the four
 */
export function tumbleOutcome(degree) {
  if ((degree === 'success') || (degree === 'criticalSuccess')) return 'success';
  if ((degree === 'failure') || (degree === 'criticalFailure')) return 'failure';
  return null;
}

/**
 * The bands a creature with a given number of actions gets: the first so
 * many of the usual ones, or more at the same spacing if it has extra.
 * @param {number[]} bands        The usual multiples of speed, nearest first
 * @param {number|null} actions   Null to leave them as they are
 * @returns {number[]}
 */
export function bandsForActions(bands, actions) {
  if (!Number.isInteger(actions) || (actions < 0) || !bands.length) return bands;
  if (actions <= bands.length) return bands.slice(0, actions);
  const step = bands.at(-1) - (bands.at(-2) ?? 0);
  const longer = [...bands];
  while (longer.length < actions) longer.push(longer.at(-1) + step);
  return longer;
}

export const SYSTEM_PRESETS = Object.freeze({
  dnd5e: {
    paths: [
      'system.attributes.movement.speeds.{action}', // 6.x
      'system.attributes.movement.{action}',        // 5.x and earlier
    ],
    unit: 'distance',
    // The armor the system counted towards AC; natural armor is not worn.
    armor: (actor) => actor?.system?.attributes?.ac?.equippedArmor?.system?.type?.value,
  },
  pf2e: {
    paths: [
      'system.movement.speeds.{action}',
      'system.attributes.speed.total', // legacy, land only
    ],
    // A prone creature crawls, and the system keeps what a Crawl covers beside its land Speed.
    aliases: { walk: 'land', crawl: 'land.crawl', step: 'land.step' },
    covered: ['crawl'],
    unit: 'distance',
    bands: [1, 2, 3],
    // One, two and three actions; and a fourth for a quickened creature.
    colors: [0x4cd964, 0xffd23f, 0xff5a4f, 0x5aa9ff],
    follow: true,
    doorAction: true,
    actions: threeActions,
    barrier: threeActionBarrier,
    tumble: threeActionTumble,
    armor: wornArmorCategory,
  },
  sf2e: {
    paths: [
      'system.movement.speeds.{action}',
      'system.attributes.speed.total',
    ],
    // A prone creature crawls, and the system keeps what a Crawl covers beside its land Speed.
    aliases: { walk: 'land', crawl: 'land.crawl', step: 'land.step' },
    covered: ['crawl'],
    unit: 'distance',
    bands: [1, 2, 3],
    // One, two and three actions; and a fourth for a quickened creature.
    colors: [0x4cd964, 0xffd23f, 0xff5a4f, 0x5aa9ff],
    follow: true,
    doorAction: true,
    actions: threeActions,
    barrier: threeActionBarrier,
    tumble: threeActionTumble,
    armor: wornArmorCategory,
  },
  // Fallout moves by zones, and nobody has a speed: a move takes anyone one
  // zone and a sprint two. A zone is 10 of the scene's distance units, so how
  // big that is on the map is the scene's own business. (The system also
  // works out an "unofficial speed" for gridded play, Agility plus Athletics
  // in spaces, at `system.unofficalSpeed`; a world that plays that way can
  // name it as its speed data path.)
  fallout: {
    paths: [],
    unit: 'distance',
    fallback: 10,
    armor: falloutArmor,
  },
  pf1: {
    paths: ['system.attributes.speed.{action}.total'],
    aliases: { walk: 'land', crawl: 'land' },
    unit: 'distance',
  },
  D35E: {
    paths: ['system.attributes.speed.{action}.total'],
    aliases: { walk: 'land', crawl: 'land' },
    unit: 'distance',
  },
  sfrpg: {
    paths: ['system.attributes.speed.{action}.value'],
    aliases: { walk: 'land', crawl: 'land', fly: 'flying', swim: 'swimming', burrow: 'burrowing', climb: 'climbing' },
    unit: 'distance',
  },
  a5e: {
    paths: ['system.attributes.movement.{action}.distance'],
    unit: 'distance',
  },
  swade: {
    paths: ['system.pace.{action}', 'system.pace', 'system.stats.speed.value'],
    aliases: { walk: 'ground', crawl: 'ground' },
    unit: 'spaces',
  },
});

/**
 * Turn a system's word for a kind of armor into one of this module's classes.
 * Systems agree on the three weights and differ in the rest ("light-barding",
 * "heavyArmor", "natural"), so the weight is looked for inside the word.
 * @param {unknown} value
 * @returns {'unarmored'|'light'|'medium'|'heavy'|null}  null if it names none
 */
export function armorCategory(value) {
  if (typeof value !== 'string') return null;
  const text = value.toLowerCase();
  if (text.includes('unarmo')) return 'unarmored';
  for (const weight of ['heavy', 'medium', 'light']) if (text.includes(weight)) return weight;
  return null;
}

/**
 * What a system's word for what is worn makes a step sound like: power armor
 * where the word says so, and otherwise the weight of the armor.
 * @param {unknown} value
 * @returns {'unarmored'|'light'|'medium'|'heavy'|'power'|null}
 */
export function stepCategory(value) {
  if ((typeof value === 'string') && /power/i.test(value)) return 'power';
  return armorCategory(value);
}

/** Bands drawn when neither the world setting nor the system preset says. */
export const DEFAULT_BANDS = Object.freeze([1, 2]);

/**
 * Parse a "1, 2, 3" style list of speed multiples.
 * @param {unknown} text
 * @returns {number[]|null}  Ascending, de-duplicated, at most four; null if none
 */
export function parseBands(text) {
  if (typeof text !== 'string') return null;
  const values = text.split(/[\s,;]+/).map(Number.parseFloat)
    .filter((value) => Number.isFinite(value) && (value > 0));
  if (!values.length) return null;
  return [...new Set(values)].sort((a, b) => a - b).slice(0, 4);
}

/** The action whose speed stands in when the current action has none. */
export const FALLBACK_ACTION = 'walk';

/**
 * Coerce a looked-up value to a positive finite number, or null.
 * @param {unknown} value
 * @returns {number|null}
 */
export function readNumber(value) {
  if (value && (typeof value === 'object')) value = value.value ?? value.total ?? null;
  if (typeof value === 'string') value = Number.parseFloat(value);
  return (typeof value === 'number') && Number.isFinite(value) && (value > 0) ? value : null;
}

/** Read a dot-path from an object without throwing on a missing branch. */
function getPath(object, path) {
  let current = object;
  for (const key of path.split('.')) {
    if ((current === null) || (current === undefined)) return undefined;
    current = current[key];
  }
  return current;
}

/**
 * Resolve a speed from an actor using a preset.
 * @param {object} actor
 * @param {string} action                          The token's movement action
 * @param {{paths: string[], aliases?: object, unit: string}} preset
 * @returns {{value: number, unit: string, path: string}|null}
 */
export function resolveSpeed(actor, action, preset) {
  if (!actor || !preset?.paths?.length) return null;
  const aliases = preset.aliases ?? {};
  const actions = action === FALLBACK_ACTION ? [action] : [action, FALLBACK_ACTION];
  for (const candidate of actions) {
    const name = aliases[candidate] ?? candidate;
    for (const template of preset.paths) {
      // A path without {action} cannot answer for a specific action, so it is
      // only consulted once we have fallen back to plain walking.
      if (!template.includes('{action}') && (candidate !== FALLBACK_ACTION)) continue;
      const path = template.replaceAll('{action}', name);
      const value = readNumber(getPath(actor, path));
      if (value !== null) return { value, unit: preset.unit, path, action: candidate };
    }
  }
  return null;
}
