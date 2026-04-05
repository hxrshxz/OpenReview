import type { FastifyInstance, preHandlerHookHandler } from 'fastify';

import type { AdminOverviewSnapshot } from './runtime-inspection.js';

export async function registerAdminDashboardRoutes(
  app: FastifyInstance,
  options: { getOverview: () => AdminOverviewSnapshot },
  adminPreHandler?: preHandlerHookHandler,
): Promise<void> {
  const routeOptions = adminPreHandler ? { preHandler: adminPreHandler } : {};

  app.get('/admin/api/overview', routeOptions, async () => options.getOverview());

  app.get('/admin', routeOptions, async (_request, reply) => {
    const overview = options.getOverview();
    return reply.type('text/html; charset=utf-8').send(renderAdminDashboard(overview));
  });
}

function renderAdminDashboard(overview: AdminOverviewSnapshot): string {
  const runItems = overview.recentRuns.length > 0
    ? overview.recentRuns.map((run) => `
        <li>
          <strong>${escapeHtml(run.repository)} #${run.pullRequestNumber}</strong>
          <div>status: ${escapeHtml(run.status)}${run.outcome ? ` · outcome: ${escapeHtml(run.outcome)}` : ''}${run.errorCode ? ` · error: ${escapeHtml(run.errorCode)}` : ''}</div>
          <div>memory: ${escapeHtml(run.memorySelectionStatus ?? 'none')}${run.memorySelectedPaths && run.memorySelectedPaths.length > 0 ? ` · ${escapeHtml(run.memorySelectedPaths.join(', '))}` : ''}</div>
          <div>updated: ${escapeHtml(run.updatedAt)}</div>
        </li>
      `).join('')
    : '<li>No review runs yet.</li>';
  const feedbackItems = overview.recentFeedback.length > 0
    ? overview.recentFeedback.map((feedback) => `
        <li>
          <strong>${escapeHtml(feedback.category)}</strong>
          <div>${escapeHtml(feedback.repository)} #${feedback.pullRequestNumber}${feedback.findingPath && typeof feedback.findingLine === 'number' ? ` · ${escapeHtml(`${feedback.findingPath}:${feedback.findingLine}`)}` : ''}</div>
          <div>reason: ${escapeHtml(feedback.reason)}</div>
          <div>recorded: ${escapeHtml(feedback.createdAt)}</div>
        </li>
      `).join('')
    : '<li>No explicit feedback recorded.</li>';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>OpenReview Admin</title>
    <style>
      body { font-family: system-ui, sans-serif; margin: 32px; color: #111827; }
      h1, h2 { margin-bottom: 12px; }
      section { margin-bottom: 28px; }
      .card { border: 1px solid #d1d5db; border-radius: 12px; padding: 16px; background: #f9fafb; }
      code { background: #eef2ff; padding: 2px 6px; border-radius: 6px; }
      ul { padding-left: 20px; }
      li { margin-bottom: 12px; }
    </style>
  </head>
  <body>
    <h1>OpenReview Admin</h1>
    <section class="card">
      <h2>Runtime</h2>
      <div>readiness: <strong>${escapeHtml(overview.readiness.status)}</strong></div>
      <div>environment: <code>${escapeHtml(overview.config.environment)}</code></div>
      <div>provider: <code>${escapeHtml(overview.config.provider.selected)}</code> · model: <code>${escapeHtml(overview.config.provider.model)}</code></div>
      <div>storage: <code>${escapeHtml(overview.config.storage.mode)}</code> · path: <code>${escapeHtml(overview.config.storage.databasePath)}</code></div>
    </section>
    <section class="card">
      <h2>Recent review runs</h2>
      <ul>${runItems}</ul>
    </section>
    <section class="card">
      <h2>Recent feedback</h2>
      <ul>${feedbackItems}</ul>
    </section>
    <section>
      <small>JSON overview: <code>/admin/api/overview</code></small>
    </section>
  </body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
