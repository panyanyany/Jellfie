import { expect, it } from 'vitest'
import { studioPortraitRedisUrl } from '../../src/server/platform/studio-portrait-store'

it('单机创作默认连接回环 Redis，接受显式地址且拒绝错误地址', () => {
  expect(studioPortraitRedisUrl({})).toBe('redis://127.0.0.1:6379')
  expect(studioPortraitRedisUrl({ REDIS_URL: '  ' })).toBe('redis://127.0.0.1:6379')
  expect(studioPortraitRedisUrl({ REDIS_URL: ' rediss://user:pass@cache.example:6380/2 ' })).toBe('rediss://user:pass@cache.example:6380/2')
  expect(() => studioPortraitRedisUrl({ REDIS_URL: 'https://user:secret@cache.example' })).toThrow(/^Invalid REDIS_URL:/)
  expect(() => studioPortraitRedisUrl({ REDIS_URL: 'redis://:secret@cache.example/not-a-db' })).toThrow(/^Invalid REDIS_URL:/)
})
