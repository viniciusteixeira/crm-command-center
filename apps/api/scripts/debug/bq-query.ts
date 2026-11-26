/** Run an ad-hoc SELECT on a BigQuery source. Usage: tsx scripts/debug/bq-query.ts <marketing|crm> "<sql>" */
import { createBigQueryRunner } from '../../src/datasources/bigquery';
import { bigQueryConfig } from './_bq';

const [which, sql] = process.argv.slice(2);
if (!sql) {
  console.error('uso: bq-query.ts <marketing|crm> "<sql>"');
  process.exit(1);
}

createBigQueryRunner(bigQueryConfig(which))
  .run(sql, { maxRows: 50 })
  .then((r) => {
    console.log('cols:', r.columns.join(', '));
    for (const row of r.rows) console.log(JSON.stringify(row));
  })
  .catch((e) => {
    console.error('ERRO:', e.message);
    process.exit(1);
  });
