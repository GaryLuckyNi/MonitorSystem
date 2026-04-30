import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { uploadSourcemapPlugin } from './plugins/uploadSourcemapPlugin';

const release = process.env.APP_RELEASE || `release-${Date.now()}`;
const monitorServer = process.env.MONITOR_SERVER || 'http://127.0.0.1:3001';
const projectId = process.env.MONITOR_PROJECT_ID || 'vite-vue3-monitor';
const environment = process.env.MONITOR_ENVIRONMENT || 'production';
const ingestKey = process.env.VITE_MONITOR_INGEST_KEY || 'public_demo_key';
const uploadToken = process.env.MONITOR_UPLOAD_TOKEN || 'upload_demo_token';

export default defineConfig({
  plugins: [
    vue(),
    uploadSourcemapPlugin({
      release,
      serverOrigin: monitorServer,
      projectId,
      environment,
      uploadToken,
    }),
  ],
  define: {
    'import.meta.env.VITE_APP_RELEASE': JSON.stringify(release),
    'import.meta.env.VITE_MONITOR_SERVER': JSON.stringify(monitorServer),
    'import.meta.env.VITE_MONITOR_PROJECT_ID': JSON.stringify(projectId),
    'import.meta.env.VITE_MONITOR_ENVIRONMENT': JSON.stringify(environment),
    'import.meta.env.VITE_MONITOR_INGEST_KEY': JSON.stringify(ingestKey),
  },
  build: {
    sourcemap: true,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
});
