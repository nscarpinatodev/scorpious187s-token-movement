/**
 * A question put to the person moving a token, about something in its way.
 *
 * It is drawn beside the token it is about, so that it covers neither the
 * token nor what is in front of it, and it shows whose move it is: the token's
 * picture and name. Doors (doors.js) and enemies (tumble.js) both ask this way.
 */

import { guarded } from './logger.js';

/** Width of the question, in px. */
const ASK_WIDTH = 360;

/** Room the question is taken to need, in px, when it is placed clear of the token. */
const ASK_HEIGHT = 220;

/**
 * Where to put the question so that it covers neither the token nor what it
 * is about: under the token if there is room, or else over it.
 */
function placeBeside(token) {
  const view = canvas.app.view.getBoundingClientRect();
  const bounds = token.bounds;
  const from = canvas.stage.worldTransform.apply({ x: bounds.left, y: bounds.top });
  const to = canvas.stage.worldTransform.apply({ x: bounds.right, y: bounds.bottom });
  const gap = Math.max(24, (to.y - from.y) * 0.75);   // clear of what is above or below it
  const middle = view.left + ((from.x + to.x) / 2);
  const left = Math.clamp(middle - (ASK_WIDTH / 2), 8, Math.max(8, window.innerWidth - ASK_WIDTH - 8));
  const under = view.top + to.y + gap;
  const over = view.top + from.y - gap - ASK_HEIGHT;
  if (under + ASK_HEIGHT <= window.innerHeight - 8) return { left, top: under };
  if (over >= 8) return { left, top: over };
  return {};   // no room either way: the middle of the screen, as any dialog
}

/** The picture a token is known by, if it is a still one. */
function portraitOf(token) {
  const stills = [token.document.texture?.src, token.actor?.img];
  return stills.find((src) => src && !foundry.helpers.media.VideoHelper.hasVideoExtension(src)) ?? null;
}

/**
 * Ask something about a token, beside it.
 * @param {Token} token          The token the question is placed by
 * @param {object} how
 * @param {Token} [how.face]     The token to show and name, if it is another (a rider, for its mount)
 * @param {string} how.title
 * @param {string} how.icon      A Font Awesome class for the window
 * @param {string} how.question  Plain text
 * @param {string[]} [how.notes] Plain text, each a line of small print under the question
 * @param {{action: string, label: string, icon?: string, default?: boolean}[]} how.buttons
 * @returns {Promise<string|null>} The action of the button chosen; null if the question was closed
 */
export async function askBeside(token, { face = token, title, icon, question, notes = [], buttons }) {
  const escape = foundry.utils.escapeHTML;
  const portrait = portraitOf(face);
  const picture = portrait
    ? `<img src="${escape(portrait)}" alt="" style="flex:none;width:48px;height:48px;object-fit:contain;border:none;">`
    : '';
  const small = notes.filter(Boolean).map((note) => `<p class="hint">${escape(note)}</p>`).join('');
  const choice = await foundry.applications.api.DialogV2.wait({
    window: { title, icon },
    position: { width: ASK_WIDTH, ...guarded('prompt place', () => placeBeside(token), {}) },
    content: `<div style="display:flex;align-items:center;gap:12px;">${picture}`
      + `<div style="min-width:0;"><strong>${escape(face.document.name ?? '')}</strong>`
      + `<p style="margin:4px 0 0;">${escape(question)}</p></div></div>${small}`,
    buttons,
    rejectClose: false,
  });
  return (typeof choice === 'string') ? choice : null;
}
