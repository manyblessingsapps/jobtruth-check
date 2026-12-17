import webPush from "npm:web-push@3.6.7";

const url = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const subject = "mailto:remotecareerblueprint@outlook.com";
const allowedHost = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)?push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;

async function rpc(name: string, input: Record<string, unknown>) {
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: serviceKey!,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(`Push RPC failed with ${response.status}`);
  return response.status === 204 ? null : response.json();
}

Deno.serve(async (request) => {
  const token = request.headers.get("x-jobtruth-worker-token");
  if (request.method !== "POST" || !token || !/^[a-f0-9]{64}$/.test(token)) {
    return new Response(null, { status: 401 });
  }
  try {
    const keys = webPush.generateVAPIDKeys();
    const config = await rpc("jobtruth_push_claim", {
      worker_token: token,
      new_public: keys.publicKey,
      new_private: keys.privateKey,
    });
    if (!config) return new Response(null, { status: 401 });

    let sent = 0;
    let expired = 0;
    let failed = 0;
    const results = [];
    for (let offset = 0; offset < config.batch.length; offset += 6) {
      const chunk = config.batch.slice(offset, offset + 6);
      for (const result of await Promise.all(chunk.map(async (entry: {
        endpoint: string; p256dh: string; auth_key: string;
        title: string; company_name: string; published_at: string;
      }) => {
        const endpoint = new URL(entry.endpoint);
        const outcome = { endpoint: entry.endpoint, auth_key: entry.auth_key };
        if (endpoint.protocol !== "https:" || endpoint.port || endpoint.username ||
            endpoint.password || !allowedHost.test(endpoint.hostname)) {
          expired++;
          return { ...outcome, gone: true };
        }
        try {
          await webPush.sendNotification({
            endpoint: entry.endpoint,
            keys: { p256dh: entry.p256dh, auth: entry.auth_key },
          }, JSON.stringify({
            title: "New remote jobs on JobTruth",
            body: `${entry.title.slice(0, 110)} at ${entry.company_name.slice(0, 70)}`,
          }), {
            TTL: 3600,
            topic: "jobtruth-new-jobs",
            timeout: 5000,
            vapidDetails: { subject, publicKey: config.publicKey, privateKey: config.privateKey },
          });
          sent++;
          return { ...outcome, sent_at: entry.published_at };
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410 || status === 400) {
            expired++;
            return { ...outcome, gone: true };
          }
          failed++;
          return null;
        }
      }))) {
        if (result) results.push(result);
      }
    }
    if (results.length) {
      await rpc("jobtruth_push_finish", { worker_token: token, results });
    }
    return Response.json({ sent, expired, failed });
  } catch (error) {
    console.error("JobTruth push worker failed", (error as Error).message);
    return new Response(null, { status: 500 });
  }
});
