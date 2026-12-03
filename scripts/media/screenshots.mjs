#!/usr/bin/env node
/**
 * Product screenshots from the browser preview (`pnpm dev`), which runs on the
 * demo seed. Headless Chromium at 1440x900 and 2x, so each image is 2880x1800.
 * The PNGs go to a temporary folder and ffmpeg turns them into WebP.
 *
 *   node scripts/media/screenshots.mjs [--url http://localhost:1420]
 *     [--out docs/media/screenshots] [--png <folder for copies of the PNGs>]
 *
 * The preview seeds a new database on every full load, with new ids, so the
 * script loads the page once and moves around the app the way a person does.
 */
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const { values: args } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:1420" },
    out: { type: "string", default: "docs/media/screenshots" },
    png: { type: "string" },
  },
});
const BASE = args.url.replace(/\/+$/, "");
const OUT = path.resolve(ROOT, args.out);
const PNG_COPIES = args.png ? path.resolve(args.png) : null;

const VIEWPORT = { width: 1440, height: 900 };
/** Empty sidebar space: the pointer rests here so nothing shows a hover. */
const REST = { x: 112, y: 640 };
/** "há 1 minuto" fits the activity column; "há 15 segundos" gets cut. */
const SEED_AGE_MS = 65_000;
const CASE = "Caso exemplo: verificação de identidade";

if (spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status !== 0) {
  console.error("ffmpeg não está no PATH.");
  process.exit(1);
}

const tmp = await mkdtemp(path.join(tmpdir(), "pontes-shots-"));
const browser = await chromium.launch({ headless: true, args: ["--lang=pt-BR"] });
const context = await browser.newContext({
  viewport: VIEWPORT,
  deviceScaleFactor: 2,
  colorScheme: "dark",
  locale: "pt-BR",
  timezoneId: "America/Sao_Paulo",
  reducedMotion: "reduce",
});
const page = await context.newPage();
page.setDefaultTimeout(20_000);
page.on("pageerror", (e) => console.warn(`erro na página: ${e.message}`));

const main = page.locator("main");
const rightPanel = page.getByRole("button", { name: "Fechar painel" });
const shots = [];

async function settle(ms = 600) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.waitForTimeout(ms);
}

/** Through the sidebar, as a click: the "g" chords stop working once the canvas has focus. */
async function go(name) {
  await page.locator("nav").getByRole("link", { name }).first().click();
  await settle();
}

async function closeRightPanel() {
  if (await rightPanel.isVisible()) {
    await rightPanel.click();
    await settle(300);
  }
}

async function setTheme(dark) {
  const isDark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));
  await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
  if ((await isDark()) !== dark) await page.getByRole("button", { name: "Alternar tema" }).click();
  await page.waitForFunction((want) => document.documentElement.classList.contains("dark") === want, dark);
  await settle(400);
}

async function capture(name, { keepFocus = false } = {}) {
  if (!keepFocus) {
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
  }
  await page.mouse.move(REST.x, REST.y);
  await settle(500);
  const file = path.join(tmp, `${name}.png`);
  await page.screenshot({ path: file, animations: "disabled", caret: "hide" });
  shots.push(name);
  console.log(`capturada: ${name}`);
}

/** Scrolls the nearest scrolling ancestor of `locator` so it sits `offset` px below that ancestor's top or above its bottom. */
async function scrollWithin(locator, { align, offset }) {
  await locator.evaluate(
    (el, { align, offset }) => {
      const scrolls = (b) => b.scrollHeight > b.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(b).overflowY);
      let box = el.parentElement;
      while (box && !scrolls(box)) box = box.parentElement;
      if (!box) return;
      const outer = box.getBoundingClientRect();
      const inner = el.getBoundingClientRect();
      box.scrollTop += align === "top" ? inner.top - outer.top - offset : inner.bottom - outer.bottom + offset;
    },
    { align, offset },
  );
  await page.waitForTimeout(300);
}

