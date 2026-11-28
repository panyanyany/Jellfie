import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

/** 将间接脚本、样式、示例及字体一起计入版本；锁文件覆盖离线脚本构建工具的更新。 */
export function jellfieAssetVersion(root: string) {
  const directory = resolve(root, 'public/jellfie')
  const files = ['pnpm-lock.yaml', ...readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter(file => /\.(?:mjs|css|png|ttf)$/.test(file)).map(file => `public/jellfie/${file}`)].sort()
  const hash = createHash('sha256')
  for (const file of files) hash.update(file).update('\0').update(readFileSync(resolve(root, file))).update('\0')
  return hash.digest('hex').slice(0, 16)
}

/** SSR 和浏览器使用同一个构建摘要；开发服务按原地址校验，不依赖每次启动的时间戳。 */
export function jellfieAssetsPlugin(): Plugin {
  return {
    name: 'jellfie:asset-version',
    config(config, { command }) {
      const version = command === 'build' ? jellfieAssetVersion(resolve(config.root ?? '.')) : 'dev'
      return { define: { __JELLFIE_ASSET_VERSION__: JSON.stringify(version) } }
    },
  }
}
