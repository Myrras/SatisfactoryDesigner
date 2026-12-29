/**
 * A picture of everything on the canvas: a copy of it with the styles, fonts and
 * icons it uses, drawn as an SVG image and from there on a `<canvas>`. All of
 * that has to be inside the SVG, because an SVG image loads nothing.
 */

import { t } from "./i18n";
import { showFar } from "./view";

const SVG = "http://www.w3.org/2000/svg";

/** Only there to edit with. */
const CHROME = "[data-editing], [data-add-port]";
/** Attributes of what stands out only while working on it. */
const STATES = ["data-highlight", "data-built"];
/** What the picture has to show all of. */
const CONTENT = [
  ".react-flow__node",
  ".react-flow__node *",
  ".react-flow__edge path",
  ".react-flow__edgelabel-renderer [data-connection]",
  "[data-total]",
].join();

/** Floor around the factory, and the width of its tiles. */
const MARGIN = 40;
const TILE = 40;
/** The side of a square that is looked at to see whether something is drawn. */
const CELL = 40;
/** How long the fonts and icons inside the SVG may take to show. */
const DRAW_LIMIT = 30_000;

/**
 * Pixels per pixel of the canvas at 100% zoom: sharp, but a huge factory gets
 * fewer, to stay within what a webview draws and a chat accepts.
 */
export const pictureScale = (width: number, height: number) =>
  Math.min(
    2,
    8192 / Math.max(width, height),
    Math.sqrt(32_000_000 / (width * height)),
  );

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where everything is, on the canvas at 100% zoom. */
function bounds(viewport: Element, zoom: number): Box {
  const origin = viewport.getBoundingClientRect();
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const element of viewport.querySelectorAll(CONTENT)) {
    const r = element.getBoundingClientRect();
    if ((!r.width && !r.height) || element.closest(CHROME)) continue;
    left = Math.min(left, r.left);
    top = Math.min(top, r.top);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  const x = Math.floor((left - origin.left) / zoom) - MARGIN;
  const y = Math.floor((top - origin.top) / zoom) - MARGIN;
  return {
    x,
    y,
    width: Math.ceil((right - origin.left) / zoom) + MARGIN - x,
    height: Math.ceil((bottom - origin.top) / zoom) + MARGIN - y,
  };
}

/**
 * The canvas and what is between it and the viewport, for the styles that
 * select by those, showing `box`.
 */
export function copy(flow: HTMLElement, box: Box): HTMLElement {
  const viewport = flow.querySelector<HTMLElement>(".react-flow__viewport")!;
  let tree = viewport.cloneNode(true) as HTMLElement;
  // What is typed in a field is not in its markup.
  const fields = tree.querySelectorAll("input");
  viewport
    .querySelectorAll("input")
    .forEach((field, i) => fields[i].setAttribute("value", field.value));
  tree.querySelectorAll(CHROME).forEach((e) => e.remove());
  tree
    .querySelectorAll(".selected")
    .forEach((e) => e.classList.remove("selected"));
  for (const name of STATES) {
    tree.querySelectorAll(`[${name}]`).forEach((e) => e.removeAttribute(name));
  }
  // Moved without a transform, which WebKit gets wrong in a `foreignObject`.
  Object.assign(tree.style, {
    transform: "none",
    left: `${-box.x}px`,
    top: `${-box.y}px`,
  });
  for (let at = viewport; at !== flow;) {
    at = at.parentElement!;
    const shell = at.cloneNode(false) as HTMLElement;
    shell.append(tree);
    tree = shell;
  }
  const canvas = flow.parentElement!.cloneNode(false) as HTMLElement;
  canvas.style.width = `${box.width}px`;
  canvas.style.height = `${box.height}px`;
  canvas.append(tree);
  return canvas;
}

/** A file of the app or an icon, as a `data:` URL; kept as it is if missing. */
async function inline(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) return url;
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error!);
    reader.readAsDataURL(blob);
  });
}

