import { createApp } from 'vue';
import App from './App.vue';
import './style.css';
import { createMonitoringClient } from './monitoring/client';
import { router } from './router';

const app = createApp(App);

const monitor = createMonitoringClient({
  dsn: import.meta.env.VITE_MONITOR_SERVER || 'http://127.0.0.1:3001',
  appName: 'vite-vue3-monitor',
  release: import.meta.env.VITE_APP_RELEASE,
  projectId: import.meta.env.VITE_MONITOR_PROJECT_ID,
  environment: import.meta.env.VITE_MONITOR_ENVIRONMENT,
  ingestKey: import.meta.env.VITE_MONITOR_INGEST_KEY,
});

monitor.install(app);

app.provide('monitor', monitor);
app.use(router);
app.mount('#app');
