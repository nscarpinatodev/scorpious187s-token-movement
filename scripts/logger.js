import { MODULE_ID, SETTINGS } from './constants.js';
import { makeLogger } from './lib.js';

// The family's shared logger (scorpious187s-lib). Debug lines follow this
// module's debug setting and stay silent before it is registered.
const base = makeLogger(MODULE_ID, undefined, { debugSetting: SETTINGS.debug });

export const log = {
  info: base.log,
  warn: base.warn,
  error: base.error,
  debug: (...a) => base.debug('[debug]', ...a),
};

/**
 * Run `fn`, and if it throws, log once per `label` and return `fallback`.
 *
 * Everything this module does is cosmetic or advisory. It sits inside core's
 * token animation and drag handlers, so an exception here would otherwise
 * surface as "my token will not move" — far worse than a missing hop.
 */
export const guarded = base.guarded;
