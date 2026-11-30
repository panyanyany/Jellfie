import { existsSync, statSync } from 'node:fs'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { createNodeStudioPreview } from './server/platform/node-studio-preview'
import { studioTurnstileUsesTestKeys } from './server/turnstile'
import { ApiError } from './server/util'

const site = new URL(process.env.STUDIO_ORIGIN || 'http://127.0.0.1:4173')
const origin = site.origin
if (!['localhost', '127.0.0.1', '[::1]'].includes(site.hostname) && studioTurnstileUsesTestKeys(process.env)) {
  throw new Error('Use real TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY for a public STUDIO_ORIGIN')
}
if (!existsSync('dist/index.html')) throw new Error('Run pnpm build first')
const requiredModels = ["assets/jellfie/vendor/pet-e26465d9aa3ab8eb/ort-wasm-simd-threaded.mjs", "assets/jellfie/vendor/pet-e26465d9aa3ab8eb/ort-wasm-simd-threaded.wasm", "assets/jellfie/vendor/pet-e26465d9aa3ab8eb/ort.wasm.min.mjs", "assets/jellfie/vendor/pet-e26465d9aa3ab8eb/rtmpose-ap10k-int8.onnx", "assets/jellfie/vendor/pet-e26465d9aa3ab8eb/u2netp.onnx", "assets/jellfie/vendor/vision-a5933cb1d6f74f49/face_landmarker.task", "assets/jellfie/vendor/vision-a5933cb1d6f74f49/selfie-multiclass.tflite", "assets/jellfie/vendor/vision-a5933cb1d6f74f49/vision_bundle.mjs", "assets/jellfie/vendor/vision-a5933cb1d6f74f49/wasm/vision_wasm_internal.js", "assets/jellfie/vendor/vision-a5933cb1d6f74f49/wasm/vision_wasm_internal.wasm", "assets/jellfie/vendor/vision-a5933cb1d6f74f49/wasm/vision_wasm_module_internal.js", "assets/jellfie/vendor/vision-a5933cb1d6f74f49/wasm/vision_wasm_module_internal.wasm"]
const assetsReady = requiredModels.every(path => {
  const file = statSync('dist/' + path, { throwIfNoEntry: false })
  return file?.isFile() && file.size > 0
})
if (!assetsReady) console.warn('Studio disabled: install the browser model assets listed in studio-assets.txt and rebuild')
const app = new Hono()
app.onError((error, c) => {
  if (error instanceof ApiError) return c.json({ error: error.code }, error.status as ContentfulStatusCode)
  console.error('studio request failed', error.name)
  return c.json({ error: 'internal_error' }, 500)
})
app.use('/api/portrait-preview', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  if (c.req.method === 'POST' && c.req.header('origin') !== origin) {
    throw new ApiError(403, 'bad_origin')
  }
  await next()
})
app.route('/', createNodeStudioPreview(process.env, origin, { assetsReady }))
app.get('/create', c => c.redirect('/create/' + new URL(c.req.url).search, 308))
app.get('/zh/create', c => c.redirect('/zh/create/' + new URL(c.req.url).search, 308))
app.get('/zh', c => c.redirect('/zh/', 308))
app.get('/', serveStatic({ path: './dist/index.html' }))
app.get('/zh/', serveStatic({ path: './dist/zh/index.html' }))
app.get('/create/', serveStatic({ path: './dist/create/index.html' }))
app.get('/zh/create/', serveStatic({ path: './dist/zh/create/index.html' }))
app.use('*', serveStatic({ root: './dist' }))

serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 4173 })
