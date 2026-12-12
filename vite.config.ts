import react from "@vitejs/plugin-react";
import type { Plugin, ResolvedConfig } from "vite";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

// The Vite root is src/ so the repository root stays exactly the
// allowed-root.txt inventory (no index.html at the root). The dev
// server proxies API calls to the Node server on its loopback address;
// HOST and PORT default to the server's own defaults (127.0.0.1:4173).
//
// The config deliberately imports "vite" as a type only: the default
// export is a plain config object (defineConfig was identity sugar),
// so Node-side harnesses can import this module - and the Open Graph
// encoder below - without the vite package installed.
const SERVER_HOST = process.env.HOST ?? "127.0.0.1";
const SERVER_PORT = process.env.PORT ?? "4173";

// The application version pinned into the footer (issue 24): read
// from package.json at config load, injected as a define so the
// client bundle never reads the file system. The read is
// working-directory relative on purpose: the default bundle loader
// evaluates this config from node_modules/.vite-temp, so this file's
// own URL is not the repository root at evaluation time, while every
// entry point (npm scripts, the harnesses) runs at the package root.
interface PackageManifestShape {
  readonly version: string;
}

// Justification: the manifest shape is validated by the harness pinning the footer version.
  const packageVersion = (JSON.parse(readFileSync("package.json", "utf8")) as PackageManifestShape).version;

// The VS Code extension's own version (item 45): read from the
// extension manifest the same way, so the Install page displays the
// same value the shipped .vsix carries - the documented version is
// the shipped one, measured, never hardcoded.
  const extensionVersion = (JSON.parse(readFileSync("editors/vscode/package.json", "utf8")) as PackageManifestShape).version;

// Open Graph image (issue 24): og:image must be a raster image, the
// repository ships no font, and no image dependency is allowed, so the
// card is the layered-bars mark of src/presentation/Logo.tsx restated
// as geometry (keep the viewBox points in sync with the component),
// rasterized deterministically at build time into the static output.
// Pure Node: a minimal PNG encoder over node:zlib.

/** Width of the Open Graph card, the size crawlers recommend. */
const OG_IMAGE_WIDTH = 1200;
/** Height of the Open Graph card, the size crawlers recommend. */
const OG_IMAGE_HEIGHT = 630;
/** Supersampling factor: the mark is rasterized 2x then box-downsampled. */
const OG_IMAGE_SUPERSAMPLE = 2;
/** Light theme page background (--page-background). */
const OG_BACKGROUND: readonly [number, number, number] = [0xf8, 0xfa, 0xfc];
/** Light theme logo base stroke (--page-foreground). */
const OG_BASE_COLOR: readonly [number, number, number] = [0x0f, 0x17, 0x2a];
/** Light theme logo accent fill (--accent). */
const OG_ACCENT_COLOR: readonly [number, number, number] = [0x15, 0x80, 0x3d];
/** Horizontal center of the mark, in card pixels. */
const OG_MARK_CENTER_X = 600;
/** Vertical center of the mark, in card pixels. */
const OG_MARK_CENTER_Y = 315;
/** Card pixels per viewBox unit: a 24-unit mark becomes 360 px. */
const OG_MARK_SCALE = 15;
/** Stroke width of the mark in viewBox units, as in the Logo component. */
const OG_MARK_STROKE_UNITS = 2;

