import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const UNIX_FILE_TYPE_MASK = 0o170000;
const UNIX_SYMLINK_MODE = 0o120000;

function assertSafeArchivePath(rawPath) {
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

/**
 * Pure-Node ZIP archive parser & safe extractor (Store + Deflate).
 * Zero external binary or npm dependencies; blocks zip-slip path traversal,
 * absolute paths, and symlink entries.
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
  if (totalEntries > 4096) throw Error("ZIP entry limit exceeded");
  let remaining = 128 * 1024 * 1024;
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
    const externalAttrs = buffer.readUInt32LE(ptr + 38);
    const lfhOffset = buffer.readUInt32LE(ptr + 42);
    const rawName = buffer.toString("utf8", ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    const normalizedName = rawName.replace(/\\/g, "/");
    if (!normalizedName) continue;

    // Block Unix/macOS symlink entries encoded in central directory external attributes
    const unixType = (externalAttrs >>> 16) & UNIX_FILE_TYPE_MASK;
    if (unixType === UNIX_SYMLINK_MODE) {
      throw new Error(`Unsafe symlink entry rejected: ${normalizedName}`);
    }

    if (normalizedName.endsWith("/")) continue;

    if (lfhOffset + 30 > buffer.length || buffer.readUInt32LE(lfhOffset) !== LFH_SIG) {
      throw new Error(`Corrupted local file header for ${normalizedName}`);
    }
    const lfhNameLen = buffer.readUInt16LE(lfhOffset + 26);
    const lfhExtraLen = buffer.readUInt16LE(lfhOffset + 28);
    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    if (dataStart + compSize > buffer.length) {
      throw new Error(`Corrupted ZIP entry data for ${normalizedName}`);
    }
    const compData = buffer.subarray(dataStart, dataStart + compSize);

    const expected = buffer.readUInt32LE(lfhOffset + 22);
    if (remaining < 1 || (method === 0 && compSize > remaining)) throw Error("ZIP expanded size limit exceeded");
    let data;
    if (method === 0) {
      data = Buffer.from(compData);
    } else if (method === 8) {
      data = zlib.inflateRawSync(compData, {maxOutputLength:remaining});
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} in ${normalizedName}`);
    }
    if (expected && data.length !== expected) throw Error("ZIP expanded size mismatch");
    remaining -= data.length;
    entries.push({ name: normalizedName, data });
  }
  return entries;
}

const stat = (file) => fs.lstatSync(file, { throwIfNoEntry: false });

function syncPath(file, directory = false) {
  // Windows does not expose directory fsync via Node's fs API.
  if (directory && process.platform === "win32") return;
  const fd = fs.openSync(file,"r");
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function backupFile(source, destination) {
  try { fs.linkSync(source,destination); }
  catch (e) {
    if (!["EPERM","ENOTSUP","EOPNOTSUPP","EMLINK","EXDEV"].includes(e.code)) throw e;
    fs.copyFileSync(source,destination,fs.constants.COPYFILE_EXCL);
    syncPath(destination);
  }
}

function syncDirectories(root, paths) {
  const dirs = new Set([root]);
  for (const filename of paths) {
    for (let dir = path.dirname(filename); !dirs.has(dir); dir = path.dirname(dir)) dirs.add(dir);
  }
  for (const dir of [...dirs].sort((a,b) => b.length - a.length)) {
    if (stat(dir)?.isDirectory()) syncPath(dir,true);
  }
}

function checkedPath(root, rel) {
  assertSafeArchivePath(rel);
  const parts = rel.split("/");
  if (parts.some(p => !p || p === ".")) throw Error("Invalid archive path");
  let file = root;
  for (const part of parts) {
    file = path.join(file, part);
    if (stat(file)?.isSymbolicLink()) throw Error("Unsafe symlink target rejected");
  }
  return file;
}

// A journal is published only after every new file and backup is ready. Rollback is
// repeatable: backup links survive until the journal is removed (the commit point).
function rollback(root, transaction) {
  const journal = path.join(transaction, "journal");
  if (!stat(journal)) return;
  if (!stat(journal).isFile()) throw Error("Invalid recovery journal");
  const { dev, ino, files, directories } = JSON.parse(fs.readFileSync(journal, "utf8"));
  if (!Array.isArray(files) || files.length > 4096 || !Array.isArray(directories) ||
      files.some(f => !Number.isInteger(f.inode) || typeof f.backup !== "boolean"))
    throw Error("Invalid recovery journal");
  const target = stat(root);
  if (!target?.isDirectory() || dev !== target.dev || ino !== target.ino)
    throw Error("Install target changed before recovery");
  const changed = [];
  for (const { rel, backup, inode } of files) {
    const dest = checkedPath(root, rel);
    changed.push(dest);
    if (stat(dest)?.ino !== inode) continue; // not installed, already restored, or replaced by the user
    if (backup) {
      const saved = checkedPath(transaction, "old/" + rel);
      if (!stat(saved)?.isFile()) throw Error("Install backup unavailable");
      const restore = path.join(transaction, "restore");
      fs.rmSync(restore, { force:true });
      backupFile(saved, restore);
      fs.renameSync(restore, dest);
    } else {
      fs.rmSync(dest, { force:true });
    }
  }
  for (const rel of [...directories].reverse()) {
    try { fs.rmdirSync(checkedPath(root,rel)); }
    catch (e) { if (!["ENOENT","ENOTEMPTY","EEXIST"].includes(e.code)) throw e; }
  }
  syncDirectories(root,changed);
  fs.unlinkSync(journal);
  syncPath(transaction,true);
}

// Each process publishes a unique ticket before inspecting peers. At most one
// installer can enter the commit/recovery section; a killed process leaves its
// ticket and journal together for the next invocation targeting this directory.
function recoverPrevious(root, parent, prefix, current) {
  const abandoned = [];
  for (const entry of fs.readdirSync(parent,{withFileTypes:true})) {
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
    const match = /^(\d+)-[A-Za-z0-9]{6}$/.exec(entry.name.slice(prefix.length));
    const previous = path.join(parent,entry.name);
    if (!match || previous === current) continue;
    const ticket = stat(previous);
    if (!ticket?.isDirectory() || (process.getuid && (ticket.uid !== process.getuid() || (ticket.mode & 0o077)))) continue;
    if (!stat(path.join(previous,"abandoned"))) {
      try { process.kill(Number(match[1]),0); }
      catch (e) {
        if (e.code !== "ESRCH") throw e;
        abandoned.push(previous);
        continue;
      }
      throw Error("Install target is busy");
    }
    abandoned.push(previous);
  }

  for (const previous of abandoned) {
    rollback(root,previous);
    fs.rmSync(previous,{recursive:true,force:true});
  }
}

/**
 * Extracts ZIP entries into targetDir, stripping a single shared top-level folder
 * (e.g. `<slug>/SKILL.md` -> `<targetDir>/SKILL.md`) and enforcing strict path
 * containment, absolute-path rejection, and symlink protection.
 */
export function extractZipToDir(buffer, targetDir, { stripTopFolder = true, overwrite = true } = {}) {
  const entries = parseZipEntries(buffer);
  if (!entries.length) {
    throw new Error("ZIP archive contained no files");
  }

  // Validate every raw archive path BEFORE stripping any shared top-level folder
  const safeEntries = entries.map((e) => ({
    ...e,
    name: assertSafeArchivePath(e.name),
  }));

  let commonPrefix = "";
  if (stripTopFolder) {
    const firstSegments = new Set(safeEntries.map((e) => e.name.split("/")[0]).filter(Boolean));
    const candidate = Array.from(firstSegments)[0];
    if (
      firstSegments.size === 1 &&
      candidate !== "." &&
      candidate !== ".." &&
      safeEntries.every((e) => e.name.includes("/"))
    ) {
      commonPrefix = `${candidate}/`;
    }
  }

  const rootAbs = path.resolve(targetDir);
  const parent = path.dirname(rootAbs);
  fs.mkdirSync(parent, {recursive:true});
  const prefix = ".motion3d-install-" + createHash("sha256").update(path.basename(rootAbs)).digest("hex").slice(0,24) + "-";
  const temporary = fs.mkdtempSync(path.join(parent,prefix + process.pid + "-"));
  const staged = path.join(temporary, "new");
  const journal = path.join(temporary, "journal");
  const written = [];
  try {
    recoverPrevious(rootAbs,parent,prefix,temporary);
    const current = stat(rootAbs);
    if (current && !current.isDirectory()) throw Error("Unsafe symlink or non-directory target");
    if (current && !overwrite && fs.readdirSync(rootAbs).length) throw Error("Install target already contains files");

    fs.mkdirSync(staged);
    const files = [];
    const directories = new Set();
    for (const entry of safeEntries) {
      const rel = assertSafeArchivePath(entry.name.slice(commonPrefix.length)).split("/")
        .filter(part => part && part !== ".").join("/");
      const stagedFile = checkedPath(staged,rel);
      fs.mkdirSync(path.dirname(stagedFile), {recursive:true});
      fs.writeFileSync(stagedFile,entry.data,{flag:"wx"});
      syncPath(stagedFile);
      written.push({path:rel,bytes:entry.data.length});
      if (!current) continue;
      const dest = checkedPath(rootAbs,rel);
      const existing = stat(dest);
      if (existing && !existing.isFile()) throw Error("Non-file install destination");
      if (existing) {
        const backup = path.join(temporary,"old",rel);
        fs.mkdirSync(path.dirname(backup),{recursive:true});
        backupFile(dest,backup);
        fs.chmodSync(stagedFile,existing.mode & 0o777);
      }
      for (let dir = path.dirname(rel); dir !== "." && !stat(path.join(rootAbs,dir)); dir = path.dirname(dir))
        directories.add(dir);
      files.push({rel,backup:Boolean(existing),inode:stat(stagedFile).ino});
    }
    const latest = stat(rootAbs);
    if (latest?.dev !== current?.dev || latest?.ino !== current?.ino || latest?.mtimeMs !== current?.mtimeMs)
      throw Error("Install target changed while staging");
    syncDirectories(temporary,written.map(f => path.join(staged,f.path)));
    if (!current) {
      fs.renameSync(staged,rootAbs);
      syncPath(parent,true);
    } else {
      const ordered = [...directories].sort((a,b) => a.split("/").length - b.split("/").length);
      fs.writeFileSync(journal + ".tmp",JSON.stringify({dev:current.dev,ino:current.ino,files,directories:ordered}),{flag:"wx",mode:0o600});
      syncPath(journal + ".tmp");
      syncDirectories(temporary,files.filter(f=>f.backup).map(f=>path.join(temporary,"old",f.rel)));
      fs.renameSync(journal + ".tmp",journal);
      syncPath(temporary,true);
      syncPath(parent,true);
      for (const rel of ordered) fs.mkdirSync(checkedPath(rootAbs,rel));
      for (const {rel} of files) fs.renameSync(path.join(staged,rel),checkedPath(rootAbs,rel));
      syncDirectories(rootAbs,files.map(f=>path.join(rootAbs,f.rel)));
      fs.unlinkSync(journal);
      syncPath(temporary,true);
    }
    return {rootDir:rootAbs,files:written};
  } catch (error) {
    try { rollback(rootAbs,temporary); }
    catch (recoveryError) {
      fs.writeFileSync(path.join(temporary,"abandoned"),"");
      throw new AggregateError([error,recoveryError],"Install rollback needs recovery on next invocation");
    }
    throw error;
  } finally {
    if (!stat(journal)) fs.rmSync(temporary,{recursive:true,force:true});
  }
}
