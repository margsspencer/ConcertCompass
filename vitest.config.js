import { defineConfig } from "vitest/config";

// Backend tests: same setup as the course tutorial repo (Vitest + V8 coverage).
export default defineConfig({
  test: {
    include: ["test/**/*.test.js"],
    coverage: {
      provider: "v8",
      include: ["src/**"],
      reporter: [["text", { skipFull: false }], "html"],
      reportsDirectory: "coverage/backend",
      thresholds: { lines: 80, statements: 80, functions: 80, branches: 80 },
    },
  },
});
