import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // No test reaches a real model. If our own address were ever lost, the SDK would go to the
    // provider; here it finds a port where nobody listens.
    env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:9" },
  },
});
