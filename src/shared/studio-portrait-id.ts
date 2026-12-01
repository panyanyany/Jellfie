export const studioPortraitIdHeader = 'X-Portrait-ID'

/** 只接受服务端签发格式的小写 UUIDv4。 */
export function isStudioPortraitId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
}

/** 确认头部图时只在 POST 正文传递 ID。 */
export function studioPortraitGridRequest(portraitId: string) {
  return {
    path: '/api/portrait-preview?kind=grid',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ portraitId }),
  }
}
