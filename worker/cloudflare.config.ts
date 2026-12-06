import { defineConfig } from "cf/config";

export default defineConfig({
  accountId: "a6699b5c7b3e500b51a7b382fd070303",
  worker: {
    name: "motion3d-remote-mcp",
    entrypoint: "./src/worker.js",
    compatibilityDate: "2026-11-27",
    domains: ["mcp.motion3d.dev"],
    observability: {
      enabled: true,
      headSamplingRate: 1,
      logs: {
        enabled: true,
        invocationLogs: true,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.25,
      },
    },
  },
});
