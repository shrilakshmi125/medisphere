import EmbeddedPostgres from 'embedded-postgres';

const pg = new EmbeddedPostgres({
  databaseDir: 'C:\\Users\\LENOVO\\medisphere\\.pgdata',
  user: 'postgres',
  password: 'postgres',
  port: 5433,
  persistent: true
});

const client = pg.getPgClient('medisphere');
await client.connect();

async function query(name, sql) {
  const result = await client.query(sql);
  console.log(`\n## ${name}\n${JSON.stringify(result.rows, null, 2)}`);
}

await query(
  'migration_history',
  'select migration_name, started_at, finished_at, rolled_back_at, applied_steps_count, logs from "_prisma_migrations" order by started_at'
);
await query(
  'organ_objects',
  `select table_name, column_name, data_type, is_nullable, column_default
   from information_schema.columns
   where table_schema = 'public' and table_name in ('OrganPledge', 'OrganPledgeEvent')
   order by table_name, ordinal_position`
);
await query(
  'organ_indexes',
  `select tablename, indexname, indexdef
   from pg_indexes
   where schemaname = 'public' and tablename in ('OrganPledge', 'OrganPledgeEvent')
   order by tablename, indexname`
);
await query(
  'organ_constraints',
  `select conrelid::regclass::text table_name, conname, pg_get_constraintdef(oid) definition
   from pg_constraint
   where connamespace = 'public'::regnamespace
     and conrelid in ('public."OrganPledge"'::regclass, 'public."OrganPledgeEvent"'::regclass)
   order by table_name, conname`
);
await query(
  'organ_counts',
  `select
     (select count(*) from "OrganPledge") pledge_count,
     (select count(*) from "OrganPledgeEvent") event_count,
     (select count(*) from "DonorProfile"
      where "consentOrganInterest" and cardinality("organPreferences") > 0) eligible_profiles`
);
await query(
  'enum_values',
  `select t.typname, e.enumlabel, e.enumsortorder
   from pg_type t
   join pg_enum e on e.enumtypid = t.oid
   where t.typname = 'OrganPledgeStatus'
   order by e.enumsortorder`
);

await client.end();
