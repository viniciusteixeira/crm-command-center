/**
 * List datasets and tables through the BigQuery API (no SQL, no credentials printed).
 * Usage: tsx scripts/debug/bq-list.ts <marketing|crm> [ds|<datasetId>]
 */
import { BigQuery } from '@google-cloud/bigquery';
import { bigQueryConfig } from './_bq';

const [which, mode = 'full'] = process.argv.slice(2);
const cfg = bigQueryConfig(which);
const bq = new BigQuery(cfg);

async function main() {
  const [datasets] = await bq.getDatasets();
  console.log(`PROJECT ${cfg.projectId} — ${datasets.length} datasets`);
  if (mode === 'ds') {
    for (const ds of datasets) console.log(' -', ds.id);
    return;
  }
  const filter = mode !== 'full' ? mode : null;
  for (const ds of datasets) {
    const id = ds.id!;
    if (filter && id !== filter) continue;
    try {
      const [tables] = await ds.getTables({ maxResults: 1000 });
      console.log(`\n[${id}] ${tables.length} tabelas:`);
      for (const t of tables) console.log('   -', t.id);
    } catch (e) {
      console.log(`\n[${id}] (sem acesso: ${(e as Error).message.slice(0, 60)})`);
    }
  }
}

main().catch((e) => {
  console.error('ERRO:', e.message);
  process.exit(1);
});
