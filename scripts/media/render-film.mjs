#!/usr/bin/env node
/**
 * Renders the presentation film (scripts/media/film/index.html) frame by
 * frame in headless Chromium and encodes it with ffmpeg:
 *
 *   docs/media/pontes-osint.mp4           H.264, 1920x1080, 30 fps, no audio
 *   docs/media/pontes-osint-poster.webp   the last frame (end card)
 *   docs/media/pontes-osint-preview.webp  animated, 960 px wide, loops: the
 *                                         shorter cut (?cut=preview)
 *
 *   node scripts/media/render-film.mjs [--frames <folder>] [--out docs/media]
 *     [--at 0,119,120] [--skip-capture] [--preview-only]
 *
 * The page has one frame clock: for each frame the script calls
 * window.__film.seek(n), waits two animation frames and takes a screenshot
 * of [data-stage]. The full film goes to <frames>, the preview cut to
 * <frames>/preview. --at only captures the listed frames of the full film
 * into <frames>/check (to measure beats) and encodes nothing.
 * --skip-capture encodes the PNGs already in those folders. --preview-only
 * captures and encodes only the preview.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const FILM = pathToFileURL(path.join(ROOT, "scripts/media/film/index.html")).href;

const { values: args } = parseArgs({
  options: {
    frames: { type: "string", default: path.join(tmpdir(), "pontes-osint-film-frames") },
    out: { type: "string", default: "docs/media" },
    at: { type: "string" },
    "skip-capture": { type: "boolean", default: false },
    "preview-only": { type: "boolean", default: false },
  },
});
const FRAMES = path.resolve(args.frames);
const PREVIEW_FRAMES = path.join(FRAMES, "preview");
const OUT = path.resolve(ROOT, args.out);
const MP4 = path.join(OUT, "pontes-osint.mp4");
const POSTER = path.join(OUT, "pontes-osint-poster.webp");
const PREVIEW = path.join(OUT, "pontes-osint-preview.webp");

// Decimal megabytes, so "10 MB" and "6 MB" hold under either reading.
const MP4_MAX = 10_000_000;
const PREVIEW_MAX = 6_000_000;
/**
 * Tried in order until the preview fits: [fps, quality]. The preview is the
 * shorter cut (~36 s) because the whole film does not fit in 6 MB at 12 fps
 * even at q 40 (8.0 MB); 15 fps does not fit for the cut either (7.2 MB at
 * q 60).
 */
const PREVIEW_STEPS = [
  [12, 70],
  [12, 60],
  [12, 50],
  [10, 50],
  [10, 40],
];

const name = (n) => `f${String(n).padStart(5, "0")}.png`;
const mb = (bytes) => `${(bytes / 1e6).toFixed(2)} MB`;

function ffmpeg(list) {
  const r = spawnSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...list], { stdio: "inherit" });
  if (r.status !== 0) throw new Error(`ffmpeg falhou (${r.status}).`);
}

