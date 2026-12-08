'use strict';
// Run the full daily pipeline once (for Render Cron Jobs or manual use).
const db = require('./db');
const { bootstrap } = require('./bootstrap');
const tasks = require('./services/tasks');

(async () => {
  await bootstrap({ initialRun: false });
  const out = await tasks.runDailyPipeline();
  console.log(JSON.stringify(out, null, 2));
  await db.close();
})().catch((e) => { console.error(e); process.exit(1); });
