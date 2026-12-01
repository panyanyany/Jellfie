import { expect, it } from 'vitest'
import { studioPortraitGridRequest } from '../../src/shared/studio-portrait-id'

it('确认头部图只在四格 POST 的 JSON 请求体带 ID', () => {
  const id = '12345678-1234-4123-8123-123456789abc'
  const request = studioPortraitGridRequest(id)
  expect(request.path).toBe('/api/portrait-preview?kind=grid')
  expect(request.headers).toEqual({ 'Content-Type': 'application/json' })
  expect(JSON.parse(request.body)).toEqual({ portraitId: id })
})
