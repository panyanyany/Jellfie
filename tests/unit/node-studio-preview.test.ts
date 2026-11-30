import { expect, it } from 'vitest'
import { createNodeStudioPreview } from '../../src/server/platform/node-studio-preview'

it('Node 创作状态用逐行配置，审核和人机配置齐备才启用', async () => {
  const origin = 'http://127.0.0.1:4173'
  const configured = {
    STUDIO_IMAGE_RELAY_1_BASE_URL: 'https://relay.example/v1/',
    STUDIO_IMAGE_RELAY_1_KEY: 'test-relay-key',
    TURNSTILE_SECRET_KEY: 'test-turnstile-secret',
    TURNSTILE_SITE_KEY: 'test-turnstile-site',
    IMAGE_MODERATION_API_KEY: 'test-moderation-key',
  }
  const enabled = await createNodeStudioPreview(configured, origin).request('/api/portrait-preview')
  expect(enabled.headers.get('Cache-Control')).toBe('no-store')
  await expect(enabled.json()).resolves.toEqual({
    available: true, sample: false, turnstileSiteKey: 'test-turnstile-site',
  })
  const disabled = await createNodeStudioPreview({ ...configured, IMAGE_MODERATION_API_KEY: '' }, origin)
    .request('/api/portrait-preview')
  await expect(disabled.json()).resolves.toMatchObject({ available: false })
  const missingModels = await createNodeStudioPreview(configured, origin, { assetsReady: false }).request('/api/portrait-preview')
  await expect(missingModels.json()).resolves.toMatchObject({ available: false })
})