/** Every style of the app, with the fonts in it. */
async function styleSheet(): Promise<string> {
  const css = [...document.styleSheets]
    .flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText))
    .join("\n");
  const URLS = /url\("(?!data:|#)([^"]+)"\)/g;
  const files = new Map<string, string>();
  await Promise.all(
    [...new Set([...css.matchAll(URLS)].map((m) => m[1]))].map(async (url) =>
      files.set(url, await inline(url)),
    ),
  );
  return css.replace(URLS, (_, url: string) => `url("${files.get(url)}")`);
}

/**
 * Whether these pixels of a square show something: not only the colour of the
 * first one, and not the same as `fallback`.
 */
export function shows(
  pixels: Uint8ClampedArray,
  fallback?: Uint8ClampedArray,
): boolean {
  return (
    pixels.some((value, i) => value !== pixels[i % 4]) &&
    !(fallback && pixels.every((value, i) => value === fallback[i]))
  );
}

/** Resolves when `ready` says so, which it may never do. */
export async function until(ready: () => boolean, limit: number) {
  const end = Date.now() + limit;
  while (!ready()) {
    if (Date.now() > end) throw new Error(t("picture.notDrawn"));
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * Nothing tells when an SVG image has its fonts and icons in, and until then
 * they are missing. So the SVG gets a square for each below the picture, to
 * look at. A font's is compared with the same letter in the font that stands in
 * for it, which some webviews show meanwhile.
 */
function samples(icons: number[]) {
  const fonts = new Map<string, string>();
  for (const face of document.fonts) {
    const family = face.family.replace(/["']/g, "");
    // Each file holds its own letters: the extended one has no plain "H".
    const letter = /U\+100\b/i.test(face.unicodeRange) ? "\u0100" : "H";
    fonts.set(`${family} ${face.weight} ${letter}`, letter);
  }
  const squares: HTMLElement[] = [];
  const add = (content: string | HTMLElement, font = "") => {
    const square = document.createElement("div");
    square.style.cssText = `width:${CELL}px;height:${CELL}px;overflow:hidden;color:#000;font:${font}`;
    square.append(content);
    squares.push(square);
  };
  for (const [key, letter] of fonts) {
    const [, family, weight] = /^(.*) (\S+) \S+$/.exec(key)!;
    add(letter, `${weight} 32px/${CELL}px '${family}', serif`);
    add(letter, `${weight} 32px/${CELL}px serif`);
  }
  for (const i of icons) {
    const image = document.createElement("img");
    image.setAttribute("data-icon", String(i));
    image.style.cssText = `width:${CELL}px;height:${CELL}px`;
    add(image);
  }
  return { squares, fonts: fonts.size };
}

/**
 * CSS that gives the images their picture, each file once: a `data:` URL on
 * every `<img>` makes the SVG of a large factory too big for WebKit.
 */
async function inlineImages(tree: Element) {
  const bySource = new Map<string, HTMLImageElement[]>();
  for (const image of tree.querySelectorAll("img")) {
    const source = image.getAttribute("src")!;
    bySource.set(source, [...(bySource.get(source) ?? []), image]);
  }
  /** Those that were read; a missing file never shows. */
  const read: number[] = [];
  const rules = [...bySource].map(async ([source, images], i) => {
    // A small file of ours is a `data:` URL already, which the CSP keeps from
    // `fetch`.
    const data = source.startsWith("data:") ? source : await inline(source);
    if (data.startsWith("data:")) read.push(i);
    for (const image of images) {
      image.removeAttribute("src");
      image.setAttribute("data-icon", String(i));
    }
    return `img[data-icon="${i}"] { content: url("${data}"); }`;
  });
  return { css: (await Promise.all(rules)).join("\n"), read };
}

/**
 * A PNG of the whole canvas of this React Flow element, shown at `zoom`. For
 * the size of machines and the `spread` see `lib/view`.
 */
export async function picture(
  flow: HTMLElement,
  zoom: number,
  size: number,
  spread: number,
): Promise<Blob> {
  const viewport = flow.querySelector(".react-flow__viewport")!;
  const box = bounds(viewport, zoom);
  const scale = pictureScale(box.width, box.height);
  const width = Math.round(box.width * scale);
  const height = Math.round(box.height * scale);

  const tree = copy(flow, box);
  // By how large machines are in the picture, not on the screen.
  showFar(tree, scale * size);
  const [css, icons] = await Promise.all([styleSheet(), inlineImages(tree)]);

  // The theme and the sizes are set on the root, which the SVG now is.
  const root = document.documentElement;
  const tile = TILE * spread;
  const svg = document.createElementNS(SVG, "svg");
  const { squares, fonts } = samples(icons.read);
  const perRow = Math.floor(box.width / CELL);
  const full = box.height + Math.ceil(squares.length / perRow) * CELL;
  const strip = document.createElement("div");
  strip.style.cssText = `display:grid;grid-template-columns:repeat(${perRow},${CELL}px);background:#fff`;
  strip.append(...squares);
  // At 100%, scaled by `drawImage`: WebKit does not scale what is positioned in
  // a `foreignObject` along with a `viewBox`.
  svg.setAttribute("width", String(box.width));
  svg.setAttribute("height", String(full));
  svg.setAttribute("data-theme", root.dataset.theme ?? "dark");
  svg.setAttribute("style", root.getAttribute("style") ?? "");
  const style = document.createElementNS(SVG, "style");
  // The floor's joints are drawn here: React Flow only draws what is on screen.
  style.textContent = `${css}
${icons.css}
*, *::before, *::after { animation: none !important; transition: none !important; }
.react-flow__edge-path { stroke-opacity: 1 !important; }
.react-flow { background: none !important; }
/* WebKit draws a box shadow wrong when scaled: rings as outlines instead. */
* { box-shadow: none !important; }
.react-flow__handle { outline: calc(2 * var(--u)) solid var(--casing); }
[data-connection] { outline: var(--w) solid var(--casing); }
[data-connection][data-misfit] { outline: calc(4 * var(--w)) solid var(--danger); }
body {
  overflow: hidden;
  background:
    linear-gradient(var(--joint) 1px, transparent 1px) 0 ${-box.y}px / 100% ${tile}px,
    linear-gradient(90deg, var(--joint) 1px, transparent 1px) ${-box.x}px 0 / ${tile}px 100%,
    var(--floor);
}`;
  const foreign = document.createElementNS(SVG, "foreignObject");
  foreign.setAttribute("width", String(box.width));
  foreign.setAttribute("height", String(full));
  const body = document.createElement("body");
  body.lang = root.lang;
  body.append(tree, strip);
  foreign.append(body);
  svg.append(style, foreign);

  const xml = new XMLSerializer()
    .serializeToString(svg)
    // A title can hold characters that XML does not allow.
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "");
  const image = new Image();
  // A `data:` URL: a `blob:` one taints the canvas, and the CSP refuses it.
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  await image.decode();

  const probe = document.createElement("canvas");
  probe.width = probe.height = CELL;
  const eye = probe.getContext("2d", { willReadFrequently: true })!;
  const look = (i: number) => {
    const x = (i % perRow) * CELL;
    const y = box.height + Math.floor(i / perRow) * CELL;
    eye.clearRect(0, 0, CELL, CELL);
    eye.drawImage(image, x, y, CELL, CELL, 0, 0, CELL, CELL);
    return eye.getImageData(0, 0, CELL, CELL).data;
  };
  await until(
    () =>
      squares.every((_, i) => {
        // The squares of the stand-in fonts are only there to compare with.
        if (i >= fonts * 2) return shows(look(i));
        return i % 2 === 1 || shows(look(i), look(i + 1));
      }),
    DRAW_LIMIT,
  );

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas
    .getContext("2d")!
    .drawImage(image, 0, 0, box.width, box.height, 0, 0, width, height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (png) => (png ? resolve(png) : reject(new Error("no PNG"))),
      "image/png",
    ),
  );
}
