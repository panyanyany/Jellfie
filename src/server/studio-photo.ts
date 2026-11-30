import type { sniffImageType } from './image-type'

type ImageType = NonNullable<ReturnType<typeof sniffImageType>>
const maxPixels = 60_000_000

/** 比较图片容器内的固定 ASCII 字段。 */
function marker(bytes: Uint8Array, offset: number, name: string) {
  return name.split('').every((value, index) => bytes[offset + index] === value.charCodeAt(0))
}

/** JPEG 的高宽位于帧头，跳过 EXIF 等可变长度段；遇到截断直接拒绝。 */
function jpegSize(bytes: Uint8Array, view: DataView): [number, number] | null {
  const limit = bytes.length - 2
  if (limit < 2 || view.getUint16(limit) !== 0xffd9) return null
  let position = 2
  while (position < limit) {
    if (bytes[position] !== 0xff) return null
    while (bytes[position] === 0xff) position += 1
    const type = bytes[position++]
    if (type === 0xda || position + 2 > limit) return null
    const size = view.getUint16(position)
    if (size < 2 || position + size > limit) return null
    if (type >= 0xc0 && type <= 0xcf && type !== 0xc4 && type !== 0xc8 && type !== 0xcc) {
      if (size < 8) return null
      return [view.getUint16(position + 5), view.getUint16(position + 3)]
    }
    position += size
  }
  return null
}

/** 同时验证 WebP 容器长度和首个图像块的尺寸信息。 */
function webpSize(bytes: Uint8Array, view: DataView): [number, number] | null {
  if (bytes.length < 25 || view.getUint32(4, true) + 8 !== bytes.length) return null
  const size = view.getUint32(16, true)
  if (20 + size + size % 2 > bytes.length) return null
  if (marker(bytes, 12, 'VP8X') && size === 10) {
    const width = view.getUint16(24, true) + (bytes[26] << 16) + 1
    const height = view.getUint16(27, true) + (bytes[29] << 16) + 1
    return [width, height]
  }
  if (marker(bytes, 12, 'VP8L') && size >= 5 && bytes[20] === 0x2f) {
    const dimensions = view.getUint32(21, true)
    return [(dimensions & 0x3fff) + 1, ((dimensions >> 14) & 0x3fff) + 1]
  }
  if (marker(bytes, 12, 'VP8 ') && size >= 10 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff]
  }
  return null
}

/** 入站先拒绝缺头、截断和异常像素数；图像内容解码另由生成处理流程负责。 */
export function readStudioPhotoSize(bytes: Uint8Array, type: ImageType) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let size: [number, number] | null
  if (type === 'image/png') {
    const end = bytes.length - 12
    size = bytes.length >= 45 && marker(bytes, 12, 'IHDR') && view.getUint32(8) === 13
      && marker(bytes, end + 4, 'IEND') && view.getUint32(end) === 0
      ? [view.getUint32(16), view.getUint32(20)] : null
  } else if (type === 'image/jpeg') {
    size = jpegSize(bytes, view)
  } else {
    size = webpSize(bytes, view)
  }
  return size !== null && size.every(value => value > 0) && size[0] * size[1] <= maxPixels ? size : null
}
