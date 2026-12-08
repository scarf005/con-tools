import { defineConfig } from "vite-plus"
import preact from "@preact/preset-vite"

// https://vite.dev/config/
export default defineConfig({
  base: "./",
  plugins: [preact()],
  fmt: { semi: false, printWidth: 80 },
  lint: {
    ignorePatterns: ["dist/**"],
    options: { typeAware: true, typeCheck: true },
  },
  staged: { "*": "vp check --no-error-on-unmatched-pattern" },
})
