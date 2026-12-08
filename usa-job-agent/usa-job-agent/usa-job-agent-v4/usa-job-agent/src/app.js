'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const db = require('./db');
const config = require('./config');
const { loadUser, csrfGuard, HttpError } = require('./auth');
const tasks = require('./services/tasks');

function createApp() {
  const app = express();
  app.set('trust proxy', 1); // Render / most PaaS sit behind one proxy
  app.disable('x-powered-by');

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:'],
        'connect-src': ["'self'"],
        'form-action': ["'self'"],
        'frame-ancestors': ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));
  app.use(compression());
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());

  // Request id + lightweight access log
  app.use((req, res, next) => {
    req.id = crypto.randomBytes(6).toString('hex');
    res.setHeader('X-Request-Id', req.id);
    const t0 = Date.now();
    res.on('finish', () => {
      if (!config.isTest && req.path.startsWith('/api')) {
        console.log(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - t0}ms id=${req.id}`);
      }
    });
    next();
  });

  app.get('/healthz', async (_req, res) => {
    try {
      await db.query('SELECT 1');
      res.json({ ok: true, db: 'up', time: new Date().toISOString() });
    } catch (e) {
      res.status(503).json({ ok: false, db: 'down' });
    }
  });

  const api = express.Router();
  api.use(rateLimit({
    windowMs: 60 * 1000,
    limit: config.isTest ? 10000 : 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests, slow down a little.' },
  }));
  api.use(loadUser);
  api.use(csrfGuard);
  api.use('/auth', require('./routes/auth'));
  api.use('/jobs', require('./routes/jobs'));
  api.use('/admin', require('./routes/admin'));
  api.use('/cron', require('./routes/cron'));
  api.use('/reports', require('./routes/reports'));
  api.use('/', require('./routes/user'));
  api.use((_req, _res, next) => next(new HttpError(404, 'Not found')));
  app.use('/api', api);

  // Frontend (single-page app)
  const pub = path.join(__dirname, '..', 'public');
  app.use(express.static(pub, { maxAge: config.isProd ? '1h' : 0, index: 'index.html' }));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(pub, 'index.html')));

  // Errors
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    let status = err.status || err.statusCode || 500;
    let message = err.message;
    if (err.type === 'entity.parse.failed') { status = 400; message = 'Invalid JSON body'; }
    if (err.code === '22P02' || err.code === '22007' || err.code === '22008') { status = 400; message = 'Invalid input'; }
    if (status >= 500) {
      console.error(`[error] ${req.method} ${req.path} id=${req.id}`, err);
      message = 'Something went wrong on our side. Please try again.';
    }
    res.status(status).json({ error: message, requestId: req.id, ...(err.details ? { details: err.details } : {}) });
  });

  return app;
}

module.exports = { createApp, tasks };
