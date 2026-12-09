import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  return {
    // K8s 部署在 /data-model 子路径下，构建产物资源引用需带此前缀
    base: '/data-model/',
    plugins: [react()],
    server: {
      port: 5173,
      host: '0.0.0.0',
      proxy: {
        '/data-model/api': {
          target: env.VITE_API_TARGET || 'http://127.0.0.1:8080',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/data-model/, ''),
        },
        // 本地 `npm run dev -- --base /` 时 BASE_URL 为 /，接口直连 /api
        '/api': {
          target: env.VITE_API_TARGET || 'http://127.0.0.1:8080',
          changeOrigin: true,
        },
      },
    },
    build: {
      chunkSizeWarningLimit: 1600,
      rollupOptions: {
        output: {
          manualChunks: {
            antd: ['antd', '@ant-design/icons'],
            flow: ['@xyflow/react'],
            charts: ['echarts'],
          },
        },
      },
    },
  };
});
