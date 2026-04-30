import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const storageRoot = process.env.MONITOR_STORAGE_ROOT
  ? path.resolve(process.cwd(), process.env.MONITOR_STORAGE_ROOT)
  : path.join(__dirname, 'storage');
const sourcemapRoot = path.join(storageRoot, 'sourcemaps');
const sqlitePath = path.join(storageRoot, 'monitor.db');
const legacyJsonPath = path.join(storageRoot, 'db.json');

mkdirSync(storageRoot, { recursive: true });
mkdirSync(sourcemapRoot, { recursive: true });

export const serverConfig = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 3001),
  storageRoot,
  sourcemapRoot,
  sqlitePath,
  legacyJsonPath,
  notifier: {
    provider: process.env.NOTIFIER_PROVIDER || 'console',
    webhookUrl: process.env.ALERT_WEBHOOK_URL || '',
    wecomBotWebhook: process.env.WECOM_BOT_WEBHOOK || '',
  },
  defaultProject: {
    projectId: process.env.MONITOR_DEFAULT_PROJECT || 'vite-vue3-monitor',
    ingestKey: process.env.MONITOR_INGEST_KEY || 'public_demo_key',
    uploadToken: process.env.MONITOR_UPLOAD_TOKEN || 'upload_demo_token',
  },
};
