import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

/**
 * Pure-Node ZIP archive parser & safe extractor (Store + Deflate).
 * Zero external binary or npm dependencies; blocks zip-slip path traversal.
 */
export function parseZipEntries(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new Error("Invalid ZIP archive (buffer too small)");
  }

  // Locate End of Central Directory (EOCD) scanning backwards (max comment 65535 bytes)
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid ZIP archive (EOCD signature not found)");
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const entries = [];

  let ptr = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > buffer.length || buffer.readUInt32LE(ptr) !== CD_SIG) {
      throw new Error("Corrupted ZIP central directory");
    }
    const method = buffer.readUInt16LE(ptr + 10);
    const compSize = buffer.readUInt32LE(ptr + 20);
    const nameLen = buffer.readUInt16LE(ptr + 28);
    const extraLen = buffer.readUInt16LE(ptr + 30);
    const commentLen = buffer.readUInt16LE(ptr + 32);
    const lfhOffset = buffer.readUInt32LE(ptr + 42);
    const rawName = buffer.toString("utf8", ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    const normalizedName = rawName.replace(/\\/g, "/");
    if (!normalizedName || normalizedName.endsWith("/")) continue;

    if (lfhOffset + 30 > buffer.length || buffer.readUInt32LE(lfhOffset) !== LFH_SIG) {
      throw new Error(`Corrupted local file header for ${normalizedName}`);
    }
    const lfhNameLen = buffer.readUInt16LE(lfhOffset + 26);
    const lfhExtraLen = buffer.readUInt16LE(lfhOffset + 28);
    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    const compData = buffer.subarray(dataStart, dataStart + compSize);

    let data;
    if (method === 0) {
      data = Buffer.from(compData);
    } else if (method === 8) {
      data = zlib.inflateRawSync(compData);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} in ${normalizedName}`);
    }
    entries.push({ name: normalizedName, data });
  }
  return entries;
}

/**
 * Extracts ZIP entries into targetDir, stripping a single shared top-level folder
 * (e.g. `<slug>/SKILL.md` -> `<targetDir>/SKILL.md`) and enforcing strict path containment.
 */
export function extractZipToDir(buffer, targetDir, { stripTopFolder = true } = {}) {
  const entries = parseZipEntries(buffer);
  if (!entries.length) {
    throw new Error("ZIP archive contained no files");
  }

  let commonPrefix = "";
  if (stripTopFolder) {
    const firstSegments = new Set(entries.map((e) => e.name.split("/")[0]).filter(Boolean));
    if (firstSegments.size === 1 && entries.every((e) => e.name.includes("/"))) {
      commonPrefix = `${Array.from(firstSegments)[0]}/`;
    }
  }

  const rootAbs = path.resolve(targetDir);
  fs.mkdirSync(rootAbs, { recursive: true });
  const written = [];

  for (const entry of entries) {
    const rel = commonPrefix && entry.name.startsWith(commonPrefix)
      ? entry.name.slice(commonPrefix.length)
      : entry.name;
    if (!rel || rel.startsWith("/") || rel.includes("\0")) continue;

    const dest = path.resolve(rootAbs, rel);
    if (dest !== rootAbs && !dest.startsWith(rootAbs + path.sep)) {
      throw new Error(`Unsafe archive path rejected: ${entry.name}`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, entry.data);
    written.push({
      path: rel,
      bytes: entry.data.length,
    });
  }

  return {
    rootDir: rootAbs,
    files: written,
  };
}
