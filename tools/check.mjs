/**
 * Pre-flight checks. No dependencies; run with:
 *
 *   node tools/check.mjs
 *   node tools/check.mjs "C:/Program Files/Foundry Virtual Tabletop/resources/app"
 *
 * Two kinds of check:
 *   1. The package is well-formed — manifest parses, every file it names
 *      exists, every setting has its strings, every script parses.
 *   2. The reachability search agrees with Foundry. When a v14 install is
 *      found, its real grid classes are imported and every space within range
 *      is compared against `grid.measurePath`, for each diagonal rule and each
 *      hex layout. Skipped (not failed) when no install is present, as on CI.
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
let passed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    failures.push(`${name}: ${err.message}`);
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
const close = (a, b) => Math.abs(a - b) < 1e-6;

/* ---------------- 1. Package ---------------- */

const manifest = JSON.parse(readFileSync(join(root, 'module.json'), 'utf8'));

check('manifest has no BOM', () => {
  assert(readFileSync(join(root, 'module.json'))[0] !== 0xef, 'module.json starts with a UTF-8 BOM');
});
check('manifest files exist', () => {
  const named = [
    ...(manifest.esmodules ?? []),
    ...(manifest.styles ?? []).map((s) => s.src ?? s),
    ...(manifest.languages ?? []).map((l) => l.path),
  ];
  for (const file of named) assert(existsSync(join(root, file)), `missing ${file}`);
});
check('download URL matches version', () => {
  assert(manifest.download.includes(`/v${manifest.version}/`), `download does not point at v${manifest.version}`);
});

{
  const { CONFLICTS, activeConflicts } = await import(pathToFileURL(join(root, 'scripts/conflicts.js')));
  const words = JSON.parse(readFileSync(join(root, 'lang/en.json'), 'utf8'));
  const worded = (key) => key.split('.').reduce((at, part) => at?.[part], words);

  check('modules that do the same job are declared in the manifest and have words', () => {
    const declared = (manifest.relationships?.conflicts ?? []).map((entry) => entry.id).sort();
    assert(JSON.stringify(declared) === JSON.stringify(CONFLICTS.map((conflict) => conflict.id).sort()),
      `manifest conflicts ${JSON.stringify(declared)}`);
    for (const entry of manifest.relationships?.conflicts ?? []) {
      assert((entry.type === 'module') && (typeof entry.reason === 'string') && entry.reason.length, `${entry.id} has a type and a reason`);
    }
    const active = worded('S187MOVE.Conflict.Active');
    assert(typeof active === 'string', 'the warning has words');
    for (const part of ['{theirs}', '{ours}', '{why}']) assert(active.includes(part), `the warning says ${part}`);
    for (const conflict of CONFLICTS) assert(typeof worded(conflict.why) === 'string', `${conflict.id} says why`);
    assert(!CONFLICTS.some((conflict) => conflict.id === manifest.id), 'not itself');
    assert(!(manifest.relationships?.requires ?? []).some((entry) => CONFLICTS.some((conflict) => conflict.id === entry.id)), 'nothing it needs');
  });

  check('a warning is for a module that is switched on, and no other', () => {
    const world = (entries) => ({ get: (id) => entries[id] });
    const id = CONFLICTS[0].id;
    assert(activeConflicts(world({})).length === 0, 'not installed');
    assert(activeConflicts(world({ [id]: { active: false, title: 'Theirs' } })).length === 0, 'installed and switched off');
    const on = activeConflicts(world({ [id]: { active: true, title: 'Theirs' }, other: { active: true, title: 'Other' } }));
    assert((on.length === 1) && (on[0].id === id) && (on[0].title === 'Theirs'), 'switched on, by its own title');
    assert(activeConflicts(world({ [id]: { active: true } }))[0].title === CONFLICTS[0].name, 'a name to fall back on');
    assert(activeConflicts(null).length === 0 && activeConflicts(undefined).length === 0, 'no modules to ask');
  });
}

const scripts = readdirSync(join(root, 'scripts')).filter((f) => f.endsWith('.js'));
for (const file of scripts) {
  check(`scripts/${file} parses`, () => {
    execFileSync(process.execPath, ['--check', join(root, 'scripts', file)], { stdio: 'pipe' });
  });
}

const {
  SETTINGS, STEP_SOUND_SETS, FLIGHT_SOUND_SETS, SOUND_RHYTHMS, ARMOR_CLASSES, STEP_CLASSES, FLIGHT_CLASSES, FLAGS, MODULE_ID,
} = await import(pathToFileURL(join(root, 'scripts/constants.js')));
const lang = JSON.parse(readFileSync(join(root, 'lang/en.json'), 'utf8'));

check('every setting has a name and hint', () => {
  for (const key of Object.values(SETTINGS)) {
    const entry = lang.S187MOVE.Settings[key];
    assert(entry?.Name && entry?.Hint, `lang/en.json lacks Settings.${key}.Name/Hint`);
  }
});
check('every setting is registered', () => {
  const source = readFileSync(join(root, 'scripts/settings.js'), 'utf8');
  for (const key of Object.keys(SETTINGS)) {
    assert(source.includes(`register(SETTINGS.${key},`), `settings.js never registers ${key}`);
  }
});
check('built-in sounds exist', () => {
  for (const [name, sources] of Object.entries({ ...STEP_SOUND_SETS, ...FLIGHT_SOUND_SETS })) {
    // A sound on every landing needs variants, or a walk is one sample over
    // and over. A stride or a wingbeat is spaced out and can be one recording.
    assert((sources.length >= 2) || (SOUND_RHYTHMS[name]?.every > 0), `${name} needs more than one variant`);
    for (const src of sources) {
      const relative = src.replace(`modules/${MODULE_ID}/`, '');
      assert(existsSync(join(root, relative)), `missing ${relative} (see tools/build-step-sounds.mjs, tools/build-creature-sounds.mjs and tools/gen-sounds.mjs)`);
    }
  }
});
check('every kind of step and of flight has sounds and a token-config label', () => {
  for (const name of STEP_CLASSES) {
    assert(STEP_SOUND_SETS[name], `no step sounds for ${name}`);
    assert(lang.S187MOVE.TokenConfig[FLAGS.armor][name], `lang lacks TokenConfig.armor.${name}`);
  }
  for (const name of FLIGHT_CLASSES) {
    assert((name === 'none') || FLIGHT_SOUND_SETS[name], `no flight sounds for ${name}`);
    assert(lang.S187MOVE.TokenConfig[FLAGS.flight][name], `lang lacks TokenConfig.flight.${name}`);
  }
  for (const flag of [FLAGS.armor, FLAGS.flight]) {
    const entry = lang.S187MOVE.TokenConfig[flag];
    assert(entry.Label && entry.Hint && entry.detect, `lang lacks TokenConfig.${flag} Label, Hint or detect`);
  }
  for (const name of Object.keys(SOUND_RHYTHMS)) {
    assert(STEP_SOUND_SETS[name] || FLIGHT_SOUND_SETS[name], `a rhythm for ${name}, which has no sounds`);
  }
});
check('every armor class has sounds, a setting choice and a token-config label', () => {
  const source = readFileSync(join(root, 'scripts/settings.js'), 'utf8');
  for (const name of ARMOR_CLASSES) {
    assert(STEP_SOUND_SETS[name], `no step sounds for ${name}`);
    assert(source.includes(`${name}: L('stepSoundSet.`), `settings.js offers no ${name} choice`);
    const label = name[0].toUpperCase() + name.slice(1);
    assert(lang.S187MOVE.Settings.stepSoundSet[label], `lang lacks stepSoundSet.${label}`);
    assert(lang.S187MOVE.TokenConfig.armor[name], `lang lacks TokenConfig.armor.${name}`);
  }
  assert(lang.S187MOVE.TokenConfig.armor.detect, 'lang lacks TokenConfig.armor.detect');
});

/* ---------------- 2. Speed presets ---------------- */

const { resolveSpeed, readNumber, parseBands, armorCategory, SYSTEM_PRESETS } = await import(pathToFileURL(join(root, 'scripts/systems.js')));

check('readNumber unwraps values', () => {
  assert(readNumber(30) === 30, 'plain number');
  assert(readNumber('25') === 25, 'numeric string');
  assert(readNumber({ value: 40 }) === 40, '{value}');
  assert(readNumber({ total: 20 }) === 20, '{total}');
  assert(readNumber(0) === null, 'zero is not a speed');
  assert(readNumber(null) === null, 'null');
  assert(readNumber({}) === null, 'empty object');
});
check('armor words map to classes', () => {
  assert(armorCategory('light') === 'light', 'light');
  assert(armorCategory('medium') === 'medium', 'medium');
  assert(armorCategory('heavy') === 'heavy', 'heavy');
  assert(armorCategory('unarmored') === 'unarmored', 'unarmored');
  assert(armorCategory('light-barding') === 'light', 'pf2e barding');
  assert(armorCategory('heavyArmor') === 'heavy', 'camel-cased');
  assert(armorCategory('natural') === null, 'natural armor is not worn');
  assert(armorCategory('shield') === null, 'a shield is not armor');
  assert(armorCategory(undefined) === null, 'nothing worn');
});
check('armor is read where each system keeps it', () => {
  const plate = { system: { attributes: { ac: { equippedArmor: { system: { type: { value: 'heavy' } } } } } } };
  assert(armorCategory(SYSTEM_PRESETS.dnd5e.armor(plate)) === 'heavy', 'dnd5e plate');
  assert(armorCategory(SYSTEM_PRESETS.dnd5e.armor({ system: { attributes: { ac: { equippedArmor: null } } } })) === null, 'dnd5e nothing equipped');
  assert(armorCategory(SYSTEM_PRESETS.dnd5e.armor(null)) === null, 'dnd5e no actor');
  for (const id of ['pf2e', 'sf2e']) {
    assert(armorCategory(SYSTEM_PRESETS[id].armor({ wornArmor: { category: 'medium' } })) === 'medium', `${id} medium`);
    assert(armorCategory(SYSTEM_PRESETS[id].armor({ wornArmor: null })) === null, `${id} nothing worn`);
  }
});

const { sizeClassOf, sizeBeyond, impulseResponse, SIZE_CLASSES, SIZE_EFFECTS } = await import(pathToFileURL(join(root, 'scripts/weight.js')));
check('a recording of something big is weighted from its own size up', () => {
  assert(sizeBeyond('large', null) === 'large', 'a footstep under a Large token');
  assert(sizeBeyond('gargantuan', null) === 'gargantuan', 'a footstep under a Gargantuan token');
  assert(sizeBeyond(null, null) === null, 'a footstep under an ordinary token');
  assert(sizeBeyond('large', 'large') === null, 'a horse as recorded');
  assert(sizeBeyond(null, 'large') === null, 'a pony is not made lighter');
  assert(sizeBeyond('huge', 'large') === 'large', 'one size up from the recording');
  assert(sizeBeyond('gargantuan', 'large') === 'huge', 'two sizes up from the recording');
});
check('a token is weighted by how many spaces it is across', () => {
  const sized = (width, height = width) => ({ width, height });
  assert(sizeClassOf(sized(1)) === null, 'one space');
  assert(sizeClassOf(sized(0.5)) === null, 'half a space');
  assert(sizeClassOf(sized(2)) === 'large', 'two spaces');
  assert(sizeClassOf(sized(3)) === 'huge', 'three spaces');
  assert(sizeClassOf(sized(4)) === 'gargantuan', 'four spaces');
  assert(sizeClassOf(sized(6)) === 'gargantuan', 'more than four');
  assert(sizeClassOf(sized(1, 3)) === 'huge', 'the longer side counts');
  assert(sizeClassOf({ document: sized(2) }) === 'large', 'a placed token, not only its document');
  assert(sizeClassOf(null) === null, 'no token');
  assert(sizeClassOf({}) === null, 'a token with no size');
});
check('each size is weightier than the one before', () => {
  assert(Object.keys(SIZE_EFFECTS).join() === SIZE_CLASSES.join(), 'an effect for every size, and no others');
  let last = { detune: 0, bassDb: 0, wet: 0, tail: 0, trim: 0 };
  for (const name of SIZE_CLASSES) {
    const effect = SIZE_EFFECTS[name];
    assert(effect.detune < last.detune, `${name} is not lower`);
    assert(effect.bassDb > last.bassDb, `${name} has no more bass`);
    assert((effect.wet > last.wet) && (effect.tail > last.tail), `${name} does not ring longer`);
    assert(effect.trim < last.trim, `${name} is not turned down to make room for its bass`);
    last = effect;
  }
});
check('the room a big step rings in dies away and is the same every time', () => {
  const rate = 48000;
  const [left, right] = impulseResponse(rate, 1);
  assert(left.length === right.length, 'two channels of one length');
  assert(Math.abs((left.length / rate) - 1.012) < 0.001, `a second and a short gap, got ${left.length / rate}`);
  assert(left.every(Number.isFinite) && right.every(Number.isFinite), 'finite');
  assert(left.slice(0, 500).every((v) => v === 0), 'silent at first, so the step stays distinct');
  const rms = (x, from, to) => Math.sqrt(x.slice(from, to).reduce((sum, v) => sum + (v * v), 0) / (to - from));
  const early = rms(left, 1000, 5000);
  const late = rms(left, left.length - 4000, left.length);
  assert(early > 0, 'it makes a sound');
  assert(late < early / 200, `the end is far quieter than the start (${early} to ${late})`);
  assert(left.some((v, i) => v !== right[i]), 'left and right differ');
  const again = impulseResponse(rate, 1)[0];
  assert(left.every((v, i) => v === again[i]), 'the same every time');
});

