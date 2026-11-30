import { isStudioGridSize, type StudioSubject } from '#/shared/studio-grid'
import { jellfieAsset } from './jellfie-asset'

export type PortraitLandmark = { x: number; y: number }
type PortraitFrame = { image: HTMLCanvasElement; landmarks: PortraitLandmark[] }
type ImageTools = {
  readPhoto: (file: File) => Promise<HTMLCanvasElement>
  detectFace: (source: HTMLCanvasElement) => Promise<PortraitLandmark[] | null>
  cutout: (source: HTMLCanvasElement, head: boolean) => Promise<HTMLCanvasElement>
  detectPet: (source: HTMLCanvasElement) => Promise<PortraitLandmark[] | null>
  cutoutPet: (source: HTMLCanvasElement, head: boolean) => Promise<{
    canvas: HTMLCanvasElement; landmarks: PortraitLandmark[] | null; headFallback: boolean
  }>
  sticker: (source: HTMLCanvasElement, border: number, landmarks: PortraitLandmark[]) => {
    image: HTMLCanvasElement
    landmarks: PortraitLandmark[] | null
  }
}

const side = 640
const slots = ['calm', 'stretch', 'impact', 'rebound'] as const
const faceAnchors = [33, 263, 6, 168] as const
const petAnchors = [0, 1, 2, 3] as const

async function studioImageTools(): Promise<ImageTools> {
  const imagesUrl = jellfieAsset('images.mjs')
  return import(/* @vite-ignore */ imagesUrl)
}

function hasLandmarks(points: PortraitLandmark[] | null, required: readonly number[]): points is PortraitLandmark[] {
  return Boolean(points && points.every(point => point && Number.isFinite(point.x) && Number.isFinite(point.y))
    && required.every(id => points[id]))
}

/** 只确认眼鼻定位可用。单只猫和双耳可见由用户按页面指引核对。 */
export async function canLocateStudioCat(photo: File) {
  const images = await studioImageTools()
  let source: HTMLCanvasElement
  try {
    source = await images.readPhoto(photo)
  } catch (failure) {
    // 输入坏图与模型不可用分别给出换图和重试提示。
    if (failure instanceof Error && (failure.message === 'decode' || failure.message === 'dimensions')) return false
    throw failure
  }
  return hasLandmarks(await images.detectPet(source), petAnchors)
}

/** 复用宠物头部抠图，并拒绝整宠回退。人像保留原有坐标和抠图。 */
async function prepareFrame(images: ImageTools, tile: HTMLCanvasElement, subject: StudioSubject, signal?: AbortSignal) {
  if (subject === 'cat') {
    const { canvas, landmarks, headFallback } = await images.cutoutPet(tile, true)
    signal?.throwIfAborted()
    if (headFallback || !hasLandmarks(landmarks, petAnchors)) return null
    return images.sticker(canvas, 0, landmarks)
  }
  const landmarks = await images.detectFace(tile)
  signal?.throwIfAborted()
  if (!hasLandmarks(landmarks, [10, 152, 234, 454, ...faceAnchors])) return null
  const cutout = await images.cutout(tile, true)
  signal?.throwIfAborted()
  return images.sticker(cutout, 0, landmarks)
}

/** 把供应商四宫格转成可保存的透明贴图与平静帧五官坐标。 */
export async function prepareStudioPortrait(grid: Blob, subject: StudioSubject = 'face', signal?: AbortSignal): Promise<{ atlas: Blob; landmarks: PortraitLandmark[] }> {
  signal?.throwIfAborted()
  const bitmap = await createImageBitmap(grid)
  try {
    signal?.throwIfAborted()
    if (!isStudioGridSize(bitmap.width, bitmap.height)) {
      throw new Error('Invalid studio expression grid dimensions')
    }
    const images = await studioImageTools()
    const size = bitmap.width / 2
    const atlas = createCanvas(side * 2)
    const atlasContext = contextFor(atlas)
    let calm: PortraitFrame | null = null
    for (const [index, slot] of slots.entries()) {
      // ONNX 无法撤回已开始的推理，切换主体后跳过后续格与编码。
      signal?.throwIfAborted()
      const column = index % 2, row = Math.floor(index / 2)
      const tile = createCanvas(size)
      contextFor(tile).drawImage(bitmap, column * size, row * size, size, size, 0, 0, size, size)
      const frame = await prepareFrame(images, tile, subject, signal)
      if (!frame?.landmarks || frame.image.width !== side || frame.image.height !== side) {
        throw new Error(`Unable to prepare the ${slot} expression`)
      }
      const prepared = { image: frame.image, landmarks: frame.landmarks }
      if (!calm) calm = prepared
      const texture = index === 0 ? prepared.image : shareSilhouette(calm, prepared, subject)
      atlasContext.drawImage(texture, column * side, row * side)
    }
    signal?.throwIfAborted()
    if (!calm) throw new Error('The studio portrait has no calm frame')
    const encoded = await new Promise<Blob>((resolve, reject) => atlas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('Studio portrait encoding failed')), 'image/png',
    ))
    signal?.throwIfAborted()
    return { atlas: encoded, landmarks: calm.landmarks }
  } finally {
    bitmap.close()
  }
}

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

