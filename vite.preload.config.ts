import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

export default defineConfig(({ mode }) => {
  const bundleName = mode === "settings" || mode === "integrations" ? mode : "pet";
  const entry = bundleName === "pet" ? "index" : bundleName;

  return {
    build: {
      emptyOutDir: mode === "pet",
      lib: {
        entry: fileURLToPath(new URL(`./src/preload/${entry}.ts`, import.meta.url)),
        formats: ["cjs"],
        fileName: () => `${bundleName}.cjs`,
      },
      minify: false,
      outDir: "dist/preload",
      rollupOptions: {
        external: ["electron"],
      },
      sourcemap: true,
      target: "node24",
    },
  };
});