/** The 32-unit viewBox of the Logo component; its center. */
const OG_VIEWBOX_CENTER = 16;
/** Pixel-center sampling offset used when rounding raster coordinates. */
const PIXEL_CENTER_OFFSET = 0.5;
/** One-pixel padding around rasterized geometry bounds. */
const PIXEL_PADDING = 1;
/** PNG scanline filter byte for "none". */
const PNG_FILTER_NONE = 0;
/** PNG scanline stride: one filter byte per row. */
const PNG_SCANLINE_STRIDE = 1;
/** The brand-mark diamond, in viewBox units (source of truth: src/presentation/Logo.tsx). */
const OG_MARK_DIAMOND: readonly MarkPoint[] = [[16, 4], [28, 10], [16, 16], [4, 10]];
/** The brand-mark chevrons, in viewBox units (source of truth: src/presentation/Logo.tsx). */
const OG_MARK_CHEVRONS: readonly (readonly MarkPoint[])[] = [
  [[4, 16], [16, 22], [28, 16]],
  [[4, 22], [16, 28], [28, 22]],
];
/** RGB channel count of the packed raster. */
const RGB_CHANNELS = 3;
/** The 8-byte PNG file signature. */
const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** IHDR payload format fields: bit depth 8, color type 2 (truecolor RGB), no compression/filter/interlace. */
const PNG_IHDR_FORMAT = Uint8Array.from([8, 2, 0, 0, 0]);
/** PNG chunk overhead: 4-byte length, 4-byte type, 4-byte CRC. */
const PNG_CHUNK_OVERHEAD = 12;
/** Field offsets inside a PNG chunk. */
const PNG_LENGTH_OFFSET = 0;
const PNG_TYPE_OFFSET = 4;
const PNG_DATA_OFFSET = 8;
/** IHDR payload length and its field offsets. */
const PNG_IHDR_LENGTH = 13;
const PNG_IHDR_WIDTH_OFFSET = 0;
const PNG_IHDR_HEIGHT_OFFSET = 4;
const PNG_IHDR_FORMAT_OFFSET = 8;

/** A point in viewBox units (the 32x32 space of the Logo component). */
type MarkPoint = readonly [number, number];
/** A point in supersampled card pixels. */
type PixelPoint = readonly [number, number];

