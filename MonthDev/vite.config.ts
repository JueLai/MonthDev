import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
// 注意：这里的改动会触发 dev server 自动重启（可用于让浏览器拿到最新模块）。
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // 默认指向本地 Node 后端（8100）；可用 VITE_PROXY_TARGET 覆盖
  const target = (
    process.env.VITE_PROXY_TARGET ||
    env.VITE_PROXY_TARGET ||
    'http://127.0.0.1:8100'
  ).trim()

  return {
    plugins: [vue()],
    server: {
      proxy: {
        '/api': {
          target,
          changeOrigin: true,
          ws: true,
        },
      },
    },
  }
})