const { armorClassOf } = await import(pathToFileURL(join(root, 'scripts/armor.js')));
check('armor class: the token, then a hook, then the actor, then unarmored', () => {
  const saved = { game: globalThis.game, Hooks: globalThis.Hooks };
  let fromHook = null;
  globalThis.game = { system: { id: 'pf2e' } };
  globalThis.Hooks = { callAll: (name, document, result) => { if (fromHook) result.armor = fromHook; } };
  try {
    const actor = { wornArmor: { category: 'light' } };
    const token = (armor) => ({ flags: armor === undefined ? {} : { [MODULE_ID]: { armor } }, actor });
    assert(armorClassOf(token()) === 'light', 'read from the actor');
    assert(armorClassOf({ document: token() }) === 'light', 'a placed token, not only its document');
    assert(armorClassOf(token('heavy')) === 'heavy', 'the token says heavy');
    assert(armorClassOf(token('')) === 'light', 'a blank choice means go by the actor');
    assert(armorClassOf(token('plate')) === 'light', 'an unknown word is ignored');
    fromHook = 'medium';
    assert(armorClassOf(token()) === 'medium', 'a hook overrules the actor');
    assert(armorClassOf(token('heavy')) === 'heavy', 'the token overrules a hook');
    fromHook = 'tin';
    assert(armorClassOf(token()) === 'light', 'a hook answering nonsense is ignored');
    fromHook = null;
    assert(armorClassOf({ flags: {}, actor: null }) === 'unarmored', 'no actor');
    assert(armorClassOf({ flags: {}, actor: { get wornArmor() { throw new Error('not ready'); } } }) === 'unarmored', 'a throwing actor');
    globalThis.game = { system: { id: 'some-other-system' } };
    assert(armorClassOf(token()) === 'unarmored', 'an unknown system');
    assert(armorClassOf(null) === 'unarmored', 'no token');
  } finally {
    globalThis.game = saved.game; globalThis.Hooks = saved.Hooks;
  }
});
const { namedIn, hasHooves, hasWings, HOOFED_NAMES, WINGED_NAMES } = await import(pathToFileURL(join(root, 'scripts/creatures.js')));
check('hooves and wings are read from whole words of a name', () => {
  for (const name of ['Riding Horse', 'Warhorse', 'two draft horses', 'PONY', 'Giant Elk', 'Nightmare', 'Centaur Trooper']) {
    assert(namedIn(name, HOOFED_NAMES), `${name} has hooves`);
  }
  for (const name of ['Horseshoe Crab', 'Seahorse', 'Oxidiser', 'Wolf', 'Deerstalker', '', undefined, null, 42]) {
    assert(!namedIn(name, HOOFED_NAMES), `${name} has no hooves`);
  }
  for (const name of ['Adult Red Dragon', 'Young Dragons', 'Wyvern', 'Giant Eagle', 'Griffon', 'Bat', 'Pegasus']) {
    assert(namedIn(name, WINGED_NAMES), `${name} has wings`);
  }
  for (const name of ['Dragonborn Fighter', 'Batman', 'Rock', 'Crowbar Thug', 'Wizard']) {
    assert(!namedIn(name, WINGED_NAMES), `${name} has no wings`);
  }
  assert(!namedIn('Horse', []), 'an empty list names nothing');
});
check('a token is what it or its actor is called, and wings are what the token says', () => {
  const token = (name, actorName, flight) => ({ name, actor: actorName ? { name: actorName } : null, flags: flight === undefined ? {} : { [MODULE_ID]: { flight } } });
  assert(hasHooves(token('Bréagh', 'Riding Horse')), 'the actor is a horse');
  assert(hasHooves({ document: token('Riding Horse') }), 'a placed token, not only its document');
  assert(!hasHooves(token('Bréagh', 'Wolf')), 'neither name is hoofed');
  assert(!hasHooves(null), 'no token');
  assert(hasWings(token('Smaug', 'Ancient Red Dragon')), 'the actor is a dragon');
  assert(!hasWings(token('Randal', 'Human Fighter')), 'a man has none');
  assert(hasWings(token('Randal', 'Human Fighter', 'wings')), 'the token says wings');
  assert(!hasWings(token('Smaug', 'Ancient Red Dragon', 'none')), 'the token says silent');
  assert(hasWings(token('Smaug', 'Ancient Red Dragon', '')), 'a blank choice means go by the name');
  assert(!hasWings(null), 'no token');
});

const { stepClassOf } = await import(pathToFileURL(join(root, 'scripts/armor.js')));
check('step class: the token, then a hook, then hooves, then the armor worn', () => {
  const saved = { game: globalThis.game, Hooks: globalThis.Hooks };
  let fromHook = null;
  globalThis.game = { system: { id: 'pf2e' } };
  globalThis.Hooks = { callAll: (name, document, result) => { if (fromHook) result.armor = fromHook; } };
  try {
    const token = (name, armor, worn = null) => ({ name, flags: armor === undefined ? {} : { [MODULE_ID]: { armor } }, actor: { name, wornArmor: worn ? { category: worn } : null } });
    assert(stepClassOf(token('Riding Horse')) === 'hooves', 'a horse walks on hooves');
    assert(stepClassOf(token('Warhorse', undefined, 'heavy-barding')) === 'hooves', 'a horse in barding still does');
    assert(stepClassOf(token('Riding Horse', 'heavy')) === 'heavy', 'the token says heavy');
    assert(stepClassOf(token('Clockwork Mount', 'hooves')) === 'hooves', 'the token says hooves');
    assert(armorClassOf(token('Clockwork Mount', 'hooves', 'light')) === 'light', 'hooves are not armor: what it wears is still read');
    assert(stepClassOf(token('Knight', undefined, 'heavy')) === 'heavy', 'anything else goes by its armor');
    assert(stepClassOf(token('Knight')) === 'unarmored', 'and is unarmored without');
    fromHook = 'medium';
    assert(stepClassOf(token('Riding Horse')) === 'medium', 'a hook overrules the name');
    fromHook = null;
    assert(stepClassOf(null) === 'unarmored', 'no token');
  } finally {
    globalThis.game = saved.game; globalThis.Hooks = saved.Hooks;
  }
});

