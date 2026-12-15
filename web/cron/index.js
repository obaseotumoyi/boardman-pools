// Calls /api/settle-due on the Pools site once a minute, so winners are paid without anyone
// pressing "Get the result".
export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      fetch(`${env.SITE}/api/settle-due`, { method: "POST", headers: { "x-cron-key": env.CRON_KEY } })
        .then(async (r) => console.log("settle-due", r.status, (await r.text()).slice(0, 300)))
        .catch((e) => console.log("settle-due failed", String(e))),
    );
  },
};
