/**
 * The picture of a canvas. Loaded only when it is asked for. The fonts are
 * given to html-to-image as data: the CSP does not let it fetch them.
 */
import { getViewportForBounds, type Rect, type Viewport } from "@xyflow/react";
import { toBlob, toSvg } from "html-to-image";
import inter from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline";
import mono from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?inline";

export type ImageFormat = "png" | "svg";

const PADDING = 40;
/** Larger canvases are scaled down; a PNG has twice as many pixels. */
const MAX_SIDE = 4000;
const PIXEL_RATIO = 2;
/**
 * A picture in a report is smaller, so that a PDF with several of them stays
 * under the limits of the exporter (100 megapixels in all).
 */
export const REPORT_SIDE = 1600;

const fontFace = (family: string, url: string) =>
  `@font-face { font-family: "${family}"; font-weight: 100 900; src: url(${url}) format("woff2-variations"); }`;

const FONTS = fontFace("Inter Variable", inter) + fontFace("JetBrains Mono Variable", mono);

/** Only for working on the canvas, not part of the picture. */
const TOOLS = ["react-flow__handle", "react-flow__resize-control", "react-flow__nodesselection"];

const keep = (el: HTMLElement) => !TOOLS.some((name) => el.classList?.contains(name));

export interface Framing {
  /** Size of the picture in CSS pixels. */
  width: number;
  height: number;
  /** What takes the canvas into the picture: `bounds` fit inside, with a margin. */
  viewport: Viewport;
}

/**
 * The picture of `bounds`: never zoomed in, and scaled down to fit `maxSide`.
 * Empty bounds, when every card is hidden, have no zoom that fits them: the
 * viewport would be NaN, the picture blank, and the report would refuse it.
 */
export function framing(bounds: Rect, maxSide: number): Framing {
  if (!(bounds.width > 0 && bounds.height > 0)) {
    throw new Error("Nenhum item está visível no canvas: não há imagem para gerar.");
  }
  const scale = Math.min(1, (maxSide - 2 * PADDING) / Math.max(bounds.width, bounds.height));
  // The product can land a hair above a whole number, and `ceil` would pass `maxSide`.
  const side = (length: number) => Math.min(maxSide, Math.ceil(length * scale) + 2 * PADDING);
  const width = side(bounds.width);
  const height = side(bounds.height);
  return { width, height, viewport: getViewportForBounds(bounds, width, height, 0.01, 1, `${PADDING}px`) };
}

export async function canvasImage(format: ImageFormat, bounds: Rect): Promise<Uint8Array> {
  return render(format, framing(bounds, MAX_SIDE));
}

/** A PNG for the graph section of a report, and the viewport it shows. */
export async function reportPicture(bounds: Rect): Promise<{ bytes: Uint8Array; viewport: Viewport }> {
  const frame = framing(bounds, REPORT_SIDE);
  return { bytes: await render("png", frame), viewport: frame.viewport };
}

async function render(format: ImageFormat, { width, height, viewport: { x, y, zoom } }: Framing): Promise<Uint8Array> {
  const viewport = document.querySelector<HTMLElement>(".react-flow__viewport");
  if (!viewport) throw new Error("Abra a vista Canvas para fazer a imagem.");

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