const { movementSound, soundAt, strideOf } = await import(pathToFileURL(join(root, 'scripts/sounds.js')));
const { POWER_ARMOR_NAMES, hasPowerArmor } = await import(pathToFileURL(join(root, 'scripts/creatures.js')));
const { walkSpeedOf } = await import(pathToFileURL(join(root, 'scripts/armor.js')));
check('power armor is heard as power armor, worn or ridden', () => {
  const saved = { game: globalThis.game, Hooks: globalThis.Hooks };
  const settings = { stepSoundSet: 'auto', stepSound: '', stepWeight: true };
  globalThis.game = { system: { id: 'fallout' }, settings: { get: (id, key) => settings[key] } };
  globalThis.Hooks = { callAll: () => {} };
  try {
    for (const name of ['Power Armor', 'T-60 Power Armour', 'Raider power armor frame', 'X-01', 'Exosuit Mk II', 'T-45s']) {
      assert(namedIn(name, POWER_ARMOR_NAMES), `${name} is power armor`);
    }
    for (const name of ['Powerful Armor of Kings', 'Armor', 'Power Fist', 'T-800', 'XT-45', 'Powder Ganger', '', null]) {
      assert(!namedIn(name, POWER_ARMOR_NAMES), `${name} is not`);
    }
    const token = (name, { width = 1, items = [], flags = {}, actorName = name } = {}) => ({
      name, width, height: width, movementAction: 'walk', flags: { [MODULE_ID]: flags }, actor: { name: actorName, items },
    });
    const worn = (apparelType, equipped = true) => ({ type: 'apparel', system: { apparelType, equipped } });

    // The suit as a token of its own: this is what walks when someone is in it.
    const suit = token('Power Armor', { width: 2 });
    assert(hasPowerArmor(suit) && (stepClassOf(suit) === 'power'), 'a token named as power armor');
    assert(stepClassOf(token('Brynn', { actorName: 'T-51 Power Armor' })) === 'power', "or whose actor is");
    const sound = movementSound(suit);
    assert(sound.kind === 'power' && (sound.sources === STEP_SOUND_SETS.power), 'plays the power armor steps');
    assert(sound.every === SOUND_RHYTHMS.power.every && (sound.every > 0), 'a stride at a time');
    assert(sound.size === null, 'a Large suit is as recorded');
    assert(movementSound(token('Power Armor', { width: 3 })).size === 'large', 'a Huge one is a size up');
    assert(movementSound(suit, 'fly') === null, 'and it does not flap');

    // Worn, in Fallout.
    const wearer = token('Nora', { items: [worn('armor'), worn('powerArmor')] });
    assert(stepClassOf(wearer) === 'power', 'a character in power armor');
    assert(armorClassOf(wearer) === 'heavy', 'whose armor, for anything that asks only the weight, is heavy');
    assert(stepClassOf(token('Nora', { items: [worn('powerArmor', false)] })) === 'unarmored', 'not when it is not on');
    assert(stepClassOf(token('Nora', { items: [worn('armor')] })) === 'medium', 'ordinary armor is ordinary armor');

    // What the token says for itself comes first, either way.
    assert(stepClassOf(token('Power Armor', { flags: { armor: 'light' } })) === 'light', 'a suit told otherwise');
    assert(stepClassOf(token('Dogmeat', { flags: { armor: 'power' } })) === 'power', 'and anything can be told it is one');
    // Hooves are looked for first: a horse in barding still walks on hooves.
    assert(stepClassOf(token('Power Armor Horse')) === 'hooves', 'a horse is a horse');
    // The same in a system with no armor to read.
    globalThis.game.system.id = 'some-other-system';
    assert(stepClassOf(suit) === 'power', 'in any system');

    // Power armor walks at its own, slower pace; nothing else does.
    settings.powerWalkSpeed = 4;
    const randal = token('Randal');
    assert(walkSpeedOf(suit, 6) === 4, 'a suit walks at 4 where the walk speed is 6');
    assert(walkSpeedOf(suit, 6, 'crawl') === 4, 'on foot, whatever the gait');
    assert(walkSpeedOf(randal, 6) === 6, 'a man on foot is not slowed');
    assert(walkSpeedOf(suit, 6, 'fly') === 6, 'a suit that flies, flies like anything else');
    assert(walkSpeedOf(suit, 3) === 3, 'never faster than the walk speed');
    assert(walkSpeedOf({ document: suit }, 6) === 4, 'a placed token, not only its document');
    settings.powerWalkSpeed = 0;
    assert(walkSpeedOf(suit, 6) === 6, '0 switches it off');
    settings.powerWalkSpeed = 4;
    globalThis.game.system.id = 'fallout';
    assert(walkSpeedOf(token('Nora', { items: [worn('powerArmor')] }), 6) === 4, 'someone wearing a suit');
    assert(walkSpeedOf(token('Nora', { items: [worn('armor')] }), 6) === 6, 'but not someone in ordinary armor');
    globalThis.game.system.id = 'some-other-system';

    // A world's own recordings take the place of the built-in steps, once its
    // GM has named a folder and it has been looked into.
    const own = { folder: 'sounds/power-armor', sources: ['sounds/power-armor/a.wav', 'sounds/power-armor/b.wav'], every: 340 };
    settings.powerSounds = 'sounds/power-armor';
    assert(movementSound(suit).sources === STEP_SOUND_SETS.power, 'a folder not looked into yet changes nothing');
    settings.powerSoundList = own;
    const mine = movementSound(suit);
    assert((mine.kind === 'power') && (mine.sources === own.sources) && (mine.every === 340), "the world's own files, at their own pace");
    assert(movementSound(token('Randal')).sources !== own.sources, 'and only for power armor');
    settings.powerSounds = 'sounds/elsewhere';
    assert(movementSound(suit).sources === STEP_SOUND_SETS.power, 'a list made for another folder is not used');
    settings.powerSounds = '';
    assert(movementSound(suit).sources === STEP_SOUND_SETS.power, 'no folder, the built-in steps');
    // A stride is as long as most of the shortest recording, within reason.
    assert(strideOf([0.4, 1.25]) === 340, 'most of the shortest');
    assert(strideOf([0.1]) === 300, 'never a patter');
    assert(strideOf([5]) === 1500, 'never a wait');
    assert(strideOf([]) === SOUND_RHYTHMS.power.every && (strideOf([NaN]) === SOUND_RHYTHMS.power.every), 'lengths unknown: the built-in pace');
  } finally {
    globalThis.game = saved.game; globalThis.Hooks = saved.Hooks;
  }
});
check('what a token sounds like depends on how it is moving', () => {
  const saved = { game: globalThis.game, Hooks: globalThis.Hooks };
  const settings = { stepSoundSet: 'auto', stepSound: '', stepWeight: true };
  globalThis.game = { system: { id: 'dnd5e' }, settings: { get: (id, key) => settings[key] } };
  globalThis.Hooks = { callAll: () => {} };
  try {
    const token = (name, width, movementAction = 'walk', flags = {}) => ({ name, width, height: width, movementAction, flags: { [MODULE_ID]: flags }, actor: { name } });
    const horse = token('Riding Horse', 2);
    const dragon = token('Adult Red Dragon', 3);
    const man = token('Randal', 1);

    const hooves = movementSound(horse);
    assert(hooves.kind === 'hooves', `a horse walking: ${hooves.kind}`);
    assert(hooves.sources === STEP_SOUND_SETS.hooves, 'from the hoof recordings');
    assert(hooves.every === SOUND_RHYTHMS.hooves.every, 'a stride at a time, not a sound on every space');
    assert(hooves.size === null, 'a Large horse is a horse as recorded');
    assert(movementSound(token('Giant Elk', 3)).size === 'large', 'a Huge one is a size up');
    assert(movementSound(horse, 'fly') === null, 'a horse has no wings');
    assert(movementSound(horse, 'swim') === null, 'and swims in silence');

    const walking = movementSound(dragon);
    assert((walking.kind === 'unarmored') && (walking.every === 0), `a dragon on the ground walks: ${walking.kind}`);
    assert(walking.size === 'huge', 'and steps as a Huge creature');
    assert(movementSound(dragon, 'walk').kind === 'unarmored', 'asked about walking outright');
    const flying = movementSound(dragon, 'fly');
    assert(flying.kind === 'wings', 'a dragon flying beats its wings');
    assert(flying.sources === FLIGHT_SOUND_SETS.wings, 'from the wing recordings');
    assert(flying.every === SOUND_RHYTHMS.wings.every, 'a beat at a time');
    assert(flying.size === 'large', 'Huge wings are a size up from the recording');
    assert(movementSound(token('Adult Red Dragon', 3, 'fly')).kind === 'wings', 'the action is the token\'s own when none is given');
    assert(movementSound(dragon, 'burrow') === null, 'no wings under ground');

    assert(movementSound(man, 'fly') === null, 'a man under a Fly spell goes quietly');
    assert(movementSound(token('Randal', 1, 'walk', { flight: 'wings' }), 'fly').kind === 'wings', 'unless the token says he has wings');
    assert(movementSound(token('Adult Red Dragon', 3, 'walk', { flight: 'none' }), 'fly') === null, 'and a dragon told to be silent is');
    assert(movementSound(man, 'travel').kind === 'unarmored', 'an action a system adds is on foot');

    settings.stepSoundSet = 'heavy';
    assert(movementSound(horse).kind === 'heavy', 'one set for everyone is for everyone');
    assert(movementSound(horse).size === 'large', 'and is weighted as any step is');
    assert(movementSound(dragon, 'fly').kind === 'wings', 'wings are not steps, and are still heard');
    settings.stepSoundSet = 'auto';
    settings.stepSound = 'worlds/x/thud.ogg';
    const custom = movementSound(horse);
    assert((custom.kind === 'custom') && (custom.sources[0] === 'worlds/x/thud.ogg') && (custom.every === 0), 'the world\'s own sound replaces every step');
    settings.stepSound = '';
    settings.stepWeight = false;
    assert(movementSound(dragon).size === null, 'weighting switched off');
    assert(movementSound(dragon, 'fly').size === null, 'for wings as well');

    assert(soundAt({ kind: 'light', sources: ['a', 'b', 'c'], size: 'huge' }, 4).src === 'b', 'variants are played in turn');
    assert(soundAt(hooves, 7).src === STEP_SOUND_SETS.hooves[0], 'one recording is played every time');
    assert(soundAt(flying, 0).size === 'large', 'the size goes with the sound');
  } finally {
    globalThis.game = saved.game; globalThis.Hooks = saved.Hooks;
  }
});
check('dnd5e 6.x and 5.x layouts', () => {
  const v6 = { system: { attributes: { movement: { speeds: { walk: 30, fly: 60, swim: 0 } } } } };
  const v5 = { system: { attributes: { movement: { walk: 25, fly: 0 } } } };
  assert(resolveSpeed(v6, 'walk', SYSTEM_PRESETS.dnd5e).value === 30, 'v6 walk');
  assert(resolveSpeed(v6, 'fly', SYSTEM_PRESETS.dnd5e).value === 60, 'v6 fly');
  assert(resolveSpeed(v6, 'swim', SYSTEM_PRESETS.dnd5e).value === 30, 'no swim speed falls back to walk');
  assert(resolveSpeed(v5, 'walk', SYSTEM_PRESETS.dnd5e).value === 25, 'v5 walk');
});
check('pf2e speeds and aliases', () => {
  const actor = { system: { movement: { speeds: { land: { value: 25 }, fly: { value: 40 }, swim: null } } } };
  assert(resolveSpeed(actor, 'walk', SYSTEM_PRESETS.pf2e).value === 25, 'walk reads land');
  assert(resolveSpeed(actor, 'fly', SYSTEM_PRESETS.pf2e).value === 40, 'fly');
  assert(resolveSpeed(actor, 'swim', SYSTEM_PRESETS.pf2e).value === 25, 'null swim falls back to land');
  const legacy = { system: { attributes: { speed: { total: 30 } } } };
  assert(resolveSpeed(legacy, 'walk', SYSTEM_PRESETS.pf2e).value === 30, 'legacy total');
});
check('range bands parse', () => {
  assert(parseBands('') === null, 'blank means use the default');
  assert(parseBands('abc') === null, 'junk means use the default');
  assert(JSON.stringify(parseBands('1, 2, 3')) === '[1,2,3]', 'comma list');
  assert(JSON.stringify(parseBands('2 1')) === '[1,2]', 'sorted');
  assert(JSON.stringify(parseBands('1,1,0,-2,1.5')) === '[1,1.5]', 'deduplicated, positive only');
  assert(parseBands('1,2,3,4,5,6').length === 4, 'capped at four');
});
check('unknown actor or preset resolves to null', () => {
  assert(resolveSpeed(null, 'walk', SYSTEM_PRESETS.dnd5e) === null, 'no actor');
  assert(resolveSpeed({ system: {} }, 'walk', SYSTEM_PRESETS.dnd5e) === null, 'no data');
  assert(resolveSpeed({ system: {} }, 'walk', null) === null, 'no preset');
});

check('the range follows a drag where a band is an action, and the user can say otherwise', () => {
  // Left to suit the system, only the three-action systems follow the pointer.
  for (const [id, preset] of Object.entries(SYSTEM_PRESETS)) {
    const threeActions = (id === 'pf2e') || (id === 'sf2e');
    assert(!!preset.follow === threeActions, `${id}: follow should be ${threeActions}`);
    assert(!preset.follow || (preset.bands?.length === 3), `${id} follows but has no three bands`);
  }
  const source = readFileSync(join(root, 'scripts/settings.js'), 'utf8');
  for (const [choice, label] of [['auto', 'Auto'], ['follow', 'Follow'], ['stay', 'Stay']]) {
    assert(source.includes(`${choice}: L('dragRange.${label}')`), `settings.js offers no ${choice} choice`);
    assert(lang.S187MOVE.Settings.dragRange[label], `lang lacks dragRange.${label}`);
  }
  const speed = readFileSync(join(root, 'scripts/speed.js'), 'utf8');
  assert(speed.includes("choice === 'follow'") && speed.includes("choice === 'stay'"), 'speed.js does not honour the choice');
});

check('Fallout: a zone for everyone, and armor from what is worn', () => {
  const preset = SYSTEM_PRESETS.fallout;
  // Nobody has a speed to read. Everyone moves a zone, 10 of the scene's units.
  assert(preset && (preset.unit === 'distance') && (preset.fallback === 10), 'a zone of 10 scene units');
  assert(resolveSpeed({ system: { unofficalSpeed: 8 } }, 'walk', preset) === null, 'no speed is read from the actor');
  assert(preset.bands === undefined, 'the usual two bands: a move is one zone and a sprint two');
  const source = readFileSync(join(root, 'scripts/speed.js'), 'utf8');
  assert(source.includes('Number(setting(SETTINGS.defaultSpeed)) || SYSTEM_PRESETS[game.system.id]?.fallback || 0'),
    "the world's fallback speed comes before the preset's");
  // Only a system with no speeds of its own has one.
  for (const [id, other] of Object.entries(SYSTEM_PRESETS)) assert((id === 'fallout') || (other.fallback === undefined), `${id} has a fallback`);

  const item = (type, apparelType, equipped = true, more = {}) => ({ type, system: { apparelType, equipped, ...more } });
  const worn = (...items) => armorCategory(preset.armor({ items }));
  assert(worn() === null, 'nothing worn');
  assert(worn(item('apparel', 'clothing'), item('apparel', 'headgear')) === null, 'clothes are not armor');
  assert(worn(item('apparel', 'armor')) === 'medium', 'a piece of armor');
  assert(worn(item('apparel', 'armor', false)) === null, 'armor that is not on');
  assert(worn(item('apparel', 'armor'), item('apparel', 'powerArmor')) === 'heavy', 'power armor over anything else');
  assert(worn(item('apparel', 'armor', true, { powerArmor: { isFrame: true } })) === 'heavy', 'a power armor frame');
  assert(worn(item('robot_armor', 'plating')) === 'heavy', "a robot's plating");
  assert(worn(item('robot_armor', 'armor')) === 'medium', "a robot's armor");
  assert(worn(item('weapon', 'armor')) === null, 'only apparel counts');
  assert(armorCategory(preset.armor(null)) === null, 'no actor');
});

const { installMountHistory } = await import(pathToFileURL(join(root, 'scripts/history.js')));
const { carriesCombatant } = await import(pathToFileURL(join(root, 'scripts/mounts.js')));
check('a mount keeps a history of what it moves on its rider\'s turn', () => {
  const saved = { game: globalThis.game, CONFIG: globalThis.CONFIG };
  const rider = (started) => ({ combatant: started === null ? null : { combat: { started } } });
  let riders = [];
  const mounting = { active: true, api: { allRiders: () => riders } };
  globalThis.game = { modules: { get: (id) => (id === 'scorpious187s-token-mounting' ? mounting : null) } };
  try {
    const mount = {};
    riders = [];
    assert(!carriesCombatant(mount), 'nobody on it');
    riders = [rider(null)];
    assert(!carriesCombatant(mount), 'a rider who is in no combat');
    riders = [rider(false)];
    assert(!carriesCombatant(mount), 'a rider whose combat has not begun');
    riders = [rider(null), rider(true)];
    assert(carriesCombatant(mount), 'a rider whose combat has begun, in any seat');
    mounting.active = false;
    assert(!carriesCombatant(mount), 'without Token Mounting there is nobody to ask');
    mounting.active = true;
    assert(!carriesCombatant(null), 'no token');

    // The token document's own answer is asked first and kept when it is yes.
    let own = false;
    class Document { _shouldRecordMovementHistory() { return own; } }
    globalThis.CONFIG = { Token: { documentClass: Document } };
    installMountHistory();
    const once = Document.prototype._shouldRecordMovementHistory;
    installMountHistory();
    assert(Document.prototype._shouldRecordMovementHistory === once, 'installed once, however often it is asked for');
    const document = new Document();
    riders = [rider(true)];
    assert(document._shouldRecordMovementHistory() === true, 'a mount carrying a combatant records');
    riders = [];
    assert(document._shouldRecordMovementHistory() === false, 'a token carrying nobody does not');
    own = true;
    assert(document._shouldRecordMovementHistory() === true, 'a combatant records, as core has it');
    // A mount that throws when asked is not a reason to lose the move.
    own = false;
    mounting.api.allRiders = () => { throw new Error('not ready'); };
    const report = console.error;
    console.error = () => {}; // the failure is reported once, as it should be; not wanted in this output
    try {
      assert(document._shouldRecordMovementHistory() === false, 'a failure to ask is a no');
    } finally {
      console.error = report;
    }
  } finally {
    globalThis.game = saved.game; globalThis.CONFIG = saved.CONFIG;
  }
});

/* ---------------- 3. Reachability ---------------- */

const { runToEnd, makeStepMetric, boundaryEdges, boundaryLoops, summarisePath, runRoute, turningPoints, priceCells, fixedIndex, affinePrice } = await import(pathToFileURL(join(root, 'scripts/reachability.js')));

