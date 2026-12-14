import Stripe from "npm:stripe@23.3.0";

const database = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const key = Deno.env.get("JOBTRUTH_STRIPE_TEST_KEY");
const signingSecret = Deno.env.get("JOBTRUTH_STRIPE_TEST_WEBHOOK_SECRET");
const origin = Deno.env.get("JOBTRUTH_TEST_ORIGIN");
const amount = Number(Deno.env.get("JOBTRUTH_TEST_LISTING_CENTS"));
const productionDatabase = "hcspiawirffdkyycfmcf.supabase.co";
const productionSite = "jobtruth.sbuy2.com";
const stripe = key && /^(sk|rk)_test_/.test(key)
  ? new Stripe(key, { httpClient: Stripe.createFetchHttpClient() })
  : null;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function response(body: unknown, status = 200, cors = false) {
  return Response.json(body, {
    status,
    headers: cors && origin ? {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin",
    } : {},
  });
}

async function rpc(name: string, args: Record<string, unknown>) {
  const res = await fetch(`${database}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: serviceKey!, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result?.code === "42501" ? "unavailable" : "database");
  return result;
}

Deno.serve(async (request) => {
  const path = new URL(request.url).pathname;
  const webhook = path.endsWith("/webhook");
  const allowedOrigin = request.headers.get("origin") === origin;
  if (!database || !serviceKey || !stripe || !signingSecret || !origin || !Number.isInteger(amount) ||
    amount <= 0 || new URL(database).hostname === productionDatabase || new URL(origin).hostname === productionSite) {
    return response({ error: "Stripe test checkout is unavailable." }, 503, allowedOrigin);
  }
  if (request.method === "OPTIONS" && allowedOrigin && !webhook) return response({}, 200, true);
  if (request.method !== "POST") return response({ error: "Method not allowed." }, 405);

  if (webhook) {
    let event: Stripe.Event;
    try {
      event = await stripe.webhooks.constructEventAsync(
        await request.text(), request.headers.get("stripe-signature") || "", signingSecret,
      );
    } catch {
      return response({ error: "Invalid Stripe signature." }, 400);
    }
    const paidEvents = ["checkout.session.completed", "checkout.session.async_payment_succeeded"];
    const failedEvents = ["checkout.session.expired", "checkout.session.async_payment_failed"];
    if (event.livemode || ![...paidEvents, ...failedEvents].includes(event.type)) return response({ received: true });
    const session = event.data.object as Stripe.Checkout.Session;
    const job = session.metadata?.jobtruth_test_job;
    const attempt = session.metadata?.jobtruth_test_attempt;
    if (session.livemode || session.mode !== "payment" || session.currency !== "usd" ||
      !job || !uuid.test(job) || !attempt || !uuid.test(attempt) || !session.amount_total) {
      return response({ received: true });
    }
    const paid = paidEvents.includes(event.type);
    if (paid && session.payment_status !== "paid") return response({ received: true });
    if (!paid && session.payment_status !== "unpaid") return response({ received: true });
    try {
      const recorded = await rpc("finish_test_job_checkout", {
        job_id: job, attempt_id: attempt, session_id: session.id, amount_cents: session.amount_total,
        outcome: paid ? "paid" : "failed",
      });
      return recorded ? response({ received: true }) : response({ error: "Checkout state did not match." }, 409);
    } catch {
      return response({ error: "Could not record the Stripe event." }, 500);
    }
  }

  const authorization = request.headers.get("authorization");
  if (!allowedOrigin || !authorization?.startsWith("Bearer ")) {
    return response({ error: "Sign in to start checkout." }, 401, allowedOrigin);
  }
  try {
    const { job_id } = await request.json();
    if (typeof job_id !== "string" || !uuid.test(job_id)) return response({ error: "Invalid listing." }, 400, true);
    const auth = await fetch(`${database}/auth/v1/user`, { headers: { apikey: serviceKey, Authorization: authorization } });
    if (!auth.ok) return response({ error: "Sign in to start checkout." }, 401, true);
    const { id } = await auth.json();
    const attempt = await rpc("begin_test_job_checkout", { job_id, owner_id: id, amount_cents: amount });
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      integration_identifier: "jobtruth-test-rmjxkfqp",
      adaptive_pricing: { enabled: false },
      line_items: [{
        quantity: 1,
        price_data: { currency: "usd", unit_amount: attempt.amount_cents,
          product_data: { name: "JobTruth listing for 30 days (test)" } },
      }],
      metadata: { jobtruth_test_job: job_id, jobtruth_test_attempt: attempt.attempt_id },
      success_url: `${origin}/?job_checkout=returned`,
      cancel_url: `${origin}/?job_checkout=canceled`,
    }, { idempotencyKey: `jobtruth-test-${attempt.attempt_id}` });
    if (session.livemode || !session.url) return response({ error: "Test checkout unavailable." }, 503, true);
    return response({ url: session.url }, 200, true);
  } catch (error) {
    return error instanceof Error && error.message === "unavailable"
      ? response({ error: "This listing is unavailable for checkout." }, 403, true)
      : response({ error: "Could not start test checkout. Try again shortly." }, 502, true);
  }
});
