/** Print the columns of BigQuery tables. Usage: tsx scripts/debug/bq-columns.ts <marketing|crm> <dataset> <table...> */
import { createBigQueryRunner } from '../../src/datasources/bigquery';
import { bigQueryConfig } from './_bq';

const [which, dataset, ...tables] = process.argv.slice(2);
if (!dataset || tables.length === 0) {
  console.error('uso: bq-columns.ts <marketing|crm> <dataset> <table...>');
  process.exit(1);
}

const cfg = bigQueryConfig(which);
const runner = createBigQueryRunner(cfg);

async function main() {
  const list = tables.map((t) => `'${t}'`).join(',');
  const r = await runner.run(
    `SELECT table_name, column_name, data_type
     FROM \`${cfg.projectId}.${dataset}\`.INFORMATION_SCHEMA.COLUMNS
     WHERE table_name IN (${list})
     ORDER BY table_name, ordinal_position`,
    { maxRows: 2000 },
  );
  let current = '';
  for (const row of r.rows as any[]) {
    if (row.table_name !== current) {
      current = row.table_name;
      console.log(`\n### ${current}`);
    }
    console.log(`   ${row.column_name} : ${row.data_type}`);
  }
}

main().catch((e) => {
  console.error('ERRO:', e.message);
  process.exit(1);
});
