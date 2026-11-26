import type { FastifyInstance } from 'fastify';
import {
  BRANDS,
  PERIODS,
  SEVERITIES,
  CHANNEL_TYPES,
  DATASOURCE_TYPES,
  EVALUATOR_TYPES,
  OPERATORS,
  ALERT_STATUSES,
} from '@crm/shared';

export async function metaRoutes(app: FastifyInstance) {
  app.get('/meta', async () => ({
    brands: BRANDS,
    periods: PERIODS,
    severities: SEVERITIES,
    channelTypes: CHANNEL_TYPES,
    dataSourceTypes: DATASOURCE_TYPES,
    evaluatorTypes: EVALUATOR_TYPES,
    operators: OPERATORS,
    alertStatuses: ALERT_STATUSES,
  }));
}
