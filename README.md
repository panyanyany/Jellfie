# Jellfie

> **Interactive Jelly Avatar Playground & Offline Windows Wallpaper Exporter** — turn human or pet avatars into squishy, punchable, eye-tracking WebGL stickers that run right in the browser.

[简体中文](README.zh-CN.md) · [Live Playground (jellfie.com)](https://jellfie.com) · [GitHub Repository](https://github.com/panyanyany/Jellfie)

![Jellfie interactive jelly avatar playground demo](docs/demo.gif)

---

## Features

- **Real-time soft-body jelly physics** — Drag any cheek to stretch a 41×41 coupled wave mesh and release to watch it wobble back. Tune pinch range, hit ripple amplitude, and release bounce (`Soft` / `Bouncy` / `Extreme`).
- **Full-window eye tracking & 2.5D head tilt** — Eyes smoothly follow your pointer across the entire window with subtle 2.5D parallax on both human and pet avatars.
- **Boxing glove combos & procedural audio** — Toggle the boxing glove for comic hitstop frames, 4-beat combo progression, directional star/sweat particles, bilingual onomatopoeia popups, and zero-asset Web Audio sound effects.
- **Human & pet (cat) modes** — Includes prepared human portrait and orange tabby cat demos with zero model downloads on the homepage. Pet mode focuses on eye tracking, 2.5D head tilt, and jelly physics.
- **Offline Windows interactive wallpaper ZIP** — Export a self-contained ZIP package for **Lively Wallpaper** or **Wallpaper Engine** that preserves your current look, feel, expressions, and boxing glove settings. Runs completely offline with no ML models or network requests.
- **Zero-backend static playground** — The default playground runs locally in modern browsers via WebGL with no account or backend required.

## Quick Start (Playground)

Requires **Node.js 24** and **pnpm 10.33.0**.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Run type checks, unit tests, and production builds:

```sh
pnpm check && pnpm test && pnpm build
pnpm preview
```

## Self-Host Photo Creation

Jellfie also includes a self-hosted creation server (`pnpm studio`) that isolates a head from an uploaded human or cat photo and generates a matched **2×2 expression sheet** (calm, panicked, wincing, hit) ready to play or export into a Windows wallpaper ZIP.

1. Copy `.env.example` to `.env` and configure Cloudflare Turnstile keys, a vision moderation key, and at least one image relay. The server supports [DefAPI](https://defapi.org) out of the box (`STUDIO_IMAGE_RELAY_1_BASE_URL=https://api.defapi.org`, `STUDIO_IMAGE_RELAY_1_KEY=<key>`, leaving the model blank to use `openai/gpt-image-2`, preferred when configured), as well as other OpenAI-compatible `/v1` relays. DefAPI accepts a 10 MiB JSON request, so the original image limit is about 7.5 MiB after Base64 encoding.
2. Run **Redis 7+** on a private network (`REDIS_URL` defaults to `redis://127.0.0.1:6379`; use `noeviction` when setting a memory limit). Extracting a head verifies Turnstile, moderates the uploaded photo, and stores the resulting head in Redis for 30 minutes; generating the expression sheet reuses that stored head without another upload or verification.
3. Install the files listed in [studio-assets.txt](studio-assets.txt) before building (see [asset notices](public/jellfie/THIRD_PARTY.md) for sources). The server disables creation if any required file is missing.
4. Build and start the creation server:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm studio
```

Then visit `http://127.0.0.1:4173/create/`. For public hosting, set `STUDIO_ORIGIN` to your site origin, use real Cloudflare Turnstile keys, and rate-limit the creation API at your reverse proxy.

## License

Code is licensed under [MIT](LICENSE).
