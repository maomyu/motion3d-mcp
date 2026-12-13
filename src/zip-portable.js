/**
 * Runtime-agnostic async ZIP archive reader (Store + Deflate) using standard
 * Web Streams DecompressionStream('deflate-raw') — works in BOTH Node 18+ and
 * Cloudflare Workers with zero Node-only imports.
 * Blocks zip-slip path traversal, absolute paths, and Unix symlink entries.
 */

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const UNIX_FILE_TYPE_MASK = 0o170000;
const UNIX_SYMLINK_MODE = 0o120000;

const TEXT_DECODER = new TextDecoder("utf-8", { fatal: false });

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new Error("Invalid ZIP archive buffer");
}

function assertSafeEntryPath(rawPath) {
  if (!rawPath || rawPath.includes("\0")) {
    throw new Error(`Unsafe archive path rejected: ${rawPath}`);
  }
  const normalized = rawPath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Unsafe archive path rejected: ${rawPath}`);
  }
  const segments = normalized.split("/");
  if (segments.some((seg) => seg === "..")) {
    throw new Error(`Unsafe archive path rejected: ${rawPath}`);
  }
  return normalized;
}

async function inflateRawBytes(compData, limit) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("DecompressionStream('deflate-raw') is not available in this runtime");
  }
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  const writePromise = (async () => {
    await writer.write(compData);
    await writer.close();
  })();
  // Prevent unhandled rejection if readable fails before writePromise is awaited
  writePromise.catch(() => {});

  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw Error("ZIP inflated byte limit exceeded");
      }
      chunks.push(value);
    }
    await writePromise;
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Parses ZIP entries in memory with optional single shared top-folder stripping.
 * Returns [{ name, bytes, data: Uint8Array }] — safe for both Node and Workers.
 */
export async function parseZipEntriesAsync(rawBuffer, { stripTopFolder = true, maxUncompressedBytes = 2_000_000, maxEntries = 4096 } = {}) {
  const bytes = toUint8Array(rawBuffer);
  if (bytes.byteLength < 22) {
    throw new Error("Invalid ZIP archive (buffer too small)");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const minOffset = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid ZIP archive (EOCD signature not found)");
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  if (totalEntries > maxEntries) throw Error("ZIP entry limit exceeded");
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const rawEntries = [];

  let ptr = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > bytes.byteLength || view.getUint32(ptr, true) !== CD_SIG) {
      throw new Error("Corrupted ZIP central directory");
    }
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const uncompSize = view.getUint32(ptr + 24, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const externalAttrs = view.getUint32(ptr + 38, true);
    const lfhOffset = view.getUint32(ptr + 42, true);
    const rawName = TEXT_DECODER.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    const normalizedName = rawName.replace(/\\/g, "/");
    if (!normalizedName) continue;

    const unixType = (externalAttrs >>> 16) & UNIX_FILE_TYPE_MASK;
    if (unixType === UNIX_SYMLINK_MODE) {
      throw new Error(`Unsafe symlink entry rejected: ${normalizedName}`);
    }
    if (normalizedName.endsWith("/")) continue;

    const safeName = assertSafeEntryPath(normalizedName);
    rawEntries.push({ name: safeName, method, compSize, uncompSize, lfhOffset });
  }

  let commonPrefix = "";
  if (stripTopFolder && rawEntries.length > 0) {
    const firstSegments = new Set(rawEntries.map((e) => e.name.split("/")[0]).filter(Boolean));
    const candidate = Array.from(firstSegments)[0];
    if (
      firstSegments.size === 1 &&
      candidate !== "." &&
      candidate !== ".." &&
      rawEntries.every((e) => e.name.includes("/"))
    ) {
      commonPrefix = `${candidate}/`;
    }
  }

  const out = [];
  for (const e of rawEntries) {
    const rel = commonPrefix && e.name.startsWith(commonPrefix) ? e.name.slice(commonPrefix.length) : e.name;
    if (!rel) continue;
    assertSafeEntryPath(rel);

    const readData = async () => {
      if (e.uncompSize > maxUncompressedBytes) {
        throw new Error(`File "${rel}" exceeds single-file read limit (${e.uncompSize} bytes)`);
      }
      if (e.lfhOffset + 30 > bytes.byteLength || view.getUint32(e.lfhOffset, true) !== LFH_SIG) {
        throw new Error(`Corrupted local file header for ${rel}`);
      }
      const lfhNameLen = view.getUint16(e.lfhOffset + 26, true);
      const lfhExtraLen = view.getUint16(e.lfhOffset + 28, true);
      const dataStart = e.lfhOffset + 30 + lfhNameLen + lfhExtraLen;
      if (dataStart + e.compSize > bytes.byteLength) {
        throw new Error(`Corrupted ZIP entry data for ${rel}`);
      }
      const compData = bytes.subarray(dataStart, dataStart + e.compSize);
      if (e.method !== 0 && e.method !== 8) throw Error("Unsupported ZIP compression method");
      const data = e.method === 0 ? compData : await inflateRawBytes(compData, Math.min(maxUncompressedBytes, e.uncompSize));
      if (data.length !== e.uncompSize || data.length > maxUncompressedBytes) throw Error("ZIP expanded size mismatch");
      return data;
    };

    out.push({
      path: rel,
      bytes: e.uncompSize,
      readBytes: readData,
      readText: async () => TEXT_DECODER.decode(await readData()),
    });
  }

  return out;
}
