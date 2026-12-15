import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { crc32, inflateRawSync } from "node:zlib";
import { vsixArchive } from "../../vite.config.ts";

// The .vsix packager harness (item 45): the archive the build writes
// into dist/ is a real ZIP - every entry's CRC matches its inflated
// bytes, the layout is the vsix layout VS Code installs
// ([Content_Types].xml, extension.vsixmanifest, the extension files
// under extension/), the packaged manifest is the extension's own, and
// the archive is deterministic (byte-identical rebuilds, no clock).

/** ZIP central directory header signature. */
const CENTRAL_SIGNATURE = 0x02014b50;
/** ZIP local file header signature. */
const LOCAL_SIGNATURE = 0x04034b50;
/** ZIP end of central directory signature. */
const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
/** Compression method 8: deflate. */
const ZIP_METHOD_DEFLATE = 8;
/** Central directory header: name, extra and comment length offsets. */
const CENTRAL_NAME_LENGTH_OFFSET = 28;
const CENTRAL_EXTRA_LENGTH_OFFSET = 30;
const CENTRAL_COMMENT_LENGTH_OFFSET = 32;
const CENTRAL_LOCAL_OFFSET_OFFSET = 42;
/** Central directory header size without name, extra and comment. */
const CENTRAL_HEADER_SIZE = 46;
/** Local file header: method, CRC, sizes, name and extra length offsets. */
const LOCAL_METHOD_OFFSET = 8;
const LOCAL_CHECKSUM_OFFSET = 14;
const LOCAL_COMPRESSED_OFFSET = 18;
const LOCAL_NAME_LENGTH_OFFSET = 26;
const LOCAL_EXTRA_LENGTH_OFFSET = 28;
/** Local file header size without name and extra fields. */
const LOCAL_HEADER_SIZE = 30;
/** End of central directory record: entries, directory size and offset. */
const END_OF_CENTRAL_DIRECTORY_SIGNATURE_OFFSET = 0;
const END_OF_CENTRAL_DIRECTORY_ENTRIES_OFFSET = 10;
const END_OF_CENTRAL_DIRECTORY_DIRECTORY_SIZE_OFFSET = 12;
const END_OF_CENTRAL_DIRECTORY_DIRECTORY_OFFSET_OFFSET = 16;
/** End of central directory record size. */
const END_OF_CENTRAL_DIRECTORY_SIZE = 22;

/** The entries the .vsix of editors/vscode must carry, in archive order. */
const EXPECTED_ENTRIES = [
  "[Content_Types].xml",
  "extension.vsixmanifest",
  "extension/README.md",
  "extension/language-configuration.json",
  "extension/package.json",
  "extension/syntaxes/ld.tmLanguage.json",
];

/** Reads every entry of a ZIP archive as name-to-payload, verifying each CRC. */
function readZipEntries(archive: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const endRecordOffset = archive.length - END_OF_CENTRAL_DIRECTORY_SIZE;
  assert.equal(view.getUint32(endRecordOffset + END_OF_CENTRAL_DIRECTORY_SIGNATURE_OFFSET, true), END_OF_CENTRAL_DIRECTORY_SIGNATURE, "the archive ends with the end of central directory record");
  const entryCount = view.getUint16(endRecordOffset + END_OF_CENTRAL_DIRECTORY_ENTRIES_OFFSET, true);
  const directorySize = view.getUint32(endRecordOffset + END_OF_CENTRAL_DIRECTORY_DIRECTORY_SIZE_OFFSET, true);
  const directoryOffset = view.getUint32(endRecordOffset + END_OF_CENTRAL_DIRECTORY_DIRECTORY_OFFSET_OFFSET, true);
  assert.equal(directoryOffset + directorySize, endRecordOffset, "the central directory ends where the end of central directory begins");
  const decoder = new TextDecoder();
  const entries = new Map<string, Uint8Array>();
  let cursor = directoryOffset;
  for (let index = 0; index < entryCount; index += 1) {
    assert.equal(view.getUint32(cursor, true), CENTRAL_SIGNATURE, "central header signature");
    const nameLength = view.getUint16(cursor + CENTRAL_NAME_LENGTH_OFFSET, true);
    const extraLength = view.getUint16(cursor + CENTRAL_EXTRA_LENGTH_OFFSET, true);
    const commentLength = view.getUint16(cursor + CENTRAL_COMMENT_LENGTH_OFFSET, true);
    const localOffset = view.getUint32(cursor + CENTRAL_LOCAL_OFFSET_OFFSET, true);
    const name = decoder.decode(archive.subarray(cursor + CENTRAL_HEADER_SIZE, cursor + CENTRAL_HEADER_SIZE + nameLength));
    assert.equal(view.getUint32(localOffset, true), LOCAL_SIGNATURE, "local header signature");
    assert.equal(view.getUint16(localOffset + LOCAL_METHOD_OFFSET, true), ZIP_METHOD_DEFLATE, "entries are deflated");
    const checksum = view.getUint32(localOffset + LOCAL_CHECKSUM_OFFSET, true);
    const compressedLength = view.getUint32(localOffset + LOCAL_COMPRESSED_OFFSET, true);
    const localNameLength = view.getUint16(localOffset + LOCAL_NAME_LENGTH_OFFSET, true);
    const localExtraLength = view.getUint16(localOffset + LOCAL_EXTRA_LENGTH_OFFSET, true);
    const dataOffset = localOffset + LOCAL_HEADER_SIZE + localNameLength + localExtraLength;
    const payload = inflateRawSync(archive.subarray(dataOffset, dataOffset + compressedLength));
    assert.equal(crc32(payload), checksum, `CRC-32 of ${name}`);
    entries.set(name, payload);
    cursor += CENTRAL_HEADER_SIZE + nameLength + extraLength + commentLength;
  }
  return entries;
}

describe("the .vsix packager of the build (item 45)", () => {
  it("produces a valid zip with the vsix layout VS Code installs", () => {
    const entries = readZipEntries(vsixArchive({ extensionDirectory: "editors/vscode" }));
    assert.deepEqual([...entries.keys()], EXPECTED_ENTRIES);
  });

  it("packages the extension's own manifest and identity in the vsixmanifest", () => {
    const entries = readZipEntries(vsixArchive({ extensionDirectory: "editors/vscode" }));
    const manifestBytes = entries.get("extension/package.json");
    assert.ok(manifestBytes !== undefined, "extension/package.json is packaged");
    assert.deepEqual(Buffer.from(manifestBytes), readFileSync("editors/vscode/package.json"), "the packaged manifest is byte-identical to the source");
    const manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as { name: string; version: string; engines: { vscode: string } };
    const vsixManifest = new TextDecoder().decode(entries.get("extension.vsixmanifest") ?? new Uint8Array());
    assert.ok(vsixManifest.includes(`Id="${manifest.name}"`), "the vsixmanifest carries the extension id");
    assert.ok(vsixManifest.includes(`Version="${manifest.version}"`), "the vsixmanifest carries the extension version");
    assert.ok(vsixManifest.includes(`Value="${manifest.engines.vscode}"`), "the vsixmanifest pins the VS Code engine");
  });

  it("is deterministic: two runs produce byte-identical archives", () => {
    const first = vsixArchive({ extensionDirectory: "editors/vscode" });
    const second = vsixArchive({ extensionDirectory: "editors/vscode" });
    assert.deepEqual(first, second);
  });
});
