import { resolve } from 'node:path'
import { build, type Plugin } from 'vite'

const runtimePath = '/jellfie/wallpaper-runtime.js'

/** 与站点配置隔离构建，共用真实渲染代码，产物可由 file:// 经典脚本加载。 */
export async function buildWallpaperRuntime(root: string) {
  const result = await build({
    root, configFile: false, envDir: false, publicDir: false, logLevel: 'silent',
    build: {
      write: false, minify: true, target: 'es2022',
      lib: { entry: resolve(root, 'public/jellfie/wallpaper.mjs'), name: 'JellfieWallpaper', formats: ['iife'] },
    },
  })
  const outputs = Array.isArray(result) ? result : [result]
  const output = outputs[0]
  if (outputs.length !== 1 || !('output' in output)) throw new Error('Wallpaper build must produce one output')
  const chunk = output.output[0]
  if (output.output.length !== 1 || chunk?.type !== 'chunk') throw new Error('Wallpaper build must produce one script')
  return chunk
}

/** 站点只发布 JS 资源；离线 HTML 由下载包生成，不增加公开页面路由。 */
export function jellfieWallpaperPlugin(): Plugin {
  let root: string
  return {
    name: 'jellfie:wallpaper-runtime',
    configResolved(config) { root = config.root },
    async generateBundle() {
      if (this.environment.name !== 'client') return
      const chunk = await buildWallpaperRuntime(root)
      this.emitFile({ type: 'asset', fileName: runtimePath.slice(1), source: chunk.code })
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (request.url?.split('?')[0] !== runtimePath || !['GET', 'HEAD'].includes(request.method ?? '')) return next()
        try {
          // 开发时每次构建当前源码，不让下载包悄悄保留修改前的互动代码。
          const chunk = await buildWallpaperRuntime(root)
          response.setHeader('Content-Type', 'application/javascript; charset=utf-8')
          response.setHeader('Cache-Control', 'no-store')
          response.end(request.method === 'HEAD' ? undefined : chunk.code)
        } catch (error) { next(error) }
      })
    },
  }
}
