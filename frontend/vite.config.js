import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  define: {
    // vue-i18n: compile messages to AST (JIT) instead of `new Function(...)`.
    // Without this the app needs CSP 'unsafe-eval' and renders a blank page
    // under nginx's script-src 'self' 'unsafe-inline'.
    __INTLIFY_JIT_COMPILATION__: true,
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
  test: {
    globals: true,
    environment: 'happy-dom',
    include: ['src/**/*.{test,spec}.js'],
  },
})

