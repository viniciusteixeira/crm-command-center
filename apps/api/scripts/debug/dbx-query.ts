/** Run an ad-hoc SELECT on Databricks. Usage: tsx scripts/debug/dbx-query.ts "<sql>" */
import { env } from '../../src/config/env';
import { createDatabricksRunner } from '../../src/datasources/databricks';

const sql = process.argv[2]!;
const runner = createDatabricksRunner({
  hostname: env.DATABRICKS_SERVER_HOSTNAME!,
  httpPath: env.DATABRICKS_HTTP_PATH!,
  token: env.DATABRICKS_TOKEN!,
});

runner
  .run(sql, { maxRows: 200 })
  .then((r) => {
    console.log('cols:', r.columns.join(', '));
    for (const row of r.rows) console.log(JSON.stringify(row));
  })
  .catch((e) => {
    console.error('ERRO:', e.message);
    process.exit(1);
  });
