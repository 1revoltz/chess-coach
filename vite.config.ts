import { defineConfig } from "vitest/config";

export default defineConfig({
  root: "src/web",
  build: { outDir: "../../dist/web", emptyOutDir: true },
  test: { root: ".", include: ["tests/**/*.test.ts"], testTimeout: 20_000 },
});