check('only the waypoints a user has dropped fix a route', () => {
  // As core lays a found path out: the start, the spaces between, and the
  // waypoints the user asked for marked as explicit checkpoints.
  const at = (x, y, marks = {}) => ({ x, y, elevation: 0, explicit: false, checkpoint: false, intermediate: false, ...marks });
  const asked = { explicit: true, checkpoint: true };
  const between = { intermediate: true };
  const start = at(0, 0, { checkpoint: true });
  // A plain drag, six spaces out: nothing is fixed, however far it goes.
  const plain = [start, at(100, 0, between), at(200, 0, between), at(300, 0, asked)];
  assert(fixedIndex(plain, [], true) === 0, 'a plain drag fixes nothing');
  assert(fixedIndex(plain, null, true) === 0, 'nor when the drag data cannot be read');
  // Out to a waypoint, then on: the waypoint is fixed, the pointer is not.
  const bent = [start, at(100, 0, between), at(200, 0, asked), at(200, 100, between), at(200, 200, asked)];
  assert(fixedIndex(bent, [{ x: 200, y: 0, elevation: 0 }], true) === 2, 'the dropped waypoint');
  assert(fixedIndex(bent, null, true) === 2, 'the same, read from the marks');
  // The pointer still on the waypoint just dropped: it is fixed already.
  const justDropped = bent.slice(0, 3);
  assert(fixedIndex(justDropped, [{ x: 200, y: 0, elevation: 0 }], true) === 2, 'fixed as soon as it is dropped');
  // Two waypoints, the second of them out of reach: the route stops at the first.
  const short = bent.slice(0, 3);
  assert(fixedIndex(short, [{ x: 200, y: 0 }, { x: 900, y: 900 }], false) === 2, 'as far as the route gets');
  assert(fixedIndex(short, null, false) === 2, 'the same, read from the marks');
  // The pointer taken where no route goes: core stops the route a pixel short of the waypoint.
  const stopped = [start, at(100, 0, between), at(201, 0, asked)];
  assert(fixedIndex(stopped, [{ x: 200, y: 0, elevation: 0 }], false) === 2, 'a route stopped a pixel short');
  assert(fixedIndex(stopped, null, false) === 2, 'the same, read from the marks');
  // A waypoint on the start, or one repeated, is no waypoint at all.
  assert(fixedIndex(plain, [{ x: 0, y: 0 }], true) === 0, 'a waypoint on the start');
  assert(fixedIndex(bent, [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 0 }], true) === 2, 'repeats are skipped');
  // Out, and back through the start: the second visit is the one that counts.
  const loop = [start, at(100, 0, asked), at(0, 0, asked), at(0, 100, asked)];
  assert(fixedIndex(loop, [{ x: 100, y: 0 }, { x: 0, y: 0 }], true) === 2, 'back through the start');
  // A space that terrain marks on the way is not something the user dropped.
  const terrain = [start, at(100, 0, { explicit: true, intermediate: true }), at(200, 0, asked)];
  assert(fixedIndex(terrain, null, true) === 0, 'terrain marks fix nothing');
  // The same spot at another height is another place.
  assert(fixedIndex(bent, [{ x: 200, y: 0, elevation: 10 }], true) === 0, 'elevation is part of the place');
});

check('a planned route is summed from its waypoints', () => {
  const at = (i, j, cost) => ({ i, j, cost });
  const toOffset = (w) => ({ i: w.i, j: w.j });
  // two straight steps, then two diagonals priced 5 and 10
  const route = [at(0, 0, 0), at(0, 1, 5), at(0, 2, 5), at(1, 3, 5), at(2, 4, 10)];
  const summary = summarisePath(route, { toOffset });
  assert(summary.cost === 25, `cost ${summary.cost}`);
  assert(summary.diagonals === 2, `diagonals ${summary.diagonals}`);
  assert(summarisePath([at(0, 0, 0)], { toOffset }).cost === 0, 'a route of one waypoint is free');
  assert(summarisePath(route, { toOffset, square: false }).diagonals === 0, 'no diagonals on hex');
  assert(summarisePath([at(0, 0, 0), at(3, 3, 0)], { toOffset, measured: () => false }).diagonals === 0,
    'a teleport is not three diagonals');
  assert(summarisePath([at(0, 0, 0), at(0, 1, Infinity)], { toOffset }).cost === Infinity, 'unpriceable step');
  assert(summarisePath([at(0, 0, 0), at(0, 1, undefined)], { toOffset }).cost === Infinity, 'missing cost');
});

check('turning points are where a route changes direction', () => {
  const c = (i, j) => ({ i, j });
  const key = (cells) => cells.map((cell) => `${cell.i},${cell.j}`).join(' ');
  assert(key(turningPoints([c(0, 0), c(0, 1), c(0, 2), c(0, 3)])) === '', 'a straight run has none');
  assert(key(turningPoints([c(0, 0), c(0, 1), c(0, 2), c(1, 3), c(2, 4), c(2, 5)])) === '0,2 2,4', 'two turns');
  assert(key(turningPoints([c(0, 0), c(1, 1)])) === '', 'a single step has none');
  assert(key(turningPoints([c(0, 0)])) === '', 'nor does a single space');
});

const { roundedInsetPolygon, mixColor, cumulativeLengths, advanceAlong, shadeOf, SHADE_COUNT, bandAt } = await import(pathToFileURL(join(root, 'scripts/shapes.js')));

check('the outline joins up into closed loops', () => {
  const square = (x, y) => [{ x, y }, { x: x + 100, y }, { x: x + 100, y: y + 100 }, { x, y: y + 100 }];
  const one = boundaryLoops([square(0, 0)]);
  assert((one.length === 1) && (one[0].length === 8), 'one square is one loop of four points');
  const block = boundaryLoops([square(0, 0), square(100, 0), square(0, 100), square(100, 100)]);
  assert((block.length === 1) && (block[0].length === 16), 'a 2x2 block is one loop of eight points');
  assert(boundaryLoops([square(0, 0), square(300, 0)]).length === 2, 'two separate squares are two loops');
  const ring = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if ((i !== 1) || (j !== 1)) ring.push(square(i * 100, j * 100));
  assert(boundaryLoops(ring).length === 2, 'a ring has an outside and an inside');
  const points = boundaryLoops(ring).reduce((sum, loop) => sum + (loop.length / 2), 0);
  assert(points === boundaryEdges(ring).length, 'every outline edge is used exactly once');
});

check('a tile is a space shrunk and rounded', () => {
  const square = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  const plain = roundedInsetPolygon(square, { inset: 5 });
  assert(plain.join(',') === '5,5,95,5,95,95,5,95', `inset square: ${plain.join(',')}`);
  const rounded = roundedInsetPolygon(square, { inset: 5, radius: 9, segments: 3 });
  assert(rounded.length === 4 * 4 * 2, 'four corners of four points each');
  for (let n = 0; n < rounded.length; n += 2) {
    const x = rounded[n];
    const y = rounded[n + 1];
    assert((x >= 5 - 1e-9) && (x <= 95 + 1e-9) && (y >= 5 - 1e-9) && (y <= 95 + 1e-9), 'stays inside the gap');
    const corner = [[5, 5], [95, 5], [95, 95], [5, 95]].some(([cx, cy]) => (Math.abs(x - cx) < 1e-6) && (Math.abs(y - cy) < 1e-6));
    assert(!corner, 'no sharp corner survives');
  }
  // A hexagon across its flats: every side moves in by the same amount.
  const hex = Array.from({ length: 6 }, (_, k) => ({ x: 100 * Math.cos((Math.PI / 3) * k), y: 100 * Math.sin((Math.PI / 3) * k) }));
  const small = roundedInsetPolygon(hex, { inset: 10 });
  const apothem = 100 * Math.cos(Math.PI / 6);
  assert(close(Math.hypot(small[0], small[1]), 100 * ((apothem - 10) / apothem)), 'hexagon shrinks by its apothem');
});

check('colours blend channel by channel', () => {
  assert(mixColor(0x000000, 0xffffff, 0.5) === 0x808080, 'halfway to white');
  assert(mixColor(0x3ddc84, 0xffffff, 0) === 0x3ddc84, 'none');
  assert(mixColor(0x3ddc84, 0xffffff, 1) === 0xffffff, 'all');
  assert(mixColor(0xff0000, 0x0000ff, 0.25) === 0xbf0040, 'a quarter of the way from red to blue');
});

check('bands are shades of one colour', () => {
  const base = 0x2f8fd0;
  const channels = (color) => [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff];
  assert(shadeOf(base, 0).color === base, 'the nearest band is the colour itself');
  assert(shadeOf(base, 0).fade > 1, 'and bolder than the opacity setting on its own');
  let previous = shadeOf(base, 0);
  for (let index = 1; index < SHADE_COUNT; index++) {
    const shade = shadeOf(base, index);
    const [r, g, b] = channels(shade.color);
    const [pr, pg, pb] = channels(previous.color);
    assert((r < pr) && (g < pg) && (b < pb), `band ${index} is darker than the one before`);
    assert(shade.fade < previous.fade, `band ${index} is fainter than the one before`);
    // Darker, not a different colour: the order of the channels is unchanged.
    assert((b >= g) && (g >= r), `band ${index} keeps its hue`);
    previous = shade;
  }
  // The second band is 20% of the way to black.
  assert(shadeOf(0xc86432, 1).color === 0xa05028, `20% darker: ${shadeOf(0xc86432, 1).color.toString(16)}`);
  assert(shadeOf(base, SHADE_COUNT + 4).color === shadeOf(base, SHADE_COUNT - 1).color, 'bands beyond the last repeat it');
});

check('a step is in the band its distance falls in', () => {
  const bands = [{ distance: 30, name: 'move' }, { distance: 60, name: 'dash' }];
  assert(bandAt(bands, 0).name === 'move', 'where the token stands');
  assert(bandAt(bands, 30).name === 'move', 'the last step of the move is still the move');
  assert(bandAt(bands, 35).name === 'dash', 'one step further needs the dash');
  assert(bandAt(bands, 60).name === 'dash', 'the last step of the dash');
  assert(bandAt(bands, 75).name === 'dash', 'past every band is drawn as the last');
  assert(bandAt([], 10) === null, 'no bands');
  assert(bandAt([{ distance: Infinity, name: 'any' }], 1e9).name === 'any', 'a band without end');
});

check('three-action systems have their own band colours', () => {
  for (const id of ['pf2e', 'sf2e']) {
    const preset = SYSTEM_PRESETS[id];
    assert(preset.colors?.length === preset.bands.length + 1, `${id}: one colour per Stride, and one for a quickened creature's fourth`);
    const [green, yellow, red, blue] = preset.colors.map((color) => [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff]);
    assert((green[1] > green[0]) && (green[1] > green[2]), `${id}: first Stride is green`);
    assert((yellow[0] > 200) && (yellow[1] > 180) && (yellow[2] < 120), `${id}: second Stride is yellow`);
    assert((red[0] > red[1] * 2) && (red[0] > red[2] * 2), `${id}: third Stride is red`);
    assert((blue[2] > blue[0] * 2) && (blue[2] > blue[1]), `${id}: a fourth action is blue`);
  }
  assert(!SYSTEM_PRESETS.dnd5e.colors, 'D&D is left to the HUD');
});

check('a walking token is followed along its route', () => {
  const P = (x, y) => ({ x, y });
  // Along, then up: an L.
  const bend = [P(0, 0), P(100, 0), P(200, 0), P(200, 100)];
  const lengths = cumulativeLengths(bend);
  assert(lengths.join(',') === '0,100,200,300', `lengths: ${lengths.join(',')}`);
  assert(close(advanceAlong(bend, lengths, P(50, 0), 0, 35), 50), 'half way along the first step');
  assert(close(advanceAlong(bend, lengths, P(200, 20), 190, 35), 220), 'round the corner');
  assert(close(advanceAlong(bend, lengths, P(60, 0), 150, 35), 150), 'never goes backwards');
  assert(close(advanceAlong(bend, lengths, P(200, 100), 0, 35), 300), 'a long frame still gets to the end');

  // Out and straight back over the same spaces.
  const back = [P(0, 0), P(100, 0), P(200, 0), P(100, 0), P(0, 0)];
  const there = cumulativeLengths(back);
  let far = 0;
  const seen = [];
  for (const x of [0, 40, 80, 120, 160, 200, 160, 120, 80, 40, 0]) {
    far = advanceAlong(back, there, P(x, 0), far, 35);
    seen.push(Math.round(far));
  }
  assert(seen.join(',') === '0,40,80,120,160,200,240,280,320,360,400', `out and back: ${seen.join(',')}`);

  // A route that crosses itself: the second pass is not mistaken for the first.
  const cross = [P(0, 0), P(200, 0), P(200, 200), P(100, 200), P(100, -100)];
  const crossing = cumulativeLengths(cross);
  assert(close(advanceAlong(cross, crossing, P(100, 0), 60, 35), 100), 'first time over the crossing');
  assert(close(advanceAlong(cross, crossing, P(100, 0), 520, 35), 700), 'second time over the crossing');
});

const { drawnPoints } = await import(pathToFileURL(join(root, 'scripts/shapes.js')));
check('a leg that is not shown is left out of a trail', () => {
  const kept = (hidden) => drawnPoints(hidden).map(({ index, broken }) => `${index}${broken ? '!' : ''}`).join(' ');
  assert(kept([false, false, false]) === '0! 1 2', `all shown: ${kept([false, false, false])}`);
  assert(kept([true, true, true]) === '', 'carried all the way: nothing to draw');
  // Walked two legs, carried two, walked one more.
  assert(kept([false, false, false, true, true, false]) === '0! 1 2 4! 5', `a ride in the middle: ${kept([false, false, false, true, true, false])}`);
  // Carried first, then walked: the walk starts where the ride ended.
  assert(kept([true, true, false, false]) === '1! 2 3', `a ride first: ${kept([true, true, false, false])}`);
  assert(kept([false]) === '', 'one point is not a route');
});

