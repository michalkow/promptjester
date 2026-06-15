import { defineConfig } from "tsup";

export default defineConfig([
  {
    clean: true,
    dts: true,
    entry: {
      index: "src/index.ts"
    },
    format: ["esm"],
    sourcemap: true,
    target: "node18"
  },
  {
    banner: {
      js: "#!/usr/bin/env node"
    },
    clean: false,
    dts: false,
    entry: {
      cli: "src/cli.ts"
    },
    format: ["esm"],
    sourcemap: true,
    target: "node18"
  }
]);
