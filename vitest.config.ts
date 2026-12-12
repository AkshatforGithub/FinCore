import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

config({ path: [".env.local", ".env"], quiet: true });
// Tests never depend on the Python service: point it at a closed port so fees are waived,
// and tests that need it mock fetch explicitly.
process.env.PY_SERVICE_URL = "http://127.0.0.1:9";
process.env.PROVIDER_WEBHOOK_SECRET ??= "test-webhook-secret";
// The assistant uses the deterministic mock model in tests, never a real provider.
process.env.AI_ENABLED = "false";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./", import.meta.url)) } },
  test: {
    environment: "node",
    fileParallelism: false, // suites share one database
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