const { moverOf, carrierOf, ridersOf } = await import(pathToFileURL(join(root, 'scripts/mounts.js')));
check('a rider who steers spends the mount, and a passenger nothing', () => {
  const saved = globalThis.game;
  const MOUNTING = 'scorpious187s-token-mounting';
  // A token on the canvas, and what it rides: [mount, seat].
  const make = (name) => { const token = { name, document: { name } }; token.document.object = token; return token; };
  const dragon = make('dragon'); const knight = make('knight'); const squire = make('squire');
  const page = make('page'); const walker = make('walker');
  const rides = new Map([[knight.document, [dragon.document, 0]], [squire.document, [dragon.document, 1]], [page.document, [knight.document, 0]]]);
  const api = {
    pilotSeat: 0,
    getMount: (document) => rides.get(document)?.[0] ?? null,
    isPilot: (document) => rides.get(document)?.[1] === 0,
    allRiders: (document) => [...rides].filter(([, [mount]]) => mount === document).map(([rider]) => rider),
  };
  const withModule = (module) => { globalThis.game = { modules: { get: (id) => (id === MOUNTING ? module : undefined) } }; };
  try {
    withModule({ active: true, api });
    assert(moverOf(walker) === walker, 'on foot: itself');
    assert(moverOf(dragon) === dragon, 'a mount: itself');
    assert(moverOf(knight) === dragon, 'first seat: the mount');
    assert(moverOf(squire) === null, 'second seat: a passenger');
    assert(moverOf(page) === dragon, 'steering a rider who steers: all the way down');
    assert(carrierOf(squire) === dragon && carrierOf(dragon) === null, 'who carries whom');
    assert(ridersOf(dragon).length === 2 && ridersOf(walker).length === 0, 'who is carried');

    // An older Token Mounting says which seat only on the rider's flag.
    const { isPilot, ...older } = api;
    knight.document.getFlag = () => ({ seat: 0 }); squire.document.getFlag = () => ({ seat: 1 });
    withModule({ active: true, api: older });
    assert(moverOf(knight) === dragon && moverOf(squire) === null, 'read from the flag');

    // A mount that is not on the canvas cannot be asked anything.
    dragon.document.object = null;
    assert(moverOf(knight) === knight, 'mount not drawn: itself');
    dragon.document.object = dragon;

    withModule({ active: false, api });
    assert(moverOf(squire) === squire && carrierOf(knight) === null, 'module off');
    withModule(undefined);
    assert(moverOf(squire) === squire && ridersOf(dragon).length === 0, 'module absent');
    globalThis.game = undefined;
    assert(moverOf(knight) === knight, 'before the game exists');
  } finally {
    globalThis.game = saved;
  }
});

check('boundaryEdges drops shared edges', () => {
  const square = (x, y) => [{ x, y }, { x: x + 100, y }, { x: x + 100, y: y + 100 }, { x, y: y + 100 }];
  assert(boundaryEdges([square(0, 0)]).length === 4, 'one square has four edges');
  assert(boundaryEdges([square(0, 0), square(100, 0)]).length === 6, 'two adjacent squares share one');
  assert(boundaryEdges([square(0, 0), square(100, 0), square(0, 100), square(100, 100)]).length === 8, '2x2 block');
});

function findFoundry() {
  const candidates = [
    process.argv[2],
    process.env.FOUNDRY_APP,
    'C:/Program Files/Foundry Virtual Tabletop/resources/app',
    '/Applications/Foundry Virtual Tabletop.app/Contents/Resources/app',
  ].filter(Boolean);
  return candidates.find((dir) => existsSync(join(dir, 'common/grid/square.mjs'))) ?? null;
}

