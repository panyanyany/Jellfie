/** 配置错误只指明键和原因，不携带输入值或可能含凭据的URL解析cause。 */
export class NativeConfigurationError extends Error {
  constructor(readonly key: string, reason: string) { super(`Invalid ${key}: ${reason}`); this.name = 'NativeConfigurationError' }
}

export type NativeConfigurationInput = Readonly<Record<string, string | undefined>>

/** 空白等同未配置；私钥正文内部换行原样保留。 */
export function optional(input: NativeConfigurationInput, key: string): string | undefined {
  return input[key]?.trim() || undefined
}

export function required(input: NativeConfigurationInput, key: string): string {
  const value = optional(input, key)
  if (!value) throw new NativeConfigurationError(key, 'required')
  return value
}

/** URL校验只做本地语法判断；声明正确不等于服务连通。 */
export function connectionUrl(input: NativeConfigurationInput, key: string, protocols: readonly string[]): string {
  const value = required(input, key)
  let url: URL
  try { url = new URL(value) } catch { throw new NativeConfigurationError(key, 'invalid URL') }
  if (!protocols.includes(url.protocol) || !url.hostname || url.hash) throw new NativeConfigurationError(key, 'unsupported URL')
  return value
}

export function choice<T extends string>(input: NativeConfigurationInput, key: string, choices: readonly T[]): T {
  const value = required(input, key)
  const selected = choices.find(item => item === value)
  if (!selected) throw new NativeConfigurationError(key, 'unsupported value')
  return selected
}

/** 启动参数不是新增环境变量；监听和策略数值必须在建连接前拒绝异常。 */
export function integer(key: string, value: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > maximum) throw new NativeConfigurationError(key, 'positive bounded integer required')
  return value
}

/** 原生宿主与 NGINX 生成器使用同一套回环地址和端口约束。 */
export function nativeListener(host: unknown, port: unknown): { host: '127.0.0.1' | '::1'; port: number } {
  if (host !== '127.0.0.1' && host !== '::1') throw new NativeConfigurationError('listen.host', 'loopback required')
  if (typeof port !== 'number') throw new NativeConfigurationError('listen.port', 'positive bounded integer required')
  return { host, port: integer('listen.port', port, 65_535) }
}
