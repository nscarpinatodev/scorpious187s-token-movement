import { MODULE_ID, HOOKS, FLAGS, ARMOR_CLASSES, STEP_CLASSES, SETTINGS, GLIDING_ACTIONS } from './constants.js';
import { setting } from './settings.js';
import { SYSTEM_PRESETS, armorCategory, stepCategory } from './systems.js';
import { hasHooves, hasPowerArmor } from './creatures.js';

/** What a token with nothing to say for itself sounds like. */
export const DEFAULT_ARMOR = ARMOR_CLASSES[0];

/** The class set on the token itself in Token Configuration, whatever it is. */
function ownClass(document) {
  return document.flags?.[MODULE_ID]?.[FLAGS.armor];
}

/** The armor class another package supplies through the getArmorClass hook, if any. */
function hookedArmor(document) {
  const result = { armor: null };
  Hooks.callAll(HOOKS.getArmorClass, document, result);
  return ARMOR_CLASSES.includes(result.armor) ? result.armor : null;
}

/** The armor the actor wears, where the game system is known. */
function wornArmor(document) {
  // A system getter may throw on a half-prepared actor; that is not worth
  // losing a step sound over.
  try {
    return armorCategory(SYSTEM_PRESETS[game.system.id]?.armor?.(document.actor));
  } catch {
    return null;
  }
}

/** What the steps of what the actor wears sound like: its armor, or power armor. */
function wornSteps(document) {
  try {
    return stepCategory(SYSTEM_PRESETS[game.system.id]?.armor?.(document.actor));
  } catch {
    return null;
  }
}

/**
 * What a token wears, for the sound of its steps. In order: a class set on the
 * token itself (Token Configuration), one supplied by another package through
 * the getArmorClass hook, the armor its actor wears where the game system is
 * known, and otherwise unarmored.
 *
 * Read fresh each time rather than remembered: it is a handful of property
 * reads, and armor is put on and taken off in the middle of a session.
 *
 * @param {object} token  A Token or a TokenDocument
 * @returns {'unarmored'|'light'|'medium'|'heavy'}
 */
export function armorClassOf(token) {
  const document = token?.document ?? token;
  if (!document) return DEFAULT_ARMOR;
  const own = ownClass(document);
  if (ARMOR_CLASSES.includes(own)) return own;
  return hookedArmor(document) ?? wornArmor(document) ?? DEFAULT_ARMOR;
}

/**
 * What a token's steps sound like: what it wears, that it walks on hooves, or
 * that it is a suit of power armor. In order: a class set on the token
 * itself, one supplied through the getArmorClass hook, hooves for a creature
 * named as a hoofed one, power armor for a token named as a suit of it, what
 * its actor wears (which in Fallout can be power armor too), and otherwise
 * unarmored.
 *
 * A suit of power armor is often a token of its own that a character climbs
 * into. Someone riding moves by what they ride, so it is the suit that walks
 * and the suit that is heard; the rider is carried and makes no sound.
 *
 * Hooves come before worn armor because a horse in barding still walks on
 * hooves; they come after the token's own choice and the hook because those
 * are someone saying otherwise.
 *
 * @param {object} token  A Token or a TokenDocument
 * @returns {'unarmored'|'light'|'medium'|'heavy'|'hooves'|'power'}
 */
export function stepClassOf(token) {
  const document = token?.document ?? token;
  if (!document) return DEFAULT_ARMOR;
  const own = ownClass(document);
  if (STEP_CLASSES.includes(own)) return own;
  return hookedArmor(document)
    ?? (hasHooves(document) ? 'hooves' : null)
    ?? (hasPowerArmor(document) ? 'power' : null)
    ?? wornSteps(document)
    ?? DEFAULT_ARMOR;
}

/**
 * How fast a token travels across the map on foot, in grid spaces per second.
 *
 * Everything walks at the world's walk speed but a suit of power armor, which
 * is heavy and walks at its own, slower one. That goes for the suit as a token
 * of its own and for someone wearing one, and so for whoever rides a suit:
 * a rider is carried at the pace of what carries it. It is never faster than
 * the walk speed, and it is only for going on foot: a suit that flies, flies
 * like anything else.
 *
 * @param {object} token    A Token or a TokenDocument
 * @param {number} speed    The speed it would otherwise travel at
 * @param {string} [action] The movement action; the token's own if not given
 * @returns {number}
 */
export function walkSpeedOf(token, speed, action) {
  const slow = Number(setting(SETTINGS.powerWalkSpeed));
  if (!(slow > 0) || !(slow < speed)) return speed;
  action ??= (token?.document ?? token)?.movementAction;
  if (GLIDING_ACTIONS.includes(action)) return speed;
  return stepClassOf(token) === 'power' ? slow : speed;
}