const foundry = findFoundry();
if (!foundry) {
  console.log('note: no Foundry install found; skipping grid agreement checks');
} else {
  // The grid classes lean on Foundry's primitive extensions (Math.clamp etc.).
  const primitives = join(foundry, 'common/primitives/_module.mjs');
  if (existsSync(primitives)) await import(pathToFileURL(primitives));
  const CONSTANTS = await import(pathToFileURL(join(foundry, 'common/constants.mjs')));
  const { default: SquareGrid } = await import(pathToFileURL(join(foundry, 'common/grid/square.mjs')));
  const { default: HexagonalGrid } = await import(pathToFileURL(join(foundry, 'common/grid/hexagonal.mjs')));
  const DIAGONALS = CONSTANTS.GRID_DIAGONALS;

  const searchOn = (grid, start, maxCost, edge = () => 1) => runToEnd({
    start,
    maxCost,
    unit: grid.distance,
    neighbors: (offset) => grid.getAdjacentOffsets(offset),
    step: makeStepMetric(grid, DIAGONALS),
    edge,
  });

  /** Compare every space in a window against grid.measurePath. */
  function agree(grid, start, radius, maxCost) {
    const reached = searchOn(grid, start, maxCost);
    const from = grid.getCenterPoint(start);
    let compared = 0;
    for (let i = start.i - radius; i <= start.i + radius; i++) {
      for (let j = start.j - radius; j <= start.j + radius; j++) {
        const expected = grid.measurePath([from, grid.getCenterPoint({ i, j })]).distance;
        const found = reached.get(`${i},${j}`);
        if (expected <= maxCost + 1e-6) {
          assert(found, `(${i},${j}) should be reachable at ${expected}`);
          assert(close(found.cost, expected), `(${i},${j}) cost ${found.cost}, Foundry says ${expected}`);
          compared++;
        } else {
          assert(!found, `(${i},${j}) is ${expected} away but was reached at ${found?.cost}`);
        }
      }
    }
    assert(compared > 20, `only compared ${compared} spaces`);
  }

  for (const [name, rule] of Object.entries(DIAGONALS)) {
    check(`square grid, diagonals ${name}, agrees with measurePath`, () => {
      const grid = new SquareGrid({ size: 100, distance: 5, diagonals: rule });
      agree(grid, { i: 20, j: 20 }, 9, 30);
      agree(grid, { i: 20, j: 20 }, 9, 35);
    });
  }

  for (const columns of [false, true]) {
    for (const even of [false, true]) {
      check(`hex grid (${columns ? 'columns' : 'rows'}, ${even ? 'even' : 'odd'}) agrees with measurePath`, () => {
        const grid = new HexagonalGrid({ size: 100, distance: 5, columns, even });
        agree(grid, { i: 20, j: 20 }, 8, 30);
        agree(grid, { i: 21, j: 21 }, 8, 30);
      });
    }
  }

  check('a wall forces the long way round', () => {
    const grid = new SquareGrid({ size: 100, distance: 5, diagonals: DIAGONALS.EQUIDISTANT });
    // A wall along the east edge of column 20, spanning rows 15-25.
    const wall = (from, to) => {
      const crosses = (Math.min(from.j, to.j) === 20) && (Math.max(from.j, to.j) === 21);
      const inSpan = [from.i, to.i].every((i) => (i >= 15) && (i <= 25));
      return crosses && inSpan ? Infinity : 1;
    };
    const open = searchOn(grid, { i: 20, j: 20 }, 60);
    const walled = searchOn(grid, { i: 20, j: 20 }, 60, wall);
    assert(close(open.get('20,21').cost, 5), 'adjacent space is one step without the wall');
    assert(walled.get('20,21').cost > 30, `expected a detour, got ${walled.get('20,21').cost}`);
    assert(!searchOn(grid, { i: 20, j: 20 }, 20, wall).has('20,21'), 'out of budget behind the wall');
  });

  const routeOn = (grid, start, goal, extra = {}) => runRoute({
    start,
    goal,
    unit: grid.distance,
    maxCost: 400,
    neighbors: (offset) => grid.getAdjacentOffsets(offset),
    step: makeStepMetric(grid, DIAGONALS),
    edge: () => 1,
    heuristic: (offset) => Math.max(Math.abs(offset.i - goal.i), Math.abs(offset.j - goal.j)),
    ...extra,
  });

  for (const [name, rule] of Object.entries(DIAGONALS)) {
    check(`route search, diagonals ${name}, costs what the range search says`, () => {
      const grid = new SquareGrid({ size: 100, distance: 5, diagonals: rule });
      const start = { i: 20, j: 20 };
      const reached = searchOn(grid, start, 60);
      const heuristic = rule === DIAGONALS.ILLEGAL
        ? (goal) => (offset) => Math.abs(offset.i - goal.i) + Math.abs(offset.j - goal.j)
        : (goal) => (offset) => Math.max(Math.abs(offset.i - goal.i), Math.abs(offset.j - goal.j));
      for (const goal of [{ i: 20, j: 26 }, { i: 25, j: 25 }, { i: 17, j: 28 }, { i: 12, j: 19 }]) {
        const route = routeOn(grid, start, goal, { heuristic: heuristic(goal) });
        const expected = reached.get(`${goal.i},${goal.j}`).cost;
        assert(route, `no route to ${goal.i},${goal.j}`);
        assert(close(route.cost, expected), `to ${goal.i},${goal.j}: route ${route.cost}, range ${expected}`);
        const first = route.cells[0];
        const last = route.cells.at(-1);
        assert((first.i === start.i) && (first.j === start.j) && (last.i === goal.i) && (last.j === goal.j),
          'route runs from start to goal');
        for (let n = 1; n < route.cells.length; n++) {
          assert(grid.testAdjacency(route.cells[n - 1], route.cells[n]), 'every step is to an adjacent space');
        }
      }
    });
  }

  check('a route goes round a wall and never through it', () => {
    const grid = new SquareGrid({ size: 100, distance: 5, diagonals: DIAGONALS.ALTERNATING_1 });
    // A wall along the east edge of column 20, spanning rows 15-25.
    const wall = (from, to) => {
      const crosses = (Math.min(from.j, to.j) === 20) && (Math.max(from.j, to.j) === 21);
      const inSpan = [from.i, to.i].every((i) => (i >= 15) && (i <= 25));
      return crosses && inSpan ? Infinity : 1;
    };
    const start = { i: 20, j: 20 };
    const goal = { i: 20, j: 21 };
    const route = routeOn(grid, start, goal, { edge: wall });
    const expected = searchOn(grid, start, 400, wall).get('20,21').cost;
    assert(route && close(route.cost, expected), `route ${route?.cost}, range search ${expected}`);
    assert(route.cells.length > 6, 'it is a detour');
    for (let n = 1; n < route.cells.length; n++) {
      assert(Number.isFinite(wall(route.cells[n - 1], route.cells[n])), 'no step crosses the wall');
    }
    assert(turningPoints(route.cells).length >= 2, 'a detour has corners');
  });

  check('a straight route is priced space by space', () => {
    const grid = new SquareGrid({ size: 100, distance: 5, diagonals: DIAGONALS.ALTERNATING_1 });
    const rules = { unit: grid.distance, step: makeStepMetric(grid, DIAGONALS), edge: () => 1 };
    // Eleven steps, two of them diagonal: 55 ft and 5 more for the second diagonal.
    const cells = grid.getDirectPath([{ i: 6, j: 12 }, { i: 8, j: 1 }]);
    const open = priceCells(cells, rules);
    assert((open.cost === 60) && (open.open === 60) && (open.diagonals === 2), JSON.stringify(open));
    assert(priceCells(cells, { ...rules, startParity: 1 }).cost === 60, 'one dear diagonal either way');
    assert(priceCells(cells.slice(0, 4), { ...rules, startParity: 1 }).cost === 20, 'a second diagonal costs double');
    const rough = (_from, to) => ((to.i === 7) && (to.j === 9) ? 2 : 1);
    const priced = priceCells(cells, { ...rules, edge: rough });
    assert((priced.cost === 65) && (priced.open === 60), `difficult space: ${JSON.stringify(priced)}`);
    const walled = (_from, to) => ((to.i === 7) && (to.j === 9) ? Infinity : 1);
    assert(priceCells(cells, { ...rules, edge: walled }).cost === Infinity, 'a step that is not allowed');
    assert(priceCells([cells[0]], rules).cost === 0, 'going nowhere is free');
  });

  check('a cheaper route is found round a space that costs extra', () => {
    const grid = new SquareGrid({ size: 100, distance: 5, diagonals: DIAGONALS.ALTERNATING_1 });
    // A creature two spaces wide, whose spaces cost double to enter.
    const inside = (cell) => (cell.i >= 7) && (cell.i <= 8) && (cell.j >= 9) && (cell.j <= 10);
    const edge = (_from, to) => (inside(to) ? 2 : 1);
    const start = { i: 6, j: 12 };
    const goal = { i: 8, j: 1 };
    const rules = { unit: grid.distance, step: makeStepMetric(grid, DIAGONALS), edge };
    const straight = priceCells(grid.getDirectPath([start, goal]), rules);
    assert(straight.cost === 65, `the straight route crosses it: ${straight.cost}`);
    const route = routeOn(grid, start, goal, { edge, maxCost: straight.cost - 0.005 });
    assert(route && (route.cost === 60), `route ${route?.cost}`);
    assert(route.cells.every((cell) => !inside(cell)), 'it stays out of the space');
    assert(route.cells.length === 12, `no more steps than the straight route: ${route.cells.length - 1}`);
    assert(routeOn(grid, start, goal, { edge, maxCost: 60 - 0.005 }) === null, 'nothing cheaper than the cheapest');
  });

  check('hard going is told apart: so many times the distance, or so much on top', () => {
    const same = (a, b) => close(a.times, b.times) && close(a.plus, b.plus);
    const never = () => { throw new Error('open ground is not measured twice'); };
    assert(same(affinePrice(5, 5, never), { times: 1, plus: 0 }), 'open ground');
    assert(same(affinePrice(0, 0, never), { times: 1, plus: 0 }), 'no distance at all');
    assert(affinePrice(5, Infinity, never).times === Infinity, 'ground that cannot be crossed');
    // Core and D&D 5e: twice the distance.
    assert(same(affinePrice(5, 10, () => 20), { times: 2, plus: 0 }), 'doubled');
    assert(same(affinePrice(10, 30, () => 60), { times: 3, plus: 0 }), 'tripled, on a dear diagonal');
    assert(same(affinePrice(5, 2.5, () => 5), { times: 0.5, plus: 0 }), 'easy going');
    // Pathfinder 2e: 5 ft more for each space, 10 ft more where it is worse.
    assert(same(affinePrice(5, 10, () => 15), { times: 1, plus: 5 }), '5 ft more');
    assert(same(affinePrice(10, 15, () => 25), { times: 1, plus: 5 }), '5 ft more, on a dear diagonal');
    assert(same(affinePrice(5, 15, () => 20), { times: 1, plus: 10 }), '10 ft more');
    // Crawling there: everything doubled.
    assert(same(affinePrice(5, 20, () => 30), { times: 2, plus: 10 }), 'both at once');
    // A price that is neither kind is kept as it was measured.
    assert(same(affinePrice(5, 10, () => NaN), { times: 2, plus: 0 }), 'cannot be measured twice');
    assert(same(affinePrice(5, 10, () => 10), { times: 2, plus: 0 }), 'the same however long');
    assert(same(affinePrice(5, 0, () => 0), { times: 0, plus: 0 }), 'free');
  });

  check('ground that costs so much more a space is priced the same by range, route and straight line', () => {
    const grid = new SquareGrid({ size: 100, distance: 5, diagonals: DIAGONALS.ALTERNATING_1 });
    // A patch two spaces wide where every space entered costs 5 ft more.
    const inside = (cell) => (cell.i >= 7) && (cell.i <= 8) && (cell.j >= 9) && (cell.j <= 10);
    const surcharge = (_from, to) => (inside(to) ? 5 : 0);
    const start = { i: 6, j: 12 };
    const goal = { i: 8, j: 1 };
    const rules = { unit: grid.distance, step: makeStepMetric(grid, DIAGONALS), edge: () => 1, surcharge };
    // The straight line goes into one space of it, by a straight step.
    const straight = priceCells(grid.getDirectPath([start, goal]), rules);
    assert((straight.cost === 65) && (straight.open === 60), `the straight route crosses it: ${JSON.stringify(straight)}`);
    // Into it by a dear diagonal: 10 ft and 5 more, not 20.
    const corner = priceCells([{ i: 5, j: 12 }, { i: 6, j: 11 }, { i: 7, j: 10 }], rules);
    assert(corner.cost === 20, `two diagonals, the second into the patch: ${corner.cost}`);
    const doubled = priceCells([{ i: 5, j: 12 }, { i: 6, j: 11 }, { i: 7, j: 10 }], { ...rules, surcharge: null, edge: (_from, to) => (inside(to) ? 2 : 1) });
    assert(doubled.cost === 25, `the same with the ground doubled: ${doubled.cost}`);
    // The route search goes round, and agrees with the range search about what each space costs.
    const route = routeOn(grid, start, goal, { surcharge, maxCost: straight.cost - 0.005 });
    assert(route && (route.cost === 60) && route.cells.every((cell) => !inside(cell)), `route ${route?.cost}`);
    const reached = runToEnd({
      start, maxCost: 80, unit: grid.distance, neighbors: (offset) => grid.getAdjacentOffsets(offset),
      step: rules.step, edge: rules.edge, surcharge,
    });
    assert(close(reached.get('7,10').cost, 15), `a diagonal and a step into the patch: ${reached.get('7,10').cost}`);
    assert(close(reached.get('8,10').cost, 20), `two diagonals, the dear one into the patch: ${reached.get('8,10').cost}`);
    for (const to of [{ i: 8, j: 9 }, { i: 7, j: 9 }, { i: 9, j: 8 }]) {
      const found = routeOn(grid, start, to, { surcharge });
      assert(found && close(found.cost, reached.get(`${to.i},${to.j}`).cost), `to ${to.i},${to.j}: route ${found?.cost}, range ${reached.get(`${to.i},${to.j}`).cost}`);
    }
    // A step that is not allowed costs nothing on top: it is still not allowed.
    assert(priceCells([start, { i: 6, j: 11 }], { ...rules, edge: () => Infinity, surcharge: () => 5 }).cost === Infinity, 'a wall is a wall');
  });

  check('of routes that cost the same, the shortest and straightest is taken', () => {
    const grid = new SquareGrid({ size: 100, distance: 5, diagonals: DIAGONALS.ALTERNATING_1 });
    // Ten across and two down: two diagonals (15 ft) cost the same as a
    // diagonal and a step down, but the second way is a step longer.
    const route = routeOn(grid, { i: 0, j: 0 }, { i: 2, j: 10 });
    assert(route.cost === 55, `cost ${route.cost}`);
    assert(route.cells.length === 11, `steps ${route.cells.length - 1}`);
    assert(turningPoints(route.cells).length <= 2, `turns ${turningPoints(route.cells).length}`);
    // Straight across: no reason to leave the row.
    const flat = routeOn(grid, { i: 0, j: 0 }, { i: 0, j: 8 });
    assert(flat.cells.every((cell) => cell.i === 0) && (turningPoints(flat.cells).length === 0), 'a straight run');
    // Ten across and ten down is one diagonal run.
    const diagonal = routeOn(grid, { i: 0, j: 0 }, { i: 6, j: 6 });
    assert((diagonal.cells.length === 7) && (turningPoints(diagonal.cells).length === 0), 'a diagonal run');
  });

  check('a route that does not exist is given up on', () => {
    const grid = new SquareGrid({ size: 100, distance: 5, diagonals: DIAGONALS.EQUIDISTANT });
    // The goal is boxed in on every side.
    const boxed = (_from, to) => ((to.i === 30) && (to.j === 30) ? Infinity : 1);
    const bounded = (offset) => grid.getAdjacentOffsets(offset)
      .filter((next) => (next.i >= 0) && (next.i < 60) && (next.j >= 0) && (next.j < 60));
    assert(routeOn(grid, { i: 20, j: 20 }, { i: 30, j: 30 }, { edge: boxed, neighbors: bounded }) === null,
      'boxed-in goal');
    assert(routeOn(grid, { i: 20, j: 20 }, { i: 20, j: 50 }, { maxCost: 100 }) === null, 'dearer than the limit');
    assert(routeOn(grid, { i: 20, j: 20 }, { i: 20, j: 50 }, { maxNodes: 5 }) === null, 'too much searching');
  });

  check('hex route costs what the range search says', () => {
    for (const columns of [false, true]) {
      const grid = new HexagonalGrid({ size: 100, distance: 5, columns, even: false });
      const start = { i: 20, j: 20 };
      const reached = searchOn(grid, start, 60);
      for (const goal of [{ i: 20, j: 27 }, { i: 26, j: 23 }, { i: 15, j: 17 }]) {
        const target = grid.getCenterPoint(goal);
        const heuristic = (offset) => {
          const center = grid.getCenterPoint(offset);
          return Math.hypot(center.x - target.x, center.y - target.y) / grid.size;
        };
        const route = routeOn(grid, start, goal, { heuristic });
        const expected = reached.get(`${goal.i},${goal.j}`)?.cost;
        assert(route && (expected !== undefined) && close(route.cost, expected),
          `to ${goal.i},${goal.j}: route ${route?.cost}, range ${expected}`);
      }
    }
  });

  check('difficult terrain costs double', () => {
    const grid = new SquareGrid({ size: 100, distance: 5, diagonals: DIAGONALS.EQUIDISTANT });
    const mud = (_from, to) => (to.j >= 22 ? 2 : 1);
    const reached = searchOn(grid, { i: 20, j: 20 }, 30, mud);
    assert(close(reached.get('20,21').cost, 5), 'open ground');
    assert(close(reached.get('20,22').cost, 15), 'first muddy space');
    assert(close(reached.get('20,23').cost, 25), 'second muddy space');
    assert(!reached.has('20,24'), 'third muddy space is out of reach');
  });

  check('alternating diagonals carry on from diagonals already taken', () => {
    const grid = new SquareGrid({ size: 100, distance: 5, diagonals: DIAGONALS.ALTERNATING_1 });
    const config = {
      start: { i: 0, j: 0 },
      maxCost: 30,
      unit: grid.distance,
      neighbors: (offset) => grid.getAdjacentOffsets(offset),
      step: makeStepMetric(grid, DIAGONALS),
      edge: () => 1,
    };
    const fresh = runToEnd(config);
    const afterOne = runToEnd({ ...config, startParity: 1 });
    assert(close(fresh.get('1,1').cost, 5), 'first diagonal of the turn is 5');
    assert(close(afterOne.get('1,1').cost, 10), 'second diagonal of the turn is 10');
    assert(close(afterOne.get('2,2').cost, 15), 'then 5 again');
    assert(close(fresh.get('3,3').cost, 20) && close(afterOne.get('3,3').cost, 25),
      'three diagonals are 20 fresh and 25 after one already taken');
    // Foundry agrees: measure a path that already contains one diagonal.
    const c = (i, j) => grid.getCenterPoint({ i, j });
    const measured = grid.measurePath([c(-1, -1), c(0, 0), c(1, 1)]);
    assert(close(measured.waypoints[2].backward.distance, 10), 'measurePath prices the second diagonal at 10');
  });

  check('alternating diagonals track parity per route', () => {
    const grid = new SquareGrid({ size: 100, distance: 5, diagonals: DIAGONALS.ALTERNATING_1 });
    const reached = searchOn(grid, { i: 0, j: 0 }, 30);
    assert(close(reached.get('1,1').cost, 5), 'first diagonal is 5');
    assert(close(reached.get('2,2').cost, 15), 'second diagonal is 10');
    assert(close(reached.get('4,4').cost, 30), 'four diagonals are 30');
    assert(!reached.has('5,5'), 'five diagonals are 35');
  });
}

/* ---------------- 4. Teleport ---------------- */

const { planLandings } = await import(pathToFileURL(join(root, 'scripts/teleport.js')));

