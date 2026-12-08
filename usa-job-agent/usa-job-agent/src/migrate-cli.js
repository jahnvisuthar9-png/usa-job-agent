'use strict';
const db = require('./db');
const { bootstrap } = require('./bootstrap');

bootstrap({ initialRun: false })
  .then(() => { console.log('Migrations complete'); return db.close(); })
  .catch((e) => { console.error(e); process.exit(1); });
