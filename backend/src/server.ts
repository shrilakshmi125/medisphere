import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { initSocketIO } from './config/socket.js';
import { startScheduler, stopScheduler } from './services/schedulerService.js';

const app = createApp();
const server = http.createServer(app);

initSocketIO(server);

async function connectDatabaseWithRetry(maxAttempts = 20, delayMs = 1000) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await prisma.$connect();
      return;
    } catch (err) {
      if (attempt === maxAttempts) {
        throw err;
      }
      console.log(
        `[medisphere-api] Waiting for PostgreSQL (${attempt}/${maxAttempts})...`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function start() {
  await connectDatabaseWithRetry();
  startScheduler();
  server.listen(env.port, () => {
    console.log(`[medisphere-api] Listening on http://localhost:${env.port} (${env.nodeEnv})`);
  });
}

start().catch((err) => {
  console.error('[medisphere-api] Fatal startup error:', err);
  process.exit(1);
});

const shutdown = async () => {
  console.log('[medisphere-api] Shutting down...');
  stopScheduler();
  await prisma.$disconnect();
  server.close(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
