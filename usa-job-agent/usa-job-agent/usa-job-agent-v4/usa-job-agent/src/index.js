'use strict';
const cron = require('node-cron');
const config = require('./config');
const db = require('./db');
const { createApp } = require('./app');
const { bootstrap } = require('./bootstrap');
const tasks = require('./services/tasks');

async function main() {
  await bootstrap();
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`[web] USA Job Discovery Agent listening on :${config.port} (${config.env})`);
  });

  if (config.runWorker) tasks.startWorker();

  if (config.runScheduler) {
    cron.schedule(config.dailyCron, () => {
      tasks.enqueue('daily', {}, { dedupe: true }).catch((e) => console.error('[scheduler]', e.message));
    }, { timezone: config.timezone });
    cron.schedule('17 */6 * * *', () => {
      tasks.enqueue('verify_links', {}, { dedupe: true }).catch((e) => console.error('[scheduler]', e.message));
    }, { timezone: config.timezone });
    console.log(`[scheduler] daily discovery scheduled: "${config.dailyCron}" (${config.timezone})`);
  }

  const shutdown = (sig) => {
    console.log(`[web] ${sig} received, shutting down`);
    tasks.stopWorker();
    server.close(() => db.close().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));

main().catch((e) => {
  console.error('[fatal] startup failed', e);
  process.exit(1);
});
