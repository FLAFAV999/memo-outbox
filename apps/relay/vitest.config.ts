import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Test against guard-sdk source so tests don't depend on a prior build.
    alias: { "@memo-outbox/guard-sdk": fileURLToPath(new URL("../../packages/guard-sdk/src/index.ts", import.meta.url)) },
  },
  test: { include: ["test/**/*.test.ts"], environment: "node" },
});
