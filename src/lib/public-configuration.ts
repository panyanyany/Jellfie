/** 自托管创作 API 与页面同源。 */
export function publicApiRequest(url: string) {
  return { url, credentials: 'same-origin' as const }
}
