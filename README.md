# Jellfie

An offline-capable jelly playground with human and cat examples. Drag a portrait, let it wobble, and export an interactive wallpaper for Lively or Wallpaper Engine.

Requires Node.js 24 and pnpm 10.33.0.

## Self-host photo creation

Copy `.env.example` to `.env`. Add your Turnstile credentials, moderation key, and at least one image relay. For DefAPI, set `STUDIO_IMAGE_RELAY_1_BASE_URL=https://api.defapi.org`, enter your key in `STUDIO_IMAGE_RELAY_1_KEY`, and leave the model blank to use `openai/gpt-image-2`. DefAPI is preferred when configured. Other compatible relays use a base URL ending in `/v1`. DefAPI accepts a 10 MiB JSON request, so the original image limit is about 7.5 MiB after accounting for Base64 and request fields.
Install the files listed in [studio-assets.txt](studio-assets.txt) before building. See [asset notices](public/jellfie/THIRD_PARTY.md) for their sources. The server disables creation if any required file is missing.
Run `pnpm install --frozen-lockfile`, `pnpm build`, and `pnpm studio`, then visit `http://127.0.0.1:4173/create/`.
For public hosting, set `STUDIO_ORIGIN` to your site origin, use real Turnstile keys, and rate-limit the creation API at your reverse proxy.
For playground-only development, run `pnpm dev`. Creation uses the same-origin Node server above.

Code is licensed under [MIT](LICENSE).
