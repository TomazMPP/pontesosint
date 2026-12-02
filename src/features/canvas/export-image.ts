/**
 * The picture of a canvas. Loaded only when it is asked for. The fonts are
 * given to html-to-image as data: the CSP does not let it fetch them.
 */
import { getViewportForBounds, type Rect } from "@xyflow/react";
import { toBlob, toSvg } from "html-to-image";
import inter from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline";
import mono from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?inline";

export type ImageFormat = "png" | "svg";

const PADDING = 40;
/** Larger canvases are scaled down; a PNG has twice as many pixels. */
const MAX_SIDE = 4000;
const PIXEL_RATIO = 2;

const fontFace = (family: string, url: string) =>
  `@font-face { font-family: "${family}"; font-weight: 100 900; src: url(${url}) format("woff2-variations"); }`;

const FONTS = fontFace("Inter Variable", inter) + fontFace("JetBrains Mono Variable", mono);

/** Only for working on the canvas, not part of the picture. */
const TOOLS = ["react-flow__handle", "react-flow__resize-control", "react-flow__nodesselection"];

const keep = (el: HTMLElement) => !TOOLS.some((name) => el.classList?.contains(name));

export async function canvasImage(format: ImageFormat, bounds: Rect): Promise<Uint8Array> {
  const viewport = document.querySelector<HTMLElement>(".react-flow__viewport");
  if (!viewport) throw new Error("Abra a vista Canvas para exportar a imagem.");

  const scale = Math.min(1, (MAX_SIDE - 2 * PADDING) / Math.max(bounds.width, bounds.height));
  const width = Math.ceil(bounds.width * scale) + 2 * PADDING;
  const height = Math.ceil(bounds.height * scale) + 2 * PADDING;
  const { x, y, zoom } = getViewportForBounds(bounds, width, height, 0.01, 1, `${PADDING}px`);
  const options = {
    width,
    height,
    style: { width: `${width}px`, height: `${height}px`, transform: `translate(${x}px, ${y}px) scale(${zoom})` },
    backgroundColor: getComputedStyle(document.body).backgroundColor,
    fontEmbedCSS: FONTS,
    filter: keep,
  };
  if (format === "svg") {
    const url = await toSvg(viewport, options);
    return new TextEncoder().encode(decodeURIComponent(url.slice(url.indexOf(",") + 1)));
  }
  const blob = await toBlob(viewport, { ...options, pixelRatio: PIXEL_RATIO });
  if (!blob) throw new Error("A imagem não pôde ser gerada.");
  return new Uint8Array(await blob.arrayBuffer());
}
