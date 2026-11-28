declare const __JELLFIE_ASSET_VERSION__: string

/** 固定地址的自有资源随内容版本更新；模型继续使用独立的摘要目录。 */
export function jellfieAsset(file: string) {
  return `/jellfie/${file}?v=${__JELLFIE_ASSET_VERSION__}`
}
