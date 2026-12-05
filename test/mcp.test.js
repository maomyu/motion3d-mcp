import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import zlib from "node:zlib";

import { extractZipToDir, parseZipEntries } from "../src/zip.js";
import { Motion3DClient, PKG_VERSION, isSameOrigin } from "../src/client.js";
import { tokenizeQuery, scoreSearch, rankSearchCandidates } from "../src/search.js";

/** Builds a minimal valid ZIP buffer (supports method 0=store and 8=deflate). */
function buildTestZip(entries) {
  const localChunks = [];
  const cdChunks = [];
  let offset = 0;

  for (const { name, content, deflate = false } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const rawData = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const compData = deflate ? zlib.deflateRawSync(rawData) : rawData;
    const method = deflate ? 8 : 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(compData.length, 18);
    lfh.writeUInt32LE(rawData.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localChunks.push(lfh, nameBuf, compData);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(compData.length, 20);
    cdh.writeUInt32LE(rawData.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);

    cdChunks.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compData.length;
  }

  const cdBuf = Buffer.concat(cdChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

test("manifest parity: package.json, server.json, and PKG_VERSION stay in sync", () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const srv = JSON.parse(fs.readFileSync(new URL("../server.json", import.meta.url), "utf8"));
  assert.equal(PKG_VERSION, pkg.version);
  assert.equal(srv.version, pkg.version);
  assert.equal(srv.packages[0].version, pkg.version);
  assert.ok(srv.description.length <= 100, `server.json description too long: ${srv.description.length}`);
});

test("zip extractor unpacks store + deflate archives and strips single top folder", () => {
  const zipBuf = buildTestZip([
    { name: "dither-tide/index.html", content: "<h1>Dither Tide</h1>", deflate: true },
    { name: "dither-tide/shaders/main.glsl", content: "void main() {}", deflate: false },
  ]);
  const parsed = parseZipEntries(zipBuf);
  assert.equal(parsed.length, 2);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-zip-ok-"));
  try {
    const out = extractZipToDir(zipBuf, tmpDir, { stripTopFolder: true });
    assert.equal(out.files.length, 2);
    assert.equal(fs.readFileSync(path.join(tmpDir, "index.html"), "utf8"), "<h1>Dither Tide</h1>");
    assert.equal(fs.readFileSync(path.join(tmpDir, "shaders/main.glsl"), "utf8"), "void main() {}");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("zip extractor blocks zip-slip path traversal attacks", () => {
  const evilZip = buildTestZip([
    { name: "../../outside.txt", content: "pwned" },
  ]);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "m3d-zip-evil-"));
  try {
    assert.throws(
      () => extractZipToDir(evilZip, tmpDir),
      /Unsafe archive path rejected/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("isSameOrigin accurately distinguishes same-origin vs cross-origin URLs", () => {
  assert.equal(isSameOrigin("https://motion3d.dev", "/api/download/work/dither-tide"), true);
  assert.equal(isSameOrigin("https://motion3d.dev", "https://motion3d.dev/_pkg/x.zip"), true);
  assert.equal(isSameOrigin("https://motion3d.dev", "https://cdn.example.com/x.zip"), false);
  assert.equal(isSameOrigin("https://motion3d.dev", "http://motion3d.dev/_pkg/x.zip"), false);
});

test("Motion3DClient sends Authorization same-origin and strips it across cross-origin redirects", async () => {
  const seen = { originAuth: null, externalAuth: null };

  const externalServer = http.createServer((req, res) => {
    seen.externalAuth = req.headers.authorization || null;
    res.writeHead(200, { "Content-Type": "application/octet-stream" });
    res.end(Buffer.from("zip-bytes"));
  });

  await new Promise((resolve) => externalServer.listen(0, "127.0.0.1", resolve));
  const externalPort = externalServer.address().port;

  const originServer = http.createServer((req, res) => {
    seen.originAuth = req.headers.authorization || null;
    if (req.url === "/redirect-external") {
      res.writeHead(302, { Location: `http://127.0.0.1:${externalPort}/presigned.zip` });
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/octet-stream" });
    res.end(Buffer.from("same-origin-bytes"));
  });

  await new Promise((resolve) => originServer.listen(0, "127.0.0.1", resolve));
  const originPort = originServer.address().port;

  try {
    const client = new Motion3DClient({
      baseUrl: `http://127.0.0.1:${originPort}`,
      apiKey: "m3d_test_secret_token",
    });

    const sameBuf = await client.downloadBuffer("/same-origin.zip");
    assert.equal(sameBuf.toString("utf8"), "same-origin-bytes");
    assert.equal(seen.originAuth, "Bearer m3d_test_secret_token");

    seen.originAuth = null;
    seen.externalAuth = null;
    const redirBuf = await client.downloadBuffer("/redirect-external");
    assert.equal(redirBuf.toString("utf8"), "zip-bytes");
    assert.equal(seen.originAuth, "Bearer m3d_test_secret_token");
    assert.equal(seen.externalAuth, null, "Bearer token must NEVER leak to cross-origin redirect target");
  } finally {
    originServer.close();
    externalServer.close();
  }
});

test("search ranking handles stop-words, synonyms, and strict exact matches", () => {
  assert.deepEqual(tokenizeQuery("build a 3D shader website for me"), ["3d", "shader"]);

  const items = [
    { slug: "rainwear-drop", title: "Rainwear Flagship Drop", tags: ["threejs", "lookbook"] },
    { slug: "dither-tide", title: "Dither Tide WebGL2 Shader", tags: ["webgl2", "glsl", "fluid"] },
    { slug: "vertical-velocity-sting", title: "Vertical Velocity Sting", tags: ["9:16", "short"] },
  ];

  const shaderHit = rankSearchCandidates(
    items,
    "webgl2 fluid shader",
    (x) => [x.slug, x.title],
    (x) => x.tags
  );
  assert.equal(shaderHit.items[0].slug, "dither-tide");

  const synonymHit = rankSearchCandidates(
    items,
    "streetwear",
    (x) => [x.slug, x.title],
    (x) => x.tags
  );
  assert.equal(synonymHit.items[0].slug, "rainwear-drop");

  const score = scoreSearch(["dither-tide"], ["glsl"], "dither-tide");
  assert.equal(score.strict, true);
  assert.ok(score.score >= 100);
});