function centerOf(points: PortraitLandmark[]) {
  return points.reduce(({ x, y }, point) => ({ x: x + point.x / points.length, y: y + point.y / points.length }), { x: 0, y: 0 })
}

/** 用稳定的主体坐标拟合相似变换。不用嘴角做基准，以免抹掉真实表情。 */
function alignExpression(calm: PortraitFrame, frame: PortraitFrame, context: CanvasRenderingContext2D, anchorIds: readonly number[]) {
  const reference = anchorIds.map(id => calm.landmarks[id])
  const anchors = anchorIds.map(id => frame.landmarks[id])
  const target = centerOf(reference), source = centerOf(anchors)
  let dot = 0, cross = 0, norm = 0
  for (const [index, point] of anchors.entries()) {
    const x = point.x - source.x, y = point.y - source.y
    const dx = reference[index].x - target.x, dy = reference[index].y - target.y
    dot += x * dx + y * dy
    cross += x * dy - y * dx
    norm += x * x + y * y
  }
  const a = dot / norm, b = cross / norm
  const scale = Math.hypot(a, b)
  const tx = target.x - a * source.x + b * source.y, ty = target.y - b * source.x - a * source.y
  const error = Math.sqrt(anchors.reduce((sum, { x, y }, index) => {
    const dx = a * x - b * y + tx - reference[index].x
    const dy = b * x + a * y + ty - reference[index].y
    return sum + dx * dx + dy * dy
  }, 0) / anchors.length)
  // 明显错位的格子也不能当成成功。阈值以统一贴图坐标计，不依赖供应商输出分辨率。
  if (!Number.isFinite(error) || error > 0.035 || !(scale >= 0.67 && scale <= 1.5) || Math.abs(Math.atan2(b, a)) > 0.35) {
    throw new Error('Unable to align a studio expression to the calm portrait')
  }
  context.setTransform(a, b, -b, a, tx * side, ty * side)
  context.drawImage(frame.image, 0, 0)
}

/** 人像羽化沿脸宽与高度计算，猫咪只融合眼鼻和口鼻周围以保留耳须纹理。 */
function expressionRegion(landmarks: PortraitLandmark[], subject: StudioSubject) {
  const [leftIndex, rightIndex] = subject === 'cat' ? petAnchors : faceAnchors
  const leftEye = landmarks[leftIndex], rightEye = landmarks[rightIndex]
  const eyeWidth = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y)
  if (eyeWidth <= 0.04) throw new Error('Invalid calm portrait proportions')
  const ux = (rightEye.x - leftEye.x) / eyeWidth, uy = (rightEye.y - leftEye.y) / eyeWidth
  if (subject === 'cat') {
    const nose = landmarks[2]
    return { ux, uy, cx: nose.x + 0.23 * eyeWidth * uy, cy: nose.y - 0.23 * eyeWidth * ux,
      radiusX: eyeWidth * 1.15, radiusY: eyeWidth * 0.95 }
  }
  const forehead = landmarks[10], chin = landmarks[152], left = landmarks[234], right = landmarks[454]
  const height = (chin.y - forehead.y) * ux - (chin.x - forehead.x) * uy
  const width = (right.x - left.x) * ux + (right.y - left.y) * uy
  if (!(width > 0.12 && height > 0.14)) throw new Error('Invalid calm portrait proportions')
  const cheeks = ((left.x + right.x) / 2 - forehead.x) * ux + ((left.y + right.y) / 2 - forehead.y) * uy
  const cx = forehead.x + cheeks * ux - 0.48 * height * uy
  const cy = forehead.y + cheeks * uy + 0.48 * height * ux
  return { ux, uy, cx, cy, radiusX: width * 0.59, radiusY: height * 0.55 }
}

/** 四格始终复用平静帧的透明轮廓，避免切换时毛发、耳尖与胡须跳动。 */
function shareSilhouette(calm: PortraitFrame, frame: PortraitFrame, subject: StudioSubject) {
  const output = createCanvas(side), context = contextFor(output, true)
  alignExpression(calm, frame, context, subject === 'cat' ? petAnchors : faceAnchors)
  const overlay = context.getImageData(0, 0, side, side).data
  const base = contextFor(calm.image, true).getImageData(0, 0, side, side)
  const { ux, uy, cx, cy, radiusX, radiusY } = expressionRegion(calm.landmarks, subject)
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const offset = (y * side + x) * 4
    const alpha = base.data[offset + 3] * overlay[offset + 3] / (255 * 255)
    if (!alpha) continue
    const dx = x / side - cx, dy = y / side - cy
    const localX = (dx * ux + dy * uy) / radiusX, localY = (dy * ux - dx * uy) / radiusY
    const edge = Math.min(1, Math.max(0, (1 - Math.hypot(localX, localY)) / 0.28))
    const blend = edge * edge * (3 - 2 * edge) * alpha
    for (let channel = 0; channel < 3; channel++) {
      base.data[offset + channel] += (overlay[offset + channel] - base.data[offset + channel]) * blend
    }
  }
  context.putImageData(base, 0, 0)
  return output
}
