import EmbeddedPostgres from 'embedded-postgres';
import { execSync } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const dataDir = path.resolve(rootDir, '.pgdata');
const PG_PORT = 5433;

function isPortOpen(host, port, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (result) => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(result);
      }
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, host);
  });
}

async function main() {
  const alreadyListening =
    (await isPortOpen('127.0.0.1', PG_PORT)) || (await isPortOpen('::1', PG_PORT));

  if (alreadyListening) {
    console.log(`[dev-db] PostgreSQL is already listening on port ${PG_PORT}.`);
    execSync('npx prisma migrate deploy', {
      cwd: path.resolve(rootDir, 'backend'),
      stdio: 'inherit'
    });
    // Keep process alive so concurrently's group remains healthy
    setInterval(() => {}, 60_000);
    return;
  }

  // Only remove a postmaster.pid whose recorded process is confirmed absent.
  const pidFile = path.join(dataDir, 'postmaster.pid');
  try {
    const pidContents = await fs.readFile(pidFile, 'utf8');
    const pid = Number(pidContents.split(/\r?\n/, 1)[0]);
    if (!Number.isSafeInteger(pid) || pid <= 0) {
      throw new Error('Refusing to remove an invalid PostgreSQL postmaster.pid file.');
    }

    try {
      process.kill(pid, 0);
      throw new Error(
        `PostgreSQL process ${pid} still exists; refusing to remove its postmaster.pid file.`
      );
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
      await fs.unlink(pidFile);
      console.warn(`[dev-db] Removed stale postmaster.pid for stopped process ${pid}.`);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password: 'postgres',
    port: PG_PORT,
    persistent: true
  });

  console.log('[dev-db] Starting embedded PostgreSQL at', dataDir);
  const pgVersionPath = path.join(dataDir, 'PG_VERSION');
  let isInitialized = false;
  try {
    await fs.access(pgVersionPath);
    isInitialized = true;
  } catch {
    isInitialized = false;
  }

  if (!isInitialized) {
    console.log('[dev-db] First-time database cluster initialization...');
    await pg.initialise();
  }
  await pg.start();

  const client = pg.getPgClient();
  await client.connect();
  const res = await client.query("SELECT 1 FROM pg_database WHERE datname = 'medisphere'");
  if (res.rowCount === 0) {
    await pg.createDatabase('medisphere');
    console.log('[dev-db] Created database "medisphere"');
  }
  await client.end();

  execSync('npx prisma migrate deploy', {
    cwd: path.resolve(rootDir, 'backend'),
    stdio: 'inherit'
  });

  console.log('[dev-db] PostgreSQL is ready at postgresql://postgres:postgres@localhost:5433/medisphere');

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.log('\n[dev-db] Stopping PostgreSQL...');
    await pg.stop().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[dev-db] Failed to start PostgreSQL:', err);
  process.exit(1);
});