{
  // A square grid of 100 px spaces: a token's corner snaps to a grid line, or
  // for a token half a space across, to half a space.
  const box = (id, x, y, spaces = 1) => ({ id, x, y, width: spaces * 100, height: spaces * 100 });
  const snap = (b, p) => { const unit = b.width < 100 ? 50 : 100; return { x: Math.round(p.x / unit) * unit, y: Math.round(p.y / unit) * unit }; };
  const step = { x: 100, y: 100 };
  const canvasSize = { width: 4000, height: 3000 };
  const clamp = (b, p) => ({
    x: Math.min(Math.max(p.x, 0), canvasSize.width - b.width),
    y: Math.min(Math.max(p.y, 0), canvasSize.height - b.height),
  });
  const at = (landings, id) => `${landings.get(id).x},${landings.get(id).y}`;
  const apart = (boxes, landings) => boxes.every((a, i) => boxes.every((b, j) => (j <= i) || !(
    (Math.min(landings.get(a.id).x + a.width, landings.get(b.id).x + b.width) - Math.max(landings.get(a.id).x, landings.get(b.id).x) > 1)
    && (Math.min(landings.get(a.id).y + a.height, landings.get(b.id).y + b.height) - Math.max(landings.get(a.id).y, landings.get(b.id).y) > 1))));

  check('a teleported token lands on the space the pointer is in', () => {
    // Out in the padding and off the grid, as a token is while it is made ready.
    const one = [box('a', -437, 212)];
    assert(at(planLandings(one, { x: 1234, y: 987 }, { snap, step, clamp }), 'a') === '1200,900', 'the space under the pointer');
    assert(at(planLandings(one, { x: 1200, y: 900 }, { snap, step, clamp }), 'a') === '1200,900', 'a pointer on the corner of four spaces picks one of them');
    assert(at(planLandings(one, { x: 1234, y: 987 }, { clamp }), 'a') === '1184,937', 'without snapping, centred on the pointer');
    assert(at(planLandings([box('big', 0, 0, 2)], { x: 1234, y: 987 }, { snap, step, clamp }), 'big') === '1100,900', 'a 2 by 2 token is centred on the nearest corner');
    assert(planLandings([], { x: 0, y: 0 }, { snap, step, clamp }).size === 0, 'nothing in, nothing out');
  });

  check('a teleported group keeps its formation', () => {
    // A wedge with a Large token behind it, standing on the grid.
    const group = [box('a', 300, 200), box('b', 200, 300), box('c', 400, 300), box('d', 300, 400, 2), box('e', 100, 400)];
    for (const target of [{ x: 2050, y: 1550 }, { x: 2099, y: 1501 }, { x: 813, y: 2222 }, { x: 60, y: 60 }]) {
      const landings = planLandings(group, target, { snap, step, clamp });
      const moved = { x: landings.get('a').x - 300, y: landings.get('a').y - 200 };
      for (const b of group) {
        assert((landings.get(b.id).x - b.x === moved.x) && (landings.get(b.id).y - b.y === moved.y), `${b.id} moved with the rest to ${JSON.stringify(target)}`);
        assert((landings.get(b.id).x % 100 === 0) && (landings.get(b.id).y % 100 === 0), `${b.id} is on the grid`);
      }
    }
    // The middle of the group goes to the pointer, to within a space.
    const landings = planLandings(group, { x: 2050, y: 1550 }, { snap, step, clamp });
    const middle = group.reduce((sum, b) => ({ x: sum.x + ((landings.get(b.id).x + (b.width / 2)) / group.length), y: sum.y + ((landings.get(b.id).y + (b.height / 2)) / group.length) }), { x: 0, y: 0 });
    assert((Math.abs(middle.x - 2050) <= 50) && (Math.abs(middle.y - 1550) <= 50), `the middle landed at ${middle.x},${middle.y}`);
    // The order the tokens are given in changes nothing.
    const reversed = planLandings([...group].reverse(), { x: 2050, y: 1550 }, { snap, step, clamp });
    for (const b of group) assert(at(reversed, b.id) === at(landings, b.id), `${b.id} lands the same whatever the order`);
  });

  check('a group put down off the grid keeps its formation to the pixel', () => {
    const group = [box('a', 310, 207), box('b', 455, 290), box('c', 120, 333)];
    const landings = planLandings(group, { x: 1500, y: 1500 }, { clamp });
    const moved = { x: landings.get('a').x - 310, y: landings.get('a').y - 207 };
    for (const b of group) assert((landings.get(b.id).x - b.x === moved.x) && (landings.get(b.id).y - b.y === moved.y), `${b.id} moved with the rest`);
  });

  check('teleported tokens that stood apart land on spaces of their own', () => {
    // Loose in the padding, a Tiny token right beside a Medium one: they snap
    // to different lines and, snapped one by one, come down on the same space.
    const loose = [box('m', -327, 88), { id: 't', x: -376, y: 102, width: 50, height: 50 }, box('n', -474, 160)];
    assert(apart(loose, new Map(loose.map((b) => [b.id, b]))), 'they stand apart to begin with');
    assert(!apart(loose, planLandings(loose, { x: 1650, y: 1250 }, { snap, clamp })), 'snapping alone puts two on one space');
    const landings = planLandings(loose, { x: 1650, y: 1250 }, { snap, step, clamp });
    assert(apart(loose, landings), `nothing shares a space: ${loose.map((b) => at(landings, b.id)).join(' ')}`);
    for (const b of loose) {
      const unit = b.width < 100 ? 50 : 100;
      assert((landings.get(b.id).x % unit === 0) && (landings.get(b.id).y % unit === 0), `${b.id} is on the grid`);
    }
    // A rider on its mount overlapped where it stood, and still does.
    const riding = [box('mount', 400, 400, 2), box('rider', 450, 450)];
    const ridden = planLandings(riding, { x: 2000, y: 2000 }, { snap, step, clamp });
    assert((ridden.get('rider').x - ridden.get('mount').x === 50) || (ridden.get('rider').x - ridden.get('mount').x === 100) || (ridden.get('rider').x === ridden.get('mount').x),
      'the rider is still on the mount');
    assert(!apart(riding, ridden), 'a stack is left a stack');
  });

  check('a group teleported to the edge is slid back onto the canvas whole', () => {
    const row = [box('a', 500, 500), box('b', 600, 500), box('c', 700, 500), box('d', 800, 500)];
    const landings = planLandings(row, { x: 3990, y: 2990 }, { snap, step, clamp });
    assert(apart(row, landings), `nothing shares a space: ${row.map((b) => at(landings, b.id)).join(' ')}`);
    for (const b of row) {
      assert(landings.get(b.id).x - landings.get('a').x === b.x - 500, `${b.id} kept its place in the row`);
      assert((landings.get(b.id).x + b.width <= canvasSize.width) && (landings.get(b.id).y + b.height <= canvasSize.height), `${b.id} is wholly on the canvas`);
      assert((landings.get(b.id).x % 100 === 0) && (landings.get(b.id).y % 100 === 0), `${b.id} is on the grid`);
    }
    const corner = planLandings(row, { x: -500, y: -500 }, { snap, step, clamp });
    assert(at(corner, 'a') === '0,0', `the row starts in the corner: ${at(corner, 'a')}`);
    // A selection spread right across the map, with a Large token in it, sent
    // past the far corner: the token furthest out stops at the edge and the
    // rest keep their places behind it.
    const spread = [box('far', 1300, 700), box('a', 100, 500), box('b', 300, 500), box('c', 200, 600), box('big', 100, 800, 2)];
    const sent = planLandings(spread, { x: canvasSize.width + 500, y: canvasSize.height + 500 }, { snap, step, clamp });
    const moved = { x: sent.get('far').x - 1300, y: sent.get('far').y - 700 };
    for (const b of spread) {
      assert((sent.get(b.id).x - b.x === moved.x) && (sent.get(b.id).y - b.y === moved.y), `${b.id} moved with the rest: ${at(sent, b.id)}`);
      assert((sent.get(b.id).x >= 0) && (sent.get(b.id).y >= 0) && (sent.get(b.id).x + b.width <= canvasSize.width) && (sent.get(b.id).y + b.height <= canvasSize.height), `${b.id} is wholly on the canvas`);
    }
    assert((sent.get('far').x === canvasSize.width - 100) && (sent.get('big').y === canvasSize.height - 200), 'the group is hard against the corner');
  });
}

/* ---------------- 5. No grid ---------------- */

const { wallCorners, reach, route: openRoute, circlePoints } = await import(pathToFileURL(join(root, 'scripts/gridless.js')));

{
  const wall = (ax, ay, bx, by) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
  const near = (a, b, slack = 1e-6) => Math.abs(a - b) <= slack;
  const has = (corners, x, y) => corners.some((corner) => near(corner.x, x, 1e-6) && near(corner.y, y, 1e-6));
  // Does the straight line between two places cross a wall? Touching an end does not count.
  const side = (p, q, r) => Math.sign(((q.x - p.x) * (r.y - p.y)) - ((q.y - p.y) * (r.x - p.x)));
  const crosses = (p, q, w) => (side(p, q, w.a) * side(p, q, w.b) < 0) && (side(w.a, w.b, p) * side(w.a, w.b, q) < 0);
  const seesPast = (walls) => (from, to) => !walls.some((w) => crosses(from, to, w));
  const run = (generator) => { let step; do step = generator.next(); while (!step.done); return step.value; };
  const far = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

  check('a route can turn just off the open side of each end of a wall', () => {
    // One wall: a place straight off each end.
    const one = wallCorners([wall(0, 0, 100, 0)], 10);
    assert(one.length === 2 && has(one, -10, 0) && has(one, 110, 0), `a lone wall: ${JSON.stringify(one)}`);
    // Two walls end to end are one wall.
    const straight = wallCorners([wall(0, 0, 100, 0), wall(100, 0, 250, 0)], 10);
    assert(straight.length === 2 && has(straight, -10, 0) && has(straight, 260, 0), `end to end: ${JSON.stringify(straight)}`);
    // A corner: only its outside, and the two free ends.
    const bend = wallCorners([wall(0, 0, 100, 0), wall(100, 0, 100, 100)], 10);
    const out = 10 / Math.SQRT2;
    assert(bend.length === 3, `a bend has three: ${JSON.stringify(bend)}`);
    assert(has(bend, 100 + out, -out), 'the outside of the bend');
    assert(!bend.some((corner) => (corner.x < 100) && (corner.x > 0) && (corner.y > 0)), 'nothing in the crook of the bend');
    // A closed room: the four outside corners, none inside.
    const room = wallCorners([wall(0, 0, 100, 0), wall(100, 0, 100, 100), wall(100, 100, 0, 100), wall(0, 100, 0, 0)], 10);
    assert(room.length === 4, `a room has four: ${JSON.stringify(room)}`);
    assert(room.every((corner) => (corner.x < 0 || corner.x > 100) && (corner.y < 0 || corner.y > 100)), 'all four are outside it');
    // Four walls meeting like a plus sign leave nothing to turn at in the middle.
    const plus = wallCorners([wall(0, 0, 100, 0), wall(0, 0, -100, 0), wall(0, 0, 0, 100), wall(0, 0, 0, -100)], 10);
    assert(plus.length === 4 && !plus.some((corner) => far(corner, { x: 0, y: 0 }) < 50), `a plus: ${JSON.stringify(plus)}`);
    // A wall of no length is no wall.
    assert(wallCorners([wall(5, 5, 5, 5)], 10).length === 0, 'a wall of no length');
  });

  check('the range with no grid goes round the ends of walls', () => {
    // A wall across the way, 300 px ahead, 400 px wide.
    const walls = [wall(300, -200, 300, 200)];
    const corners = wallCorners(walls, 10);
    const start = { x: 0, y: 0 };
    const sees = seesPast(walls);
    const open = run(reach({ start, limit: 1000, corners: [], sees }));
    assert(open.length === 1 && open[0].cost === 0, 'open ground: only the start');
    const reached = run(reach({ start, limit: 1000, corners, sees }));
    assert(reached.length === 3, `the start and both ends: ${reached.length}`);
    assert(reached[0].cost === 0 && !reached[0].via, 'the start comes first');
    for (const place of reached.slice(1)) {
      assert(near(place.cost, far(start, place)), 'an end in plain view costs the straight line to it');
      assert(place.via === reached[0], 'and is reached from the start');
    }
    assert(reached[1].cost <= reached[2].cost, 'nearest first');
    // Not far enough to get to either end: just the start.
    assert(run(reach({ start, limit: 300, corners, sees })).length === 1, 'the ends are out of range');
    // A second wall hidden behind the first: its ends are reached by way of the first.
    const more = [...walls, wall(500, 0, 500, 300)];
    const hidden = run(reach({ start, limit: 1000, corners: wallCorners(more, 10), sees: seesPast(more) }));
    const top = hidden.find((place) => near(place.x, 500) && near(place.y, -10));
    assert(top && top.via && (top.via !== hidden[0]), 'the far wall end is reached round the near wall');
    assert(near(top.cost, top.via.cost + far(top.via, top)), 'and costs the way round');
  });

  check('a route with no grid is a string pulled tight round the walls', () => {
    const walls = [wall(300, -200, 300, 100)];
    const corners = wallCorners(walls, 10);
    const sees = seesPast(walls);
    const start = { x: 0, y: 0 };
    // In plain view: no corners, the straight line.
    const clear = run(openRoute({ start, goal: { x: 200, y: 50 }, corners, sees }));
    assert(clear && (clear.corners.length === 0) && near(clear.cost, far(start, { x: 200, y: 50 })), 'a goal in view is gone to straight');
    // Behind the wall: round the nearer end, which is the lower one.
    const goal = { x: 600, y: 0 };
    const round = run(openRoute({ start, goal, corners, sees }));
    assert(round && (round.corners.length === 1), `one turn: ${JSON.stringify(round)}`);
    assert(near(round.corners[0].x, 300) && near(round.corners[0].y, 110), 'at the nearer end of the wall');
    assert(near(round.cost, far(start, round.corners[0]) + far(round.corners[0], goal)), 'costing the two straight legs');
    // The long way round is never taken, and a limit shorter than the short way finds nothing.
    assert(run(openRoute({ start, goal, corners, sees, limit: round.cost - 1 })) === null, 'too far for the limit');
    // Shut in a room: no way.
    const room = [wall(500, -100, 700, -100), wall(700, -100, 700, 100), wall(700, 100, 500, 100), wall(500, 100, 500, -100)];
    // (A goal off the room's diagonals: the stand-in for the token here lets a line through the exact point where two walls meet.)
    assert(run(openRoute({ start, goal: { x: 620, y: 30 }, corners: wallCorners(room, 10), sees: seesPast(room) })) === null, 'no way into a closed room');
    // Two walls to thread: a turn at each.
    const two = [wall(300, -1000, 300, 100), wall(600, -100, 600, 1000)];
    const threaded = run(openRoute({ start, goal: { x: 900, y: 0 }, corners: wallCorners(two, 10), sees: seesPast(two) }));
    assert(threaded && (threaded.corners.length === 2), `two turns: ${JSON.stringify(threaded)}`);
    assert(near(threaded.corners[0].x, 300) && near(threaded.corners[1].x, 600), 'in the order they are met');
  });

  check('a circle is drawn finely enough and no finer', () => {
    const small = circlePoints(0, 0, 10);
    const big = circlePoints(50, 50, 100000);
    assert(small.length === 48, 'never fewer than 24 pieces');
    assert(big.length === 360, 'never more than 180');
    for (let n = 0; n < big.length; n += 2) assert(near(Math.hypot(big[n] - 50, big[n + 1] - 50), 100000, 1e-6), 'every point on the rim');
  });
}

