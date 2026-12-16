'use server';

import {
  exportReportHandler,
  loadInsightsHandler,
} from './handlers';

// Thin reporting wrappers over the handler cores in ./handlers.ts.
// Insights pages read through loadInsightsData server-side (house
// page-loader pattern); these actions exist for client-driven range
// changes and the CSV download (the client turns {csv} into a blob).
// Capability + R12 refusal live in the cores, before parse.

export async function exportReportAction(raw: unknown) {
  return exportReportHandler({}, raw);
}

export async function loadInsightsAction(raw: unknown) {
  return loadInsightsHandler({}, raw);
}
