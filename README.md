# Preset

https://github.com/bluwy/create-vite-extra Vite + Preact + TypeScript preset on Vite+ (Node) but with custom changes

## What's the difference?

- vite `base`: `./`
- `vite.config.ts` `fmt`: no semicolons
- uses [@preact/signals](https://preactjs.com/guide/v10/signals/)

## Running

Requires Node.js and pnpm.

```sh
pnpm install
pnpm dev
pnpm build
pnpm check
pnpm test
```

## Pre-commit hooks

`pnpm install` runs `vp config`, which installs the git hooks. The `staged` option in `vite.config.ts` runs `vp check` on staged files.