async function openCanvas() {
  await go(/^Canvas/);
  if (!/#\/canvas\/[^/?]+/.test(page.url())) await main.getByText("Canvas principal").first().click();
  await page.waitForFunction(() => document.querySelectorAll(".react-flow__node").length >= 12);
  await settle(800);
}

/**
 * "Enquadrar tudo" puts the nodes edge to edge, so the wheel then backs off
 * until `margin` px are left on the tighter side. Wheel zoom is 2^(-deltaY/500).
 */
async function fitCanvas(margin = 40) {
  await page.getByRole("button", { name: "Enquadrar tudo" }).click();
  await settle(900);
  const view = await page.evaluate(() => {
    const pane = document.querySelector(".react-flow").getBoundingClientRect();
    const boxes = [...document.querySelectorAll(".react-flow__node")].map((n) => n.getBoundingClientRect());
    const left = Math.min(...boxes.map((b) => b.left));
    const right = Math.max(...boxes.map((b) => b.right));
    const top = Math.min(...boxes.map((b) => b.top));
    const bottom = Math.max(...boxes.map((b) => b.bottom));
    return { pane: { x: pane.x, y: pane.y, w: pane.width, h: pane.height }, w: right - left, h: bottom - top };
  });
  const scale = Math.min((view.pane.w - 2 * margin) / view.w, (view.pane.h - 2 * margin) / view.h);
  if (scale < 1) {
    await page.mouse.move(view.pane.x + view.pane.w / 2, view.pane.y + view.pane.h / 2);
    await page.mouse.wheel(0, Math.log2(1 / scale) * 500);
    await settle(900);
  }
}

/** The case's Ana: the people list follows the active case, so the homonym is not in it. */
async function selectAna() {
  await go(/^Pessoas/);
  await main.getByText("Ana Exemplo", { exact: true }).first().click();
  await page.getByRole("link", { name: /Abrir perfil/ }).waitFor();
}

async function inspectorShowsAna() {
  await page.keyboard.press("Control+i");
  await page.getByRole("link", { name: /Abrir perfil/ }).waitFor();
}

try {
  await page.goto(`${BASE}/#/investigations`);
  await settle();
  const seededAt = Date.now();
  await setTheme(true);

  // The case, made active through the switcher at the top of the sidebar.
  await page.getByRole("button", { name: /Investigação ativa/ }).click();
  await page.getByRole("menuitem", { name: /Caso exemplo/ }).click();
  await settle();

  // Profile of the case's Ana: attributes and relations with status, confidence and sources.
  await selectAna();
  await page.getByRole("link", { name: /Abrir perfil/ }).click();
  await main.getByText("Relações").first().waitFor();
  await closeRightPanel();
  await capture("perfil");

  // Canvas over the whole width, then with Ana in the details panel: the hero.
  await openCanvas();
  await capture("canvas");
  await inspectorShowsAna();
  await fitCanvas();
  await capture("hero-escuro");
  await closeRightPanel();

  // Evidence: the table and the detail of a document, from its title down to its hash.
  await go(/^Evidências/);
  await main.getByText("Currículo de Ana Exemplo da Silva").first().click();
  // The table also has "Título" and "SHA-256" column headers, so both are looked up in the detail.
  const details = main.getByRole("tabpanel");
  await details.locator("dt", { hasText: /^SHA-256$/ }).waitFor();
  await scrollWithin(details.getByText("Título", { exact: true }).first(), { align: "top", offset: 16 });
  await capture("evidencias");

  // Username search: every result of the run, with the filters on top.
  await go(/^Ferramentas/);
  await main.getByText("ana_exemplo").first().click();
  await page.getByRole("tab", { name: /Todos/ }).click();
  await main.getByText("Vídeo Exemplo").waitFor();
  await capture("ferramentas");

  await go(/^Revisão/);
  await main.getByText("Resumo das fontes primárias").waitFor();
  await capture("revisao");

  // Report: the profile section, with its sources and the citations below it.
  await go(/^Relatórios/);
  await main.getByText("Verificação de identidade de Ana Exemplo").first().click();
  await main.getByText("3. Identidades").first().waitFor();
  await settle(800);
  await main.getByText("2. Perfil", { exact: true }).first().click();
  await settle(400);
  // End on the networks section, before the cut-off first line of the next one.
  await scrollWithin(main.getByText(/Bruno Exemplo trabalha em Empresa Exemplo/).first(), { align: "bottom", offset: 20 });
  await capture("relatorio");

  // Relative times read better in minutes than as a cut "há 15 segun…".
  const wait = SEED_AGE_MS - (Date.now() - seededAt);
  if (wait > 0) await page.waitForTimeout(wait);
  await go(/^Investigações/);
  await main.getByText(CASE).first().click();
  await main.getByText("Propósito").waitFor();
  await capture("investigacao");

  await page.keyboard.press("Control+k");
  await page.keyboard.type("ana_exemplo", { delay: 40 });
  await page.getByRole("dialog").getByText("Captura do perfil").first().waitFor();
  await capture("paleta", { keepFocus: true });
  await page.keyboard.press("Escape");

  // The hero again, in the light theme. Ana again, as the evidence took her place in the panel.
  await selectAna();
  await openCanvas();
  await fitCanvas();
  await setTheme(false);
  await capture("hero-claro");
  await setTheme(true);
  await closeRightPanel();

  // Agent: a session with a finished run and a request waiting for a person.
  // Last, because widening the panel is remembered.
  await selectAna();
  await page.getByRole("link", { name: /Abrir perfil/ }).click();
  await main.getByText("Relações").first().waitFor();
  await page.getByRole("button", { name: "Abrir agente" }).click();
  const separator = page.getByRole("separator");
  const edge = await separator.boundingBox();
  if (edge) {
    await page.mouse.move(edge.x + edge.width / 2, 450);
    await page.mouse.down();
    await page.mouse.move(edge.x - 140, 450, { steps: 12 });
    await page.mouse.up();
  }
  await page.getByText(/Resuma o que o currículo/).first().click();
  const request = page.getByText("Promover a fato", { exact: true });
  await request.waitFor();
  await scrollWithin(request, { align: "top", offset: 20 });
  await capture("agente");
} finally {
  await browser.close();
}

await mkdir(OUT, { recursive: true });
if (PNG_COPIES) await mkdir(PNG_COPIES, { recursive: true });
for (const name of shots) {
  const png = path.join(tmp, `${name}.png`);
  const webp = path.join(OUT, `${name}.webp`);
  const r = spawnSync(
    "ffmpeg",
    ["-y", "-loglevel", "error", "-i", png, "-c:v", "libwebp", "-quality", "90", "-compression_level", "6", webp],
    { stdio: "inherit" },
  );
  if (r.status !== 0) throw new Error(`ffmpeg falhou em ${name}`);
  if (PNG_COPIES) await copyFile(png, path.join(PNG_COPIES, `${name}.png`));
  console.log(`gravada: ${path.relative(ROOT, webp)}`);
}
await rm(tmp, { recursive: true, force: true });
