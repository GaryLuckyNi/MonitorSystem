import { createServerApp } from './app.js';
import { serverConfig } from './config.js';
import { MonitorDatabase } from './db.js';
import { createNotifier } from './notifier.js';

const database = new MonitorDatabase(serverConfig);
const notifier = createNotifier(serverConfig, database);
const app = createServerApp({
  config: serverConfig,
  database,
  notifier,
});

app.listen(serverConfig.port, serverConfig.host, () => {
  console.log(`monitor server running at http://${serverConfig.host}:${serverConfig.port}`);
});