/* ---------------- Doors ---------------- */

{
  const { spentAfterAction } = await import(pathToFileURL(join(root, 'scripts/reachability.js')));
  const systems = await import(pathToFileURL(join(root, 'scripts/systems.js')));
  const { doorsAmong } = await import(pathToFileURL(join(root, 'scripts/doors.js')));

  check('a wall the user has not seen does not stop a door being asked about', () => {
    const door = { name: 'door' };
    const second = { name: 'second door' };
    const wall = { name: 'wall' };
    const canOpen = (found) => (found === door) || (found === second);
    const at = (x, ...walls) => ({ x, y: 0, edges: new Set(walls.map((object) => ({ object }))) });
    const same = (a, b) => (a?.length === b?.length) && a.every((one, n) => one === b[n]);
    // Someone who sees everything: a wall behind the door is in the way.
    assert(same(doorsAmong([at(1, door)], { canOpen }), [door]), 'a door alone');
    assert(same(doorsAmong([at(1, door), at(2, second)], { canOpen }), [door, second]), 'two doors, in the order met');
    assert(doorsAmong([at(1, door), at(2, wall)], { canOpen }) === null, 'a wall behind the door');
    assert(doorsAmong([], { canOpen }) === null && doorsAmong(null, { canOpen }) === null, 'nothing in the way');
    // A player who has seen as far as the door and no further.
    const known = (hit) => hit.x <= 1;
    assert(same(doorsAmong([at(1, door), at(2, wall)], { canOpen, known }), [door]), 'an unseen wall behind the door is left out');
    assert(same(doorsAmong([at(1, door), at(2, second)], { canOpen, known }), [door]), 'and so is an unseen door');
    assert(doorsAmong([at(1, wall), at(2, door)], { canOpen, known }) === null, 'a wall they have seen is still a wall');
    assert(doorsAmong([at(1, door, wall)], { canOpen, known }) === null, 'and so is one that meets the door where they can see');
    assert(doorsAmong([at(2, door)], { canOpen, known }) === null, 'a door they have not seen is not asked about');
  });

  check('an action taken on the way ends the move and costs a band', () => {
    const strides = [20, 40, 60];
    // Ten feet into the first Stride: that Stride is over, the action is the second, one is left.
    assert(spentAfterAction(10, strides) === 40, 'part of a Stride counts as the whole of it');
    // Not moved yet: only the action is spent.
    assert(spentAfterAction(0, strides) === 20, 'an action from a standing start costs one band');
    // A whole Stride walked exactly: nothing of it is lost, the action is the second.
    assert(spentAfterAction(20, strides) === 40, 'a Stride walked to its end loses nothing');
    // Into the second Stride: both are over and the action is the third.
    assert(spentAfterAction(25, strides) === 60, 'two Strides and the action make the turn');
    // Into the third: there is no fourth to spend, and nothing is given back.
    assert(spentAfterAction(45, strides) === 60, 'never past the last band');
    assert(spentAfterAction(70, strides) === 70, 'never less than was moved');
    // A second door in the same turn counts from what the first left.
    assert(spentAfterAction(spentAfterAction(10, strides) + 5, strides) === 60, 'a second action after moving on');
    assert(spentAfterAction(15, []) === 15, 'no bands, nothing to write off');
  });

  check('only the three-action systems make a door an action', () => {
    const presets = systems.SYSTEM_PRESETS;
    assert(presets.pf2e.doorAction === true && presets.sf2e.doorAction === true, 'Pathfinder and Starfinder 2e');
    for (const [id, preset] of Object.entries(presets)) {
      if (!['pf2e', 'sf2e'].includes(id)) assert(!preset.doorAction, `${id} does not`);
    }
  });
}

/* ---------------- Conditions and enemies ---------------- */

{
  const systems = await import(pathToFileURL(join(root, 'scripts/systems.js')));
  const { actionsFromConditions, bandsForActions, passesBySize, resolveSpeed } = systems;

  check('conditions change how many actions a creature has', () => {
    assert(actionsFromConditions({}) === 3, 'three as a rule');
    assert(actionsFromConditions({ quickened: true }) === 4, 'quickened gives a fourth');
    assert(actionsFromConditions({ slowed: 1 }) === 2, 'slowed 1 takes one');
    assert(actionsFromConditions({ slowed: 2, quickened: true }) === 2, 'quickened and slowed 2');
    assert(actionsFromConditions({ slowed: 1, stunned: 2 }) === 1, 'stunned overrides slowed: the greater, not the sum');
    assert(actionsFromConditions({ stunned: 5 }) === 0, 'never fewer than none');
    assert(actionsFromConditions({ held: true, quickened: true }) === 0, 'held where it is: none, whatever else');
  });

  check('the bands follow the number of actions', () => {
    assert(JSON.stringify(bandsForActions([1, 2, 3], 2)) === '[1,2]', 'fewer actions, the nearest bands');
    assert(JSON.stringify(bandsForActions([1, 2, 3], 4)) === '[1,2,3,4]', 'a fourth at the same spacing');
    assert(JSON.stringify(bandsForActions([1, 2, 3], 3)) === '[1,2,3]', 'three is three');
    assert(JSON.stringify(bandsForActions([1, 2, 3], 0)) === '[]', 'none');
    assert(JSON.stringify(bandsForActions([1, 2], null)) === '[1,2]', 'a system that does not count actions is left alone');
    assert(JSON.stringify(bandsForActions([2], 3)) === '[2,4,6]', 'one band repeats itself');
  });

  check('a prone creature in the three-action systems crawls', () => {
    const actor = { system: { movement: { speeds: { land: { value: 25, crawl: 5, step: 5 }, fly: { value: 40 } } } } };
    for (const id of ['pf2e', 'sf2e']) {
      const preset = systems.SYSTEM_PRESETS[id];
      assert(resolveSpeed(actor, 'crawl', preset)?.value === 5, `${id}: crawl is what a Crawl covers`);
      assert(resolveSpeed(actor, 'crawl', preset)?.action === 'crawl' && preset.covered.includes('crawl'), `${id}: and is known to be ground covered, not a rate`);
      assert(resolveSpeed({ system: { movement: { speeds: { land: { value: 5, crawl: null } } } } }, 'crawl', preset)?.action === 'walk', `${id}: with no Crawl of its own, the land Speed answers as walking`);
      assert(resolveSpeed(actor, 'walk', preset)?.value === 25, `${id}: walking is the land Speed`);
      assert(resolveSpeed(actor, 'fly', preset)?.value === 40, `${id}: flying is its own`);
      assert(typeof preset.actions === 'function' && preset.actions({}) === null, `${id}: an actor with no conditions to read is left alone`);
      const slowed = { hasCondition: (slug) => slug === 'slowed', getCondition: () => ({ value: 2 }) };
      assert(preset.actions(slowed) === 1, `${id}: slowed 2 leaves one action`);
      const grabbed = { hasCondition: (slug) => slug === 'grabbed', getCondition: () => null };
      assert(preset.actions(grabbed) === 0, `${id}: grabbed goes nowhere`);
    }
  });

  check('who may be moved through in the three-action systems', () => {
    assert(!passesBySize('med', 'med') && !passesBySize('med', 'lg'), 'the same size, or one apart, is in the way');
    assert(passesBySize('sm', 'huge'), 'Small past Huge is three sizes');
    assert(!passesBySize('med', 'huge'), 'two sizes is not enough');
    assert(passesBySize('med', 'grg') && passesBySize('grg', 'med'), 'three sizes, either way round');
    assert(passesBySize('tiny', 'med') && passesBySize('tiny', 'tiny'), 'a Tiny creature goes through anyone');
    assert(!passesBySize('med', 'tiny'), 'but a Medium one not through a Tiny one');
    assert(!passesBySize('med', undefined), 'an unknown size passes nobody');
    const barrier = systems.SYSTEM_PRESETS.pf2e.barrier;
    const foe = { alliance: 'opposition', size: 'med', isDead: false };
    const hero = { alliance: 'party', size: 'med', isEnemyOf(other) { return this.alliance !== other.alliance; } };
    assert(barrier.foes(hero, foe) === true && barrier.foes(hero, { alliance: 'party' }) === false, 'enemies are of the other alliance');
    assert(barrier.foes({}, foe) === null, 'an actor that cannot say is left to token disposition');
    assert(barrier.passes(hero, { ...foe, isDead: true }) && !barrier.passes(hero, foe), 'the dead can be passed');
    assert(!systems.SYSTEM_PRESETS.dnd5e.barrier, 'D&D stops a move at an enemy itself');
  });
}

/* ---------------- Tumbling through an enemy ---------------- */

{
  const systems = await import(pathToFileURL(join(root, 'scripts/systems.js')));
  const { tumbleStart } = await import(pathToFileURL(join(root, 'scripts/reachability.js')));
  const strides = [25, 50, 75];
  const same = (got, want) => Object.entries(want).every(([key, value]) => got[key] === value);

  check('a tumble is made with the action in hand if what is left of it is enough', () => {
    // A Medium enemy from next to it: 10 through, 5 out.
    assert(same(tumbleStart(0, strides, 15), { from: 0, room: 25, end: 25, fresh: false, fits: true }), 'nothing moved yet');
    assert(same(tumbleStart(10, strides, 15), { from: 10, room: 15, end: 25, fresh: false, fits: true }), 'ten walked, fifteen left, fifteen needed');
    assert(same(tumbleStart(25, strides, 15), { from: 25, room: 25, end: 50, fresh: false, fits: true }), 'a whole Stride walked: the next action is the one');
  });

  check('or with the next, and what was left is given up', () => {
    assert(same(tumbleStart(15, strides, 15), { from: 25, room: 25, end: 50, fresh: true, fits: true }), 'ten left is not fifteen');
    assert(same(tumbleStart(40, strides, 25), { from: 50, room: 25, end: 75, fresh: true, fits: true }), 'in the second action, into the third');
    // An action goes through one enemy. A second needs another action, room or no room.
    assert(same(tumbleStart(15, strides, 5, true), { from: 25, end: 50, fresh: true, fits: true }), 'this action has tumbled already');
  });

  check('a Large enemy costs double twice', () => {
    // Two spaces of its space at 10 each, and 5 to step out: a whole Stride of 25.
    assert(same(tumbleStart(0, strides, 25), { from: 0, fresh: false, fits: true }), 'from a standing start it can be done');
    assert(same(tumbleStart(5, strides, 25), { from: 25, fresh: true, fits: true }), 'after one space, only with a new action');
    assert(same(tumbleStart(0, [20, 40, 60], 25), { fits: false }), 'at Speed 20 it cannot be done at all');
    // Huge, straight through: 30 and 5.
    assert(same(tumbleStart(0, strides, 35), { fits: false }), 'three spaces across is more than a Stride of 25');
  });

  check('with no action left there is nothing to tumble with', () => {
    assert(same(tumbleStart(60, strides, 20), { from: 60, room: 15, end: 75, fresh: false, fits: false }), 'the last action, and not enough of it');
    assert(same(tumbleStart(60, strides, 10, true), { fits: false }), 'the last action, and it has tumbled already');
    assert(same(tumbleStart(75, strides, 15), { from: 75, room: 0, end: 75, fits: false }), 'everything spent');
    assert(same(tumbleStart(10, [], 15), { room: 0, fits: false }), 'no bands at all');
  });

  check('only the three-action systems have a Tumble Through', () => {
    const presets = systems.SYSTEM_PRESETS;
    assert(typeof presets.pf2e.tumble?.roll === 'function' && typeof presets.sf2e.tumble?.roll === 'function', 'Pathfinder and Starfinder 2e');
    for (const [id, preset] of Object.entries(presets)) {
      if (!['pf2e', 'sf2e'].includes(id)) assert(!preset.tumble, `${id} does not`);
    }
    assert(systems.tumbleOutcome('success') === 'success' && systems.tumbleOutcome('criticalSuccess') === 'success', 'a critical success is a success');
    assert(systems.tumbleOutcome('failure') === 'failure' && systems.tumbleOutcome('criticalFailure') === 'failure', 'a critical failure is a failure');
    assert(systems.tumbleOutcome(null) === null && systems.tumbleOutcome(undefined) === null && systems.tumbleOutcome('x') === null, 'anything else cannot be read');
  });
}

/* ---------------- Report ---------------- */

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:`);
  for (const failure of failures) console.error(`  x ${failure}`);
  process.exit(1);
}
console.log(`ok: ${passed} checks passed`);
