/**
 * The movement history of a mount.
 *
 * Core keeps a history of what a token has moved this turn, and it is what
 * everything about a turn's movement reads: how much is left for the range,
 * where the ruler's count carries on from, what a turn's trail shows, what an
 * undo steps back through. It is kept for tokens that are in a combat that
 * has begun, and wiped for all of them when a turn starts.
 *
 * A mount is usually not in the combat. Its rider is, and it is the rider's
 * turn the mount moves on: with Scorpious187's Token Mounting, moving the rider
 * who steers moves the mount, and the rider is carried, at no cost. So the
 * movement was being kept nowhere. The mount moved without a history, and all
 * the rider's said was that it had been carried.
 *
 * Here a token that is carrying a combatant keeps its history as though it
 * were one, and has it wiped when a turn starts as theirs are. A mount that
 * is in the combat itself is left entirely to core.
 */

import { guarded, log } from './logger.js';
import { carriesCombatant, mountingActive } from './mounts.js';

const WRAPPED = Symbol.for('scorpious187s-token-movement.history');

/**
 * Have a token that carries a combatant record its movement.
 *
 * The answer is given by the token document's own method, so it is that
 * method that is changed, on whichever document class the system has in
 * place. The class cannot be swapped for one of ours as the Token class is:
 * the world's token documents already exist by the time modules are set up.
 */
export function installMountHistory() {
  const prototype = CONFIG.Token?.documentClass?.prototype;
  const below = prototype?._shouldRecordMovementHistory;
  if ((typeof below !== 'function') || below[WRAPPED]) return;
  const wrapped = function _shouldRecordMovementHistory() {
    if (below.call(this)) return true;
    return guarded('mount history', () => carriesCombatant(this), false);
  };
  wrapped[WRAPPED] = true;
  Object.defineProperty(prototype, '_shouldRecordMovementHistory', { value: wrapped, configurable: true, writable: true });
}

/** Is this token in a combat that has begun, on its own account? */
const fighting = (document) => !!document.combatant?.combat?.started;

/**
 * Wipe the histories core leaves alone. Core wipes every combatant's when a
 * turn starts and when a combat ends. A token outside the combat only has a
 * history because it was carrying someone in it, and a turn starting is the
 * end of that just the same; a mount whose rider has since got off, or whose
 * rider's combat is over, is caught here too.
 *
 * Done by the active GM's client, as core's own wiping is.
 * @param {Combat} combat  The combat whose turn changed, or that ended
 */
export async function wipeCarriedHistories(combat) {
  if (!game.users.activeGM?.isSelf || !mountingActive()) return;
  const scenes = new Set();
  if (combat?.scene) scenes.add(combat.scene);
  for (const combatant of combat?.combatants ?? []) if (combatant.token?.parent) scenes.add(combatant.token.parent);
  if (canvas.scene) scenes.add(canvas.scene);
  for (const scene of scenes) {
    for (const document of scene.tokens) {
      if (!document._source._movementHistory?.length || fighting(document)) continue;
      await document.clearMovementHistory().catch((err) => log.warn(`could not clear ${document.name}'s movement history`, err));
    }
  }
}

export function registerMountHistory() {
  const wipe = (combat) => guarded('mount history wipe', () => { wipeCarriedHistories(combat); });
  Hooks.on('updateCombat', (combat, changed) => {
    if (('turn' in changed) || ('round' in changed)) wipe(combat);
  });
  Hooks.on('deleteCombat', wipe);
  Hooks.on('deleteCombatant', (combatant) => wipe(combatant.parent));
}
