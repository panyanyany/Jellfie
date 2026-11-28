export type PortraitLandmark = { x: number; y: number }
const side = 640

/** 试玩只裁出平静帧确定命中轮廓，四格纹理继续共用原图，不加载模型。 */
export function studioCalmFrame(atlas: HTMLImageElement) {
  if (atlas.naturalWidth !== side * 2 || atlas.naturalHeight !== side * 2) {
    throw new Error('Invalid prepared studio expression atlas')
  }
  const calm = createCanvas(side)
  contextFor(calm).drawImage(atlas, 0, 0, side, side, 0, 0, side, side)
  return calm
}

function createCanvas(size: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  return canvas
}

function contextFor(canvas: HTMLCanvasElement, read = false) {
  const context = canvas.getContext('2d', { willReadFrequently: read })
  if (!context) throw new Error('Studio portrait canvas is unavailable')
  return context
}
