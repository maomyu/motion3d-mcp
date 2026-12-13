import { readFileSync } from "node:fs";
import { SITE } from "./conversion-ux.js";

let snapshot;
export function offlineClient(baseUrl = SITE) {
  const data = () => snapshot ??= JSON.parse(readFileSync(new URL("./offline-catalog.json", import.meta.url), "utf8"));
  return {
    baseUrl,
    getCatalog: async () => data(),
    getShadcnRegistry: async () => data().registry,
    getShadcnBlock: async (name) => {
      const item = data().registry.items.find(block => block.name === name);
      if (!item) throw Object.assign(Error("Unknown registry block"), { status: 404 });
      return item;
    },
  };
}