/** The scanline raster target: tightly packed RGB pixels. */
interface RasterTarget {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** Maps a viewBox point to supersampled card pixels. */
function markToPixel(point: MarkPoint): PixelPoint {
  const x = (OG_MARK_CENTER_X + (point[0] - OG_VIEWBOX_CENTER) * OG_MARK_SCALE) * OG_IMAGE_SUPERSAMPLE;
  const y = (OG_MARK_CENTER_Y + (point[1] - OG_VIEWBOX_CENTER) * OG_MARK_SCALE) * OG_IMAGE_SUPERSAMPLE;
  return [x, y];
}

/** Paints one pixel of the target. */
function paintPixel(options: { readonly target: RasterTarget; readonly x: number; readonly y: number; readonly color: readonly [number, number, number] }): void {
  const { target, x, y, color } = options;
  const index = (y * target.width + x) * RGB_CHANNELS;
  target.data[index] = color[0];
  target.data[index + 1] = color[1];
  target.data[index + 2] = color[2];
}

/** Fills one convex-or-concave polygon with the even-odd scanline rule. */
function fillPolygon(options: { readonly target: RasterTarget; readonly polygon: readonly PixelPoint[]; readonly color: readonly [number, number, number] }): void {
  const { target, polygon, color } = options;
  const ys = polygon.map((point) => point[1]);
  const minY = Math.max(0, Math.ceil(Math.min(...ys) - PIXEL_PADDING));
  const maxY = Math.min(target.height - 1, Math.floor(Math.max(...ys) + PIXEL_PADDING));
  for (let y = minY; y <= maxY; y += 1) {
    const scan = y + PIXEL_CENTER_OFFSET;
    const crossings: number[] = [];
    for (let i = 0; i < polygon.length; i += 1) {
      // Annotated as PixelPoint: without the annotation the fallback
      // literal infers number[], so every element read below becomes
      // possibly undefined under noUncheckedIndexedAccess and the
      // typecheck fails (found by CI round 1).
      const a: PixelPoint = polygon[i] ?? [0, 0];
      const b: PixelPoint = polygon[(i + PIXEL_PADDING) % polygon.length] ?? [0, 0];
      if ((a[1] <= scan && b[1] > scan) || (b[1] <= scan && a[1] > scan)) {
        crossings.push(a[0] + ((scan - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
    }
    crossings.sort((left, right) => left - right);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const from = Math.max(0, Math.ceil((crossings[k] ?? 0) - PIXEL_CENTER_OFFSET));
      const to = Math.min(target.width - 1, Math.floor((crossings[k + 1] ?? 0) - PIXEL_CENTER_OFFSET));
      for (let x = from; x <= to; x += 1) {
        paintPixel({ target, x: x, y: y, color: color });
      }
    }
  }
}

/** Fills a circle, used as the round joint of one stroke vertex. */
function fillCircle(options: { readonly target: RasterTarget; readonly center: PixelPoint; readonly radius: number; readonly color: readonly [number, number, number] }): void {
  const { target, center, radius, color } = options;
  const minY = Math.max(0, Math.ceil(center[1] - radius - PIXEL_PADDING));
  const maxY = Math.min(target.height - 1, Math.floor(center[1] + radius + PIXEL_PADDING));
  for (let y = minY; y <= maxY; y += 1) {
    const scan = y + PIXEL_CENTER_OFFSET;
    const offset = scan - center[1];
    const half = Math.sqrt(Math.max(0, radius * radius - offset * offset));
    if (half <= 0) {
      continue;
    }
    const from = Math.max(0, Math.ceil(center[0] - half - PIXEL_CENTER_OFFSET));
    const to = Math.min(target.width - 1, Math.floor(center[0] + half - PIXEL_CENTER_OFFSET));
    for (let x = from; x <= to; x += 1) {
      paintPixel({ target, x: x, y: y, color: color });
    }
  }
}

/**
 * Strokes an open polyline with butt caps and round joints. The SVG of
 * the Logo component uses miter joins; a round joint of the same width
 * differs by less than a pixel here, which the card does not register.
 */
function strokePolyline(options: { readonly target: RasterTarget; readonly points: readonly PixelPoint[]; readonly width: number; readonly color: readonly [number, number, number] }): void {
  const { target, points, width, color } = options;
  const half = width / 2;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a: PixelPoint = points[i] ?? [0, 0];
    const b: PixelPoint = points[i + 1] ?? [0, 0];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const length = Math.hypot(dx, dy);
    if (length === 0) {
      continue;
    }
    const nx = (-dy / length) * half;
    const ny = (dx / length) * half;
    fillPolygon({ target, polygon: [[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]], color });
  }
  for (const point of points) {
    fillCircle({ target, center: point, radius: half, color: color });
  }
}

/** One PNG chunk: length, type, data, CRC. */
function pngChunk(options: { readonly type: string; readonly data: Uint8Array }): Uint8Array {
  const { type, data } = options;
  const ascii = Array.from(type, (character) => character.charCodeAt(0));
  const chunk = new Uint8Array(PNG_CHUNK_OVERHEAD + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(PNG_LENGTH_OFFSET, data.length);
  chunk.set(ascii, PNG_TYPE_OFFSET);
  chunk.set(data, PNG_DATA_OFFSET);
  view.setUint32(PNG_DATA_OFFSET + data.length, crc32(Buffer.concat([Buffer.from(ascii), Buffer.from(data)])));
  return chunk;
}


/** Box-downsamples the supersampled raster into the final card raster. */
function downsampleCard(options: { readonly target: RasterTarget }): Uint8Array {
  const { target } = options;
  const card = new Uint8Array(OG_IMAGE_WIDTH * OG_IMAGE_HEIGHT * RGB_CHANNELS);
  const samples = OG_IMAGE_SUPERSAMPLE * OG_IMAGE_SUPERSAMPLE;
  for (let y = 0; y < OG_IMAGE_HEIGHT; y += 1) {
    for (let x = 0; x < OG_IMAGE_WIDTH; x += 1) {
      for (let channel = 0; channel < RGB_CHANNELS; channel += 1) {
        card[(y * OG_IMAGE_WIDTH + x) * RGB_CHANNELS + channel] = Math.round(
          sampleAverage({ target, x, y, channel }) / samples,
        );
      }
    }
  }
  return card;
}

/** Sums one channel over the supersample block of one card pixel. */
function sampleAverage(options: { readonly target: RasterTarget; readonly x: number; readonly y: number; readonly channel: number }): number {
  const { target, x, y, channel } = options;
  let total = 0;
  for (let sy = 0; sy < OG_IMAGE_SUPERSAMPLE; sy += 1) {
    for (let sx = 0; sx < OG_IMAGE_SUPERSAMPLE; sx += 1) {
      const px = x * OG_IMAGE_SUPERSAMPLE + sx;
      const py = y * OG_IMAGE_SUPERSAMPLE + sy;
      total += target.data[(py * target.width + px) * RGB_CHANNELS + channel] ?? 0;
    }
  }
  return total;
}

/** Assembles the final PNG: signature, IHDR, one filtered IDAT, IEND. */
function encodePng(options: { readonly card: Uint8Array }): Uint8Array {
  const { card } = options;
  const header = new Uint8Array(PNG_IHDR_LENGTH);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(PNG_IHDR_WIDTH_OFFSET, OG_IMAGE_WIDTH);
  headerView.setUint32(PNG_IHDR_HEIGHT_OFFSET, OG_IMAGE_HEIGHT);
  header.set(PNG_IHDR_FORMAT, PNG_IHDR_FORMAT_OFFSET);
  const filtered = new Uint8Array(OG_IMAGE_HEIGHT * (PNG_SCANLINE_STRIDE + OG_IMAGE_WIDTH * RGB_CHANNELS));
  for (let y = 0; y < OG_IMAGE_HEIGHT; y += 1) {
    const rowStart = y * (PNG_SCANLINE_STRIDE + OG_IMAGE_WIDTH * RGB_CHANNELS);
    filtered[rowStart] = PNG_FILTER_NONE;
    filtered.set(card.subarray(y * OG_IMAGE_WIDTH * RGB_CHANNELS, (y + PIXEL_PADDING) * OG_IMAGE_WIDTH * RGB_CHANNELS), rowStart + PIXEL_PADDING);
  }
  const signature = PNG_SIGNATURE;
  const parts = [
    signature,
    pngChunk({ type: "IHDR", data: header }),
    pngChunk({ type: "IDAT", data: new Uint8Array(deflateSync(filtered)) }),
    pngChunk({ type: "IEND", data: new Uint8Array(0) }),
  ];
  const png = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}

/**
 * Encodes the Open Graph card as a deterministic PNG. The geometry is
 * the layered-bars mark (source of truth: src/presentation/Logo.tsx).
 */
export function ogImagePng(): Uint8Array {
  const width = OG_IMAGE_WIDTH * OG_IMAGE_SUPERSAMPLE;
  const height = OG_IMAGE_HEIGHT * OG_IMAGE_SUPERSAMPLE;
  const target: RasterTarget = { width, height, data: new Uint8Array(width * height * RGB_CHANNELS) };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      paintPixel({ target, x: x, y: y, color: OG_BACKGROUND });
    }
  }
  fillPolygon({ target, polygon: OG_MARK_DIAMOND.map(markToPixel), color: OG_ACCENT_COLOR });
  const strokeWidth = OG_MARK_STROKE_UNITS * OG_MARK_SCALE * OG_IMAGE_SUPERSAMPLE;
  for (const chevron of OG_MARK_CHEVRONS) {
    strokePolyline({ target, points: chevron.map(markToPixel), width: strokeWidth, color: OG_BASE_COLOR });
  }

  const card = downsampleCard({ target });
  return encodePng({ card });
}


/**
 * Writes og-image.png into the build output at the end of every build.
 * The output directory is captured from the resolved config: the
 * bundle loader evaluates this module from node_modules/.vite-temp, so
 * a path relative to this file would land inside node_modules.
 */
function ogImagePlugin(): Plugin {
  let resolved: ResolvedConfig | undefined;
  return {
    name: "layered-data:og-image",
    configResolved(config) {
      resolved = config;
    },
    closeBundle() {
      if (resolved === undefined) {
        throw new Error("og-image: the resolved config is not available");
      }
      writeFileSync(join(resolved.root, resolved.build.outDir, "og-image.png"), ogImagePng());
    },
  };
}

export default {
  root: "src",
  define: {
    __APP_VERSION__: JSON.stringify(packageVersion),
    __EXTENSION_VERSION__: JSON.stringify(extensionVersion),
  },
  plugins: [react(), ogImagePlugin()],
  build: {
    outDir: "../dist",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": `http://${SERVER_HOST}:${SERVER_PORT}`,
    },
  },
};
