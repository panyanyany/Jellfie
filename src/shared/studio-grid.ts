export type StudioSubject = 'face' | 'cat'

/** 生图服务输出和浏览器准备阶段共用四等分尺寸限制。 */
export function isStudioGridSize(width: number, height: number) {
  return width === height && width % 2 === 0 && width >= 256 && width <= 4096
}