function ffmpegAsync(list) {
  return new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...list], { stdio: "inherit" });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg falhou (${code}).`))));
  });
}

if (spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status !== 0) {
  console.error("ffmpeg não está no PATH.");
  process.exit(1);
}

/** Opens the film at `url` and checks that fonts, images and the stage are ready. */
async function openFilm(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.warn(`erro na página: ${e.message}`));
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => window.__film && window.__film.ready === true, null, { timeout: 30_000 });
  const info = await page.evaluate(async () => {
    await document.fonts.ready;
    const imgs = [...document.images];
    return {
      length: window.__film.length,
      fps: window.__film.fps,
      error: window.__film.error,
      scenes: window.__film.scenes,
      images: imgs.length,
      broken: imgs.filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src),
      fonts: [...document.fonts].map((f) => `${f.family} ${f.status}`),
    };
  });
  if (info.error) throw new Error(`a página não ficou pronta: ${info.error}`);
  if (info.broken.length) throw new Error(`imagens não carregaram: ${info.broken.join(", ")}`);
  const failed = info.fonts.filter((f) => f.endsWith("error"));
  if (failed.length) throw new Error(`fontes com erro: ${failed.join(", ")}`);

  const stage = await page.$("[data-stage]");
  const box = await stage.boundingBox();
  if (Math.round(box.width) !== 1920 || Math.round(box.height) !== 1080) {
    throw new Error(`o palco mede ${box.width}x${box.height}, não 1920x1080.`);
  }
  return { page, stage, info };
}

/** Scenes of the film at `url` ([{ id, start, end }], in frames). */
async function readScenes(url) {
  const browser = await chromium.launch({ headless: true });
  try {
    return (await openFilm(browser, url)).info.scenes;
  } finally {
    await browser.close();
  }
}

/** Captures `only` (or every frame) of the page at `url` into `dir`. */
async function capture(url, dir, only) {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, stage, info } = await openFilm(browser, url);
    const list = only ?? Array.from({ length: info.length }, (_, i) => i);
    await mkdir(dir, { recursive: true });
    if (!only) {
      // Only PNGs written by this script: never anything else in the folder.
      for (const f of await readdir(dir)) if (/^f\d{5}\.png$/.test(f)) await rm(path.join(dir, f));
    }

    const started = Date.now();
    for (const [i, n] of list.entries()) {
      await page.evaluate(
        (frame) =>
          new Promise((resolve) => {
            window.__film.seek(frame);
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          }),
        n,
      );
      await stage.screenshot({ path: path.join(dir, name(n)), type: "png" });
      if (!only && (i % 150 === 0 || i === list.length - 1)) {
        const s = ((Date.now() - started) / 1000).toFixed(0);
        console.log(`quadro ${i + 1}/${list.length} (${s} s)`);
      }
    }
    console.log(`${list.length} quadros em ${dir}`);
    return info;
  } finally {
    await browser.close();
  }
}

const input = (dir, fps) => ["-framerate", String(fps), "-start_number", "0", "-i", path.join(dir, "f%05d.png")];

async function countFrames(dir) {
  return (await readdir(dir)).filter((f) => /^f\d{5}\.png$/.test(f)).length;
}

async function encodeFilm(length, fps) {
  // MP4: BT.709 limited range, so the colours match the PNGs in players.
  // setparams tags the frames themselves: the output flags alone leave the
  // primaries and the transfer unknown in the stream.
  let crf = 20;
  for (;;) {
    ffmpeg([
      ...input(FRAMES, fps),
      "-vf",
      "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709",
      "-c:v",
      "libx264",
      "-preset",
      "slow",
      "-crf",
      String(crf),
      "-pix_fmt",
      "yuv420p",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      "-colorspace",
      "bt709",
      "-color_range",
      "tv",
      "-movflags",
      "+faststart",
      "-an",
      MP4,
    ]);
    const size = (await stat(MP4)).size;
    console.log(`MP4 crf ${crf}: ${mb(size)}`);
    if (size <= MP4_MAX || crf >= 30) break;
    crf += 2;
  }

  ffmpeg(["-i", path.join(FRAMES, name(length - 1)), "-c:v", "libwebp", "-lossless", "0", "-q:v", "90", "-compression_level", "6", POSTER]);
  console.log(`poster: ${mb((await stat(POSTER)).size)}`);

  const probe = spawnSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,r_frame_rate,pix_fmt,nb_frames,color_range,color_primaries,color_transfer,color_space:format=duration,size", "-of", "default=nw=1", MP4],
    { encoding: "utf8" },
  );
  console.log(probe.stdout.trim());
}

/** RIFF chunks of a WebP file: [{ id, data }]. */
function chunks(buf) {
  if (buf.toString("latin1", 0, 4) !== "RIFF" || buf.toString("latin1", 8, 12) !== "WEBP") throw new Error("não é um WebP.");
  const out = [];
  for (let i = 12; i + 8 <= buf.length; ) {
    const size = buf.readUInt32LE(i + 4);
    out.push({ id: buf.toString("latin1", i, i + 4), data: buf.subarray(i + 8, i + 8 + size) });
    i += 8 + size + (size & 1);
  }
  return out;
}

function chunk(id, data) {
  const head = Buffer.alloc(8);
  head.write(id, 0, "latin1");
  head.writeUInt32LE(data.length, 4);
  return data.length & 1 ? [head, data, Buffer.alloc(1)] : [head, data];
}

/**
 * Joins animated WebPs into one by concatenating their frames (ANMF). The
 * first frame of each part must redraw the whole canvas without blending,
 * so nothing from the previous part survives the join.
 */
async function joinWebp(parts, out) {
  let vp8x = null;
  let anim = null;
  const frames = [];
  for (const part of parts) {
    const cs = chunks(await readFile(part));
    const x = cs.find((c) => c.id === "VP8X");
    const a = cs.find((c) => c.id === "ANIM");
    const fr = cs.filter((c) => c.id === "ANMF");
    if (!x || !a || !fr.length) throw new Error(`${part}: não é um WebP animado.`);
    if (!vp8x) {
      vp8x = Buffer.from(x.data);
      anim = a.data;
    } else if (!x.data.subarray(4).equals(vp8x.subarray(4))) {
      throw new Error(`${part}: tamanho de tela diferente.`);
    }
    vp8x[0] |= x.data[0];
    const f0 = fr[0].data;
    const whole =
      f0.readUIntLE(0, 3) === 0 &&
      f0.readUIntLE(3, 3) === 0 &&
      f0.readUIntLE(6, 3) === vp8x.readUIntLE(4, 3) &&
      f0.readUIntLE(9, 3) === vp8x.readUIntLE(7, 3) &&
      (f0[15] & 2) !== 0;
    if (!whole) throw new Error(`${part}: o primeiro quadro não redesenha a tela inteira.`);
    frames.push(...fr);
  }
  const body = [Buffer.from("WEBP", "latin1"), ...chunk("VP8X", vp8x), ...chunk("ANIM", anim), ...frames.flatMap((f) => chunk("ANMF", f.data))];
  const head = Buffer.alloc(8);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.reduce((n, b) => n + b.length, 0), 4);
  await writeFile(out, Buffer.concat([head, ...body]));
}

/**
 * The preview is encoded in parts, one per scene, and the parts are joined.
 * In one long run, libwebp's lossy animation keeps blocks that changed less
 * than a quality-dependent tolerance since the previous frame, so small
 * errors add up: the previous scene's header left a faint trail that was
 * still visible after the cut. Each part starts with a frame that redraws
 * the whole canvas, so every cut starts clean.
 */
async function encodePreview(fps, scenes) {
  const parts = path.join(PREVIEW_FRAMES, "parts");
  let chosen = null;
  let smallFps = null;
  let count = 0;
  for (const [pfps, q] of PREVIEW_STEPS) {
    if (pfps !== smallFps) {
      await rm(parts, { recursive: true, force: true });
      await mkdir(parts, { recursive: true });
      ffmpeg([...input(PREVIEW_FRAMES, fps), "-vf", `fps=${pfps},scale=960:-2:flags=lanczos`, "-start_number", "0", path.join(parts, "p%05d.png")]);
      count = (await readdir(parts)).filter((f) => /^p\d{5}\.png$/.test(f)).length;
      smallFps = pfps;
    }
    // First preview frame at or after each cut.
    const cuts = [...new Set(scenes.map((s) => Math.ceil((s.start * pfps) / fps)))].filter((k) => k > 0 && k < count);
    const bounds = [0, ...cuts, count];
    const files = bounds.slice(0, -1).map((_, i) => path.join(parts, `part${i}-q${q}.webp`));
    await Promise.all(
      files.map((file, i) =>
        ffmpegAsync([
          "-framerate",
          String(pfps),
          "-start_number",
          String(bounds[i]),
          "-i",
          path.join(parts, "p%05d.png"),
          "-frames:v",
          String(bounds[i + 1] - bounds[i]),
          "-c:v",
          "libwebp_anim",
          "-lossless",
          "0",
          "-q:v",
          String(q),
          "-compression_level",
          "6",
          "-loop",
          "0",
          "-an",
          file,
        ]),
      ),
    );
    await joinWebp(files, PREVIEW);
    const size = (await stat(PREVIEW)).size;
    console.log(`prévia ${pfps} fps, q ${q}: ${mb(size)} (${files.length} partes)`);
    chosen = { fps: pfps, q, size };
    if (size <= PREVIEW_MAX) break;
  }
  if (chosen.size > PREVIEW_MAX) console.warn("a prévia passou de 6 MB mesmo no último passo.");

  // The ANIM chunk stores the loop count (0 = forever); one ANMF per frame.
  const cs = chunks(await readFile(PREVIEW));
  const loops = cs.find((c) => c.id === "ANIM").data.readUInt16LE(4);
  const frames = cs.filter((c) => c.id === "ANMF");
  const ms = frames.reduce((n, f) => n + f.data.readUIntLE(12, 3), 0);
  console.log(`prévia: ${chosen.fps} fps, q ${chosen.q}, ${frames.length} quadros, ${(ms / 1000).toFixed(2)} s, loop ${loops}`);
}

const only = args.at
  ? args.at
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 0)
  : null;
const film = !args["preview-only"];

const PREVIEW_URL = `${FILM}?cut=preview`;

let length;
let fps = 30;
let scenes;
if (args["skip-capture"]) {
  length = await countFrames(FRAMES);
  scenes = await readScenes(PREVIEW_URL);
} else {
  if (film || only) {
    const info = await capture(FILM, only ? path.join(FRAMES, "check") : FRAMES, only);
    length = info.length;
    fps = info.fps;
    if (only) process.exit(0);
  }
  scenes = (await capture(PREVIEW_URL, PREVIEW_FRAMES, null)).scenes;
}

await mkdir(OUT, { recursive: true });
if (film) await encodeFilm(length, fps);
await encodePreview(fps, scenes);
for (const f of film ? [MP4, POSTER, PREVIEW] : [PREVIEW]) console.log(`${path.relative(ROOT, f)}: ${(await stat(f)).size} bytes`);
