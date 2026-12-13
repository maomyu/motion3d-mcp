// Release-time input for the offline Stdio tools. Fetch only public metadata and MIT blocks.
import { writeFile } from "node:fs/promises";
import { SITE, validSlug } from "../src/conversion-ux.js";
import { deriveWorkV2Fields } from "../src/taxonomy.js";

async function publicJson(route) {
  const response = await fetch(SITE + route, { redirect: "error", signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw Error("Cannot load public " + route);
  return response.json();
}

const [catalog, agents, registry] = await Promise.all([
  publicJson("/api/catalog"), publicJson("/agent-skills-public.json"), publicJson("/r/registry.json"),
]);
const blocks = [];
for (const { name } of registry.items) {
  if (!validSlug(name)) throw Error("Invalid registry entry");
  const item = await publicJson("/r/" + name + ".json");
  if (item.name !== name || item.meta?.tier !== "free" || item.meta?.license !== "MIT")
    throw Error("Only public MIT blocks may be bundled: " + name);
  // Only the component bodies are returned by this tool. Preserve byte sizes for the other files.
  item.files = item.files.map(({ path, target, type, content }) => ({
    path, target, type, bytes: Buffer.byteLength(content),
    ...(type === "registry:component" || /\.(tsx|jsx|ts)$/i.test(path) ? { content } : {}),
  }));
  blocks.push(item);
}
const data = {
  items: catalog.items.map(work => {
    const { pillar, renderer, capabilities } = deriveWorkV2Fields(work);
    return { slug: work.slug, title_en: work.title_en, tier: work.tier, tech_stack: work.tech_stack, pillar, renderer, capabilities };
  }),
  skills: catalog.skills.map(({ slug, tier, access_level, name_en, aspect_ratio }) => ({ slug, tier, access_level, name_en, aspect_ratio })),
  agent_skills: agents.items.map(({ slug, name_en }) => ({ slug, name_en })),
  registry: { name: registry.name, homepage: registry.homepage, description: registry.description, items: blocks },
};
await writeFile(new URL("../src/offline-catalog.json", import.meta.url), JSON.stringify(data, null, 2) + "\n");
