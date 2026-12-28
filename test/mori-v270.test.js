import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { rankSearchCandidates } from "../src/search.js";
import { VideoLocalEngine } from "../src/video-engine.mjs";

const offlineCatalog = JSON.parse(
  fs.readFileSync(new URL("../src/offline-catalog.json", import.meta.url), "utf8"),
);

test("v2.7.0 offline-catalog pins mori-desk-foldable-promo #1 with 120 works + 310 skills = 430 total and 0 deletions", () => {
  assert.equal(offlineCatalog.items.length, 120);
  assert.equal(offlineCatalog.skills.length, 310);
  assert.equal(offlineCatalog.items.length + offlineCatalog.skills.length, 430);

  const first = offlineCatalog.skills[0];
  assert.equal(first.slug, "mori-desk-foldable-promo");
  assert.equal(first.tier, "free");
  assert.equal(first.access_level, "free");
  assert.equal(first.free, true);
  assert.equal(first.featured, true);
  assert.equal(first.has_audio, true);
  assert.equal(first.skins_count, 8);
  assert.equal(first.default_duration_s, 30);
  assert.equal(first.fps, 60);

  // Zero deletions of demoted P0 free skills — all 6 remain accessible in offline catalog past top shelf
  for (const legacyFree of [
    "liquid-mercury-logo-reveal",
    "orbital-particle-ring-sting",
    "vertical-velocity-sting",
    "launch-prompt-command-pack",
    "code-diff-devtool-launch",
    "editorial-chalk-card-explainer",
  ]) {
    const pos = offlineCatalog.skills.findIndex((s) => s.slug === legacyFree);
    assert.ok(pos >= 80, `Expected ${legacyFree} to remain preserved past #80, got index ${pos}`);
  }

  // Zero forbidden legacy slug
  const bannedSlug = ["pinned", "logo", "velocity", "hook"].join("-");
  assert.equal(
    offlineCatalog.skills.some((s) => s.slug === bannedSlug),
    false,
  );
});

test("v2.7.0 search_motion3d_skills ranks mori-desk-foldable-promo #1 for default, app promo, foldable, desk, and launch queries", () => {
  const getPrimary = (sk) => [sk.slug, sk.name_en, sk.name_zh, sk.tagline_en, sk.tagline_zh];
  const getSecondary = (sk) => [sk.category, sk.aspect_ratio, ...(sk.tags || [])];

  for (const q of ["", "app promo", "foldable", "desk", "launch"]) {
    const { items } = rankSearchCandidates(offlineCatalog.skills, q, getPrimary, getSecondary);
    assert.ok(items.length > 0, `Expected matches for query "${q}"`);
    assert.equal(
      items[0].slug,
      "mori-desk-foldable-promo",
      `Expected mori-desk-foldable-promo #1 for query "${q}", got "${items[0].slug}"`,
    );
  }
});

test("v2.7.0 video_list_styles exposes commercial_launch_flagship mori-desk-foldable-promo alongside 4 local styles", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith("/v1/video/styles")) {
      return new Response(
        JSON.stringify({
          bundle_version: "2.1",
          styles: [
            { id: "billboard", title: "Billboard" },
            { id: "layercut", title: "Layercut" },
            { id: "vox-collage", title: "Vox Collage" },
            { id: "variety-collage", title: "Variety Collage" },
          ],
          entitlements: { free_trials_remaining: 3 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    throw new Error(`Unexpected fetch URL in unit test: ${u}`);
  };
  try {
    const eng = new VideoLocalEngine({ brainUrl: "https://video-brain.motion3d.dev", apiKey: "" });
    const res = await eng.listStyles();
    assert.equal(res.styles.length, 4);
    assert.equal(res.commercial_launch_flagship.slug, "mori-desk-foldable-promo");
    assert.equal(res.commercial_launch_flagship.tier, "free");
    assert.equal(res.commercial_launch_flagship.fps, 60);
    assert.equal(res.commercial_launch_flagship.duration_s, 30);
    assert.equal(res.commercial_launch_flagship.has_audio, true);
    assert.equal(res.commercial_launch_flagship.skins.length, 8);
    assert.ok(res.commercial_launch_flagship.license.includes("CC0-1.0"));
    const bannedSlug = ["pinned", "logo", "velocity", "hook"].join("-");
    assert.ok(!JSON.stringify(res).includes(bannedSlug));
  } finally {
    globalThis.fetch = origFetch;
  }
});
