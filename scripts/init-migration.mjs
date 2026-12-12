import EmbeddedPostgres from 'embedded-postgres';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const dataDir = path.resolve(rootDir, '.pgdata');

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'postgres',
  password: 'postgres',
  port: 5433,
  persistent: true
});

async function main() {
  const fs = await import('node:fs/promises');
  let isInitialized = false;
  try {
    await fs.access(path.join(dataDir, 'PG_VERSION'));
    isInitialized = true;
  } catch {
    isInitialized = false;
  }
  if (!isInitialized) {
    await pg.initialise();
  }
  await pg.start();

  const client = pg.getPgClient();
  await client.connect();
  const res = await client.query("SELECT 1 FROM pg_database WHERE datname = 'medisphere'");
  if (res.rowCount === 0) {
    await pg.createDatabase('medisphere');
  }
  await client.end();

  execSync('npx prisma migrate dev --name init', {
    cwd: path.resolve(rootDir, 'backend'),
    stdio: 'inherit'
  });

  await pg.stop();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
