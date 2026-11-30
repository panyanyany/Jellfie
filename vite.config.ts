import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { jellfieAssetsPlugin } from './src/build/jellfie-assets'
import { jellfieWallpaperPlugin } from './src/build/jellfie-wallpaper'

export default defineConfig({
  envDir: false,
  resolve: { tsconfigPaths: true },
  plugins: [react(), jellfieAssetsPlugin(), jellfieWallpaperPlugin()],
  build: { rolldownOptions: { input: ['index.html', 'zh/index.html', 'create/index.html', 'zh/create/index.html'] } },
})
