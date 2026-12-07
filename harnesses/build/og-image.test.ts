import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { describe, it } from "node:test";
import { ogImagePng } from "../../vite.config.ts";

// The Open Graph card (issue 24) is not a committed binary: it is
// generated deterministically from the layered-bars mark geometry of
// src/presentation/Logo.tsx at build time by the plugin in
// vite.config.ts. This harness pins the wire format of that output -
// signature, dimensions, color type - and the rasterized colors, so
// an encoder regression fails before a deploy ships a broken card.

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CARD_WIDTH = 1200;
const CARD_HEIGHT = 630;

/** One parsed PNG: the header fields and the decoded RGB pixels. */
interface ParsedPng {
  readonly width: number;
  readonly height: number;
  readonly bitDepth: number;
  readonly colorType: number;
  readonly pixels: Uint8Array;
}

function readUint32(bytes: Uint8Array, offset: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(offset);
}

/** Parses the strict subset of PNG the encoder emits: one IHDR, one IDAT. */
function parsePng(bytes: Uint8Array): ParsedPng {
  assert.ok(bytes.length > PNG_SIGNATURE.length);
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    assert.equal(bytes[i], PNG_SIGNATURE[i], "PNG signature byte");
  }
  const chunks: { readonly type: string; readonly data: Uint8Array }[] = [];
  let offset = PNG_SIGNATURE.length;
  while (offset + 12 <= bytes.length) {
    const length = readUint32(bytes, offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    chunks.push({ type, data: bytes.subarray(offset + 8, offset + 8 + length) });
    offset += 12 + length;
  }
  const header = chunks.find((chunk) => chunk.type === "IHDR")?.data;
  assert.notEqual(header, undefined);
  const image = chunks.find((chunk) => chunk.type === "IDAT")?.data;
  assert.notEqual(image, undefined);
  const pixels = new Uint8Array(inflateSync(image as Uint8Array));
  const width = readUint32(header as Uint8Array, 0);
  const height = readUint32(header as Uint8Array, 4);
  assert.equal(pixels.length, height * (1 + width * 3), "filtered pixel size");
  return {
    width,
    height,
    bitDepth: (header as Uint8Array)[8] ?? 0,
    colorType: (header as Uint8Array)[9] ?? 0,
    pixels,
  };
}

/** The RGB pixel at (x, y) of a parsed card, as [r, g, b]. */
function pixel(png: ParsedPng, x: number, y: number): readonly [number, number, number] {
  const rowStart = y * (1 + png.width * 3) + 1;
  const index = rowStart + x * 3;
  return [png.pixels[index] ?? 0, png.pixels[index + 1] ?? 0, png.pixels[index + 2] ?? 0];
}

void describe("Open Graph image generation (issue 24)", () => {
  void it("encodes a 1200x630 RGB PNG of the layered-bars mark", () => {
    const png = parsePng(ogImagePng());
    assert.equal(png.width, CARD_WIDTH);
    assert.equal(png.height, CARD_HEIGHT);
    assert.equal(png.bitDepth, 8);
    assert.equal(png.colorType, 2);
  });

  void it("rasterizes the light logo palette of the shell", () => {
    const png = parsePng(ogImagePng());
    // Background: --page-background of the light theme.
    assert.deepEqual(pixel(png, 2, 2), [0xf8, 0xfa, 0xfc]);
    // The accent diamond fills with --accent: its viewBox center
    // (16, 10) lands at card pixel (600, 225).
    assert.deepEqual(pixel(png, 600, 225), [0x15, 0x80, 0x3d]);
    // The base chevron strokes with --page-foreground: the apex of the
    // middle chevron (16, 22) lands at card pixel (600, 405).
    assert.deepEqual(pixel(png, 600, 405), [0x0f, 0x17, 0x2a]);
  });

  void it("is deterministic: two runs encode identical bytes", () => {
    assert.deepEqual(ogImagePng(), ogImagePng());
  });
});
