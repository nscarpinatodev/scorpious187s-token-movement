/**
 * Builds the power armor step sounds from recordings.
 *
 *   node tools/build-power-armor-sounds.mjs <folder holding the sources> [outDir] [recipe]
 *
 * The folder is expected to hold the downloads side by side, the two archives
 * unpacked:
 *
 *   robotic/x/robotic/*.wav     "Robotic mechanic step sounds" by Lee Barkovich
 *                               (CC-BY 3.0)
 *                               https://opengameart.org/content/robotic-mechanic-step-sounds
 *   metal/x/metal_steps_NN.wav  "Metal footsteps on concrete" by Thimras (CC0);
 *                               only the "metal" and "both" recipes use it
 *                               https://opengameart.org/content/metal-footsteps-on-concrete
 *   stomp/stomp.flac            "Mech Stomp / Step Sound" by hc (CC0), from a
 *                               recording by Iwan "qubodup" Gabovitch; likewise
 *                               https://opengameart.org/content/mech-stomp-step-sound
 *
 * The steps are Lee Barkovich's four robot steps as he recorded them: the
 * quiet before each is dropped, so that the sound starts on the frame a token
 * lands, the very end is faded, and the level is set. Nothing is mixed in and
 * nothing is synthesised. An earlier version added a made-up servo and a hiss
 * of air, and they sounded like a mouse.
 *
 * `recipe` picks one of the versions that were tried side by side:
 *   robot  the default, and the one that was chosen by ear.
 *   metal  one of Thimras's metal footsteps, played slower so that it is lower
 *          and longer, over hc's mech stomp. Public domain throughout.
 *   both   "metal" with a little of Barkovich's robot movement after each step.
 *
 * Needs ffmpeg on the PATH.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 44100;
const sources = process.argv[2];
if (!sources || !existsSync(sources)) {
  console.error('usage: node tools/build-power-armor-sounds.mjs <folder holding the sources> [outDir] [recipe]');
  process.exit(1);
}
const out = process.argv[3] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'sounds', 'steps');
const recipe = process.argv[4] ?? 'robot';
if (!['metal', 'both', 'robot'].includes(recipe)) {
  console.error(`unknown recipe "${recipe}": one of metal, both, robot`);
  process.exit(1);
}
mkdirSync(out, { recursive: true });

const metal = (n) => join(sources, 'metal', 'x', `metal_steps_${String(n).padStart(2, '0')}.wav`);
const robot = (name) => join(sources, 'robotic', 'x', 'robotic', `${name}.wav`);
const stomp = join(sources, 'stomp', 'stomp.flac');

const gain = (db) => 10 ** (db / 20);
const samples = (seconds) => Math.round(seconds * RATE);
const peakOf = (x) => x.reduce((top, v) => Math.max(top, Math.abs(v)), 0) || 1e-9;
const normalise = (x) => { const peak = peakOf(x); return x.map((v) => v / peak); };

/** Decode to mono floats, optionally through an ffmpeg audio filter. */
function decode(path, filter) {
  if (!existsSync(path)) throw new Error(`missing source: ${path}`);
  const args = ['-v', 'error', '-i', path, '-ac', '1', '-ar', String(RATE)];
  if (filter) args.push('-af', filter);
  const result = spawnSync('ffmpeg', [...args, '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  if (result.status !== 0) throw new Error(`ffmpeg could not read ${path}: ${result.stderr}`);
  const bytes = result.stdout;
  return Float32Array.from(new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4)));
}

/** The same, played slower: lower and longer. `extra` is more ffmpeg filters. */
const slowed = (path, rate, extra = '') => decode(path,
  `aresample=${RATE},asetrate=${Math.round(RATE * rate)},aresample=${RATE}${extra}`);

function fade(x, fadeIn, fadeOut) {
  const a = Math.min(samples(fadeIn), x.length);
  const b = Math.min(samples(fadeOut), x.length);
  for (let i = 0; i < a; i++) x[i] *= i / a;
  for (let i = 0; i < b; i++) x[x.length - 1 - i] *= i / b;
  return x;
}

/** Drop the quiet before the sound starts. */
function trimStart(x, db = -30) {
  const threshold = peakOf(x) * gain(db);
  return x.slice(Math.max(x.findIndex((v) => Math.abs(v) >= threshold) - samples(0.002), 0));
}

/** Sum layers `[samples, dB, start in seconds]`, cap the length, and set the peak. */
function mix(layers, peakDb, seconds) {
  const sum = new Float32Array(samples(seconds));
  for (const [x, db, start = 0] of layers) {
    const g = gain(db);
    const offset = samples(start);
    for (let i = 0; (i < x.length) && (i + offset < sum.length); i++) sum[i + offset] += x[i] * g;
  }
  fade(sum, 0.0005, 0.08);
  const scale = gain(peakDb) / peakOf(sum);
  return sum.map((v) => v * scale);
}

function encode(x, name) {
  const path = join(out, name);
  const result = spawnSync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', '-',
    '-c:a', 'libvorbis', '-q:a', '5', '-map_metadata', '-1', path,
  ], { input: Buffer.from(x.buffer, x.byteOffset, x.byteLength) });
  if (result.status !== 0) throw new Error(`ffmpeg could not write ${path}: ${result.stderr}`);
}

// The four fullest footsteps, and how much slower each is played.
const FEET = [[9, 0.74], [24, 0.78], [25, 0.8], [11, 0.72]];
// For "both": a stretch of robot movement to follow each step, `[file, from, length]` in seconds.
const MOVES = [['robot1', 0.05, 0.3], ['robot3', 0, 0.3], ['robot1', 0.12, 0.3], ['robot3', 0.18, 0.3]];

for (let i = 0; i < 4; i++) {
  const name = `power-${i + 1}.ogg`;
  if (recipe === 'robot') {
    const step = fade(normalise(trimStart(decode(robot(`robotstep${i + 1}`), `aresample=${RATE}`))), 0.001, 0.06);
    encode(mix([[step, 0, 0]], -2, Math.min(step.length / RATE, 0.75)), name);
    continue;
  }
  const [n, rate] = FEET[i];
  const foot = normalise(trimStart(slowed(metal(n), rate, ',bass=g=5:f=110')));
  const weight = normalise(trimStart(slowed(stomp, 0.92 + (i * 0.03), ',lowpass=f=1400')));
  const layers = [[foot, -2, 0], [weight, -5, 0]];
  if (recipe === 'both') {
    const [file, from, length] = MOVES[i];
    const whole = normalise(decode(robot(file), `aresample=${RATE}`));
    layers.push([fade(whole.slice(samples(from), samples(from + length)), 0.03, 0.12), -15, 0.05]);
  }
  encode(mix(layers, -2, recipe === 'both' ? 0.6 : 0.55), name);
}
console.log(`wrote 4 power armor steps (${recipe}) to ${out}`);
