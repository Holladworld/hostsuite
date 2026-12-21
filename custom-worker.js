import handler from "./.open-next/worker.js";

export default {
  fetch: handler.fetch,

  async scheduled(controller, env, ctx) {
    const secret = env.DOMAIN_CATALOGUE_CRON_SECRET || env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
    if (!secret) {
      console.error("[domain-catalogue-sync] Missing DOMAIN_CATALOGUE_CRON_SECRET; scheduled sync skipped.");
      return;
    }

    const request = new Request("https://internal.hostsuite/api/admin/billing/domain-pricing/sync", {
      method: "POST",
      headers: {
        "x-domain-catalogue-secret": secret,
        "content-type": "application/json",
        "x-domain-catalogue-trigger": "scheduled",
      },
    });

    const response = await handler.fetch(request, env, ctx);
    if (!response.ok) {
      const body = await response.text();
      console.error("[domain-catalogue-sync] Scheduled sync failed.", {
        cron: controller.cron,
        status: response.status,
        body: body.slice(0, 1200),
      });
      throw new Error(`Domain catalogue sync failed with HTTP ${response.status}`);
    }

    const result = await response.json().catch(() => null);
    console.log("[domain-catalogue-sync] Scheduled sync completed.", result);
  },
};
