/**
 * Modules that do the same job as this one.
 *
 * Two modules that each draw a movement range, plan a route and ask about a
 * door do not add up to anything useful: neither knows what the other has
 * decided. This module does not try to work round the other. It says so, to
 * the people who can do something about it, when the world loads: a warning
 * to a GM that stays until it is dismissed, and a line in the console for
 * everyone.
 *
 * The same modules are listed as conflicts in module.json, which is where a
 * package declares them. Core shows nothing for a declared conflict in this
 * version, which is why the warning is given here. tools/check.mjs keeps the
 * two lists in step.
 */

import { MODULE_ID } from './constants.js';
import { log } from './logger.js';

/**
 * @typedef {object} Conflict
 * @property {string} id     The other module's id
 * @property {string} name   What it is called, if it cannot be asked
 * @property {string} why    The language key for what the two both do
 */

/** @type {readonly Conflict[]} */
export const CONFLICTS = Object.freeze([
  Object.freeze({ id: 'phils-pf2e-action-colours', name: "Phil's PF2e Action Colours", why: 'S187MOVE.Conflict.ActionColours' }),
]);

/**
 * Which of the modules that do this one's job are switched on.
 * @param {{get: (id: string) => {active?: boolean, title?: string}|undefined}} modules   `game.modules`
 * @param {readonly Conflict[]} [conflicts]
 * @returns {(Conflict & {title: string})[]}
 */
export function activeConflicts(modules, conflicts = CONFLICTS) {
  const found = [];
  for (const conflict of conflicts) {
    const other = modules?.get?.(conflict.id);
    if (other?.active !== true) continue;
    found.push({ ...conflict, title: other.title || conflict.name });
  }
  return found;
}

/**
 * Say so if a module that does this one's job is switched on. For `ready`.
 * @returns {(Conflict & {title: string})[]} The modules that were found
 */
export function warnOfConflicts() {
  const found = activeConflicts(game.modules);
  const ours = game.modules.get(MODULE_ID)?.title ?? MODULE_ID;
  for (const conflict of found) {
    const text = game.i18n.format('S187MOVE.Conflict.Active', {
      theirs: conflict.title,
      ours,
      why: game.i18n.localize(conflict.why),
    });
    log.warn(text);
    // Only a GM can switch a module off, so only a GM is stopped to read this.
    if (game.user.isGM) ui.notifications.warn(text, { permanent: true });
  }
  return found;
}
