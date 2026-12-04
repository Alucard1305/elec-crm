import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@shared": path.resolve(__dirname, "src/shared"),
      "@db": path.resolve(__dirname, "src/db"),
    },
  },
  test: { include: ["tests/unit/**/*.test.ts"], environment: "node" },
});
