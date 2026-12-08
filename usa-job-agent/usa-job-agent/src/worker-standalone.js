'use strict';
// Optional dedicated worker process (e.g. a Render Background Worker on a paid
// plan). Set RUN_WORKER=false on the web service when you run this.
const { bootstrap } = require('./bootstrap');
const tasks = require('./services/tasks');

bootstrap({ initialRun: true })
  .then(() => {
    tasks.startWorker(3000);
    setInterval(() => {}, 1 << 30); // keep process alive
  })
  .catch((e) => { console.error('[worker] failed to start', e); process.exit(1); });
