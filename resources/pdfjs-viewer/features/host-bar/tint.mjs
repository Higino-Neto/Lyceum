// The colour the pages of a document have themselves (a scan on old paper, a file
// saved with a paper by an earlier Lyceum), and how to turn it to white.

const SAMPLES = 5;
const SAMPLE_WIDTH = 64;
/** Part of the page, from each side, where there is usually nothing but paper. */
const EDGE = 0.07;
const NEAR = 14;
const WHITE = 249;

const median = values => values.sort((a, b) => a - b)[values.length >> 1];
const near = (a, b) => a.every((value, channel) => Math.abs(value - b[channel]) <= NEAR);

/** The paper of one page, or null when its edges are not all of a colour. */
export function edgeColor(pixels, width, height) {
  const border = Math.max(2, Math.round(width * EDGE));
  const found = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      if (x >= border && x < width - border && y >= border && y < height - border) continue;
      const at = (y * width + x) * 4;
      found.push([pixels[at], pixels[at + 1], pixels[at + 2]]);
    }
  }
  if (found.length === 0) return null;
  const color = [0, 1, 2].map(channel => median(found.map(pixel => pixel[channel])));
  return found.filter(pixel => near(pixel, color)).length >= found.length * 0.7 ? color : null;
}

/** The colour most of the pages looked at share; null when it is white. */
export function sharedTint(colors) {
  const known = colors.filter(Boolean);
  for (const color of known) {
    const same = known.filter(other => near(other, color));
    if (same.length < colors.length * 0.6) continue;
    const shared = [0, 1, 2].map(channel => median(same.map(other => other[channel])));
    if (Math.min(...shared) >= WHITE) return null;
    return {
      color: `#${shared.map(value => value.toString(16).padStart(2, "0")).join("")}`,
      dark: shared[0] * 0.299 + shared[1] * 0.587 + shared[2] * 0.114 <= 140,
    };
  }
  return null;
}

export async function findTint(pdfDocument, layers, wanted) {
  const count = Math.min(SAMPLES, pdfDocument.numPages);
  const colors = [];
  for (let index = 0; index < count; index += 1) {
    try {
      const page = await pdfDocument.getPage(1 + Math.floor(((index + 0.5) / count) * pdfDocument.numPages));
      if (!wanted()) return null;
      const natural = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: SAMPLE_WIDTH / natural.width });
      const canvas = document.createElement("canvas");
      canvas.width = SAMPLE_WIDTH;
      canvas.height = Math.max(1, Math.round(viewport.height));
      const context = canvas.getContext("2d", { willReadFrequently: true });
      await page.render({ canvasContext: context, viewport, optionalContentConfigPromise: layers() }).promise;
      colors.push(edgeColor(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height));
    } catch {
      colors.push(null);
    }
    if (!wanted()) return null;
  }
  return sharedTint(colors);
}

/** What to dodge with: the paper itself becomes white. Dark pages are inverted first. */
export function bleachColor({ color, dark }) {
  if (dark) return color;
  const channel = at => (255 - parseInt(color.slice(at, at + 2), 16)).toString(16).padStart(2, "0");
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

export function bleachCanvas(canvas, tint) {
  const context = canvas.getContext("2d");
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  const fill = (blend, color) => {
    context.globalCompositeOperation = blend;
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
  };
  if (tint.dark) fill("difference", "#ffffff");
  fill("color-dodge", bleachColor(tint));
  context.restore();
}
