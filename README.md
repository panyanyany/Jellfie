# Jellfie

An offline-capable jelly playground with human and cat examples. Drag a portrait, let it wobble, and export an interactive wallpaper for Lively or Wallpaper Engine.

## Run locally

Requires Node.js 24 and pnpm 10.33.0.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the address printed by Vite. The Chinese interface is available at `/zh/`.

`pnpm check` checks types, `pnpm test` runs the wallpaper tests, and `pnpm build` produces the static site in `dist/`. Serve it at the root of an HTTP site. No account, server API, or model download is needed for these examples.

This repository contains the static playground. Upload-based creation and hosted services are outside this edition.

Code is MIT-licensed. See [LICENSE](LICENSE) and [asset notices](public/jellfie/THIRD_PARTY.md).
