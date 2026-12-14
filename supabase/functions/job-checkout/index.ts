import Stripe from "npm:stripe@23.3.0";

const database = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const productionDatabase = "https://hcspiawirffdkyycfmcf.supabase.co";
const productionOrigin = "https://jobtruth.sbuy2.com";
const live = Boolean(database && new URL(database).origin === productionDatabase);
const liveStripeAccount = "acct_1UmQabDWpFGMq9Kb";
const mode = live ? "live" : "test";
const key = Deno.env.get(live ? "JOBTRUTH_STRIPE_LIVE_KEY" : "JOBTRUTH_STRIPE_TEST_KEY")?.trim();
const signingSecret = Deno.env.get(live ? "JOBTRUTH_STRIPE_LIVE_WEBHOOK_SECRET" : "JOBTRUTH_STRIPE_TEST_WEBHOOK_SECRET")?.trim();
const origin = live ? productionOrigin : Deno.env.get("JOBTRUTH_TEST_ORIGIN");

const keyPattern = live ? /^(sk|rk)_live_/ : /^(sk|rk)_test_/;
const stripe = key && keyPattern.test(key)
  ? new Stripe(key, { httpClient: Stripe.createFetchHttpClient() })
  : null;
const webhookCrypto = Stripe.createSubtleCryptoProvider();
let accountCheck: Promise<string | null> | undefined;
let accountCheckedAt = 0;
function verifyStripeAccount() {
  if (!accountCheck || Date.now() - accountCheckedAt > 60_000) {
    accountCheckedAt = Date.now();
    accountCheck = stripe!.accounts.retrieve(null).then(account =>
      account.id !== liveStripeAccount ? "stripe_wrong_account" : account.charges_enabled ? null : "stripe_charges_disabled",
      error => error?.statusCode === 401 ? "stripe_key_rejected"
        : error?.statusCode === 403 ? "stripe_account_read_denied" : "stripe_account_request_failed");
  }
  return accountCheck;
}

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function response(body: unknown, status = 200, cors = false) {
  return Response.json(body, {
    status,
    headers: cors && origin ? {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin",
      "Cache-Control": "no-store",
    } : { "Cache-Control": "no-store" },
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

async function isCheckoutEnabled() {
  if (!live) return true;
  try {
    return await rpc("jobtruth_live_checkout_enabled", {}) === true;
  } catch {
    return false;
  }
}

Deno.serve(async (request) => {
  const path = new URL(request.url).pathname;
  const webhook = path.endsWith("/webhook");
  const allowedOrigin = request.headers.get("origin") === origin;
  if (request.method === "GET" && path.endsWith("/readiness")) {
    if (!live || !database || !serviceKey || !stripe || !signingSecret) {
      const reason = !live ? "project_mode" : !serviceKey ? "backend_credentials" :
        !stripe ? (key ? "stripe_key_format" : "stripe_key_missing") : "webhook_configuration";
      return response({ ready: false, checkout_enabled: false, reason }, 503, allowedOrigin);
    }
    const reason = await verifyStripeAccount();
    const ready = reason === null;
    return response({ ready, checkout_enabled: ready && await isCheckoutEnabled(),
      ...(!ready ? { reason } : {}) }, ready ? 200 : 503, allowedOrigin);
  }
  if (!database || !serviceKey || !stripe || !signingSecret || !origin ||
    (!live && new URL(origin).hostname === new URL(productionOrigin).hostname)) {
    return response({ error: "Stripe checkout is unavailable." }, 503, allowedOrigin);
  }
  if (request.method === "OPTIONS" && allowedOrigin && !webhook) return response({}, 200, true);
  if (request.method !== "POST") return response({ error: "Method not allowed." }, 405);

  if (webhook) {
    let event: Stripe.Event;
    const signature = request.headers.get("stripe-signature");
    try {
      event = await stripe.webhooks.constructEventAsync(
        await request.text(), signature || "", signingSecret, undefined, webhookCrypto,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const reason = !signature ? "missing_signature" : /timestamp outside/i.test(message) ? "timestamp_outside_tolerance"
        : /signing secret you provided/i.test(message) ? "endpoint_secret_mismatch"
        : /request body you passed.*differs/i.test(message) ? "payload_changed"
        : /thin event notification/i.test(message) ? "thin_event"
        : /extract timestamp and signatures|no signatures found with expected scheme/i.test(message) ? "malformed_signature"
        : /no signatures found matching|no matching signature/i.test(message) ? "signature_mismatch"
        : "verification_error";
      console.warn("Stripe webhook signature rejected", reason);
      return response({ error: "Invalid Stripe signature." }, 400);
    }
    const paidEvents = ["checkout.session.completed", "checkout.session.async_payment_succeeded"];
    const failedEvents = ["checkout.session.expired", "checkout.session.async_payment_failed"];
    if (event.livemode !== live || ![...paidEvents, ...failedEvents].includes(event.type)) return response({ received: true });
    const session = event.data.object as Stripe.Checkout.Session;
    const job = session.metadata?.[`jobtruth_${mode}_job`];
    const attempt = session.metadata?.[`jobtruth_${mode}_attempt`];
    if (session.livemode === live) console.info("Stripe webhook signature verified", event.type, event.id);
    if (session.livemode !== live || session.mode !== "payment" || session.currency !== "usd" ||
      !job || !uuid.test(job) || !attempt || !uuid.test(attempt) || !session.amount_total) {
      return response({ received: true });
    }
    const paid = paidEvents.includes(event.type);
    if (paid && session.payment_status !== "paid") return response({ received: true });
    if (!paid && session.payment_status !== "unpaid") return response({ received: true });
    try {
      const recorded = await rpc(`finish_${mode}_job_checkout`, {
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
  if (live && await verifyStripeAccount() !== null) {
    return response({ error: "JobTruth Stripe account could not be verified." }, 503, true);
  }
  try {
    const { job_id } = await request.json();
    if (typeof job_id !== "string" || !uuid.test(job_id)) return response({ error: "Invalid listing." }, 400, true);
    const auth = await fetch(`${database}/auth/v1/user`, { headers: { apikey: serviceKey, Authorization: authorization } });
    if (!auth.ok) return response({ error: "Sign in to start checkout." }, 401, true);
    const { id } = await auth.json();
    if (!await isCheckoutEnabled()) return response({ error: "Live checkout is disabled." }, 503, true);
    const attempt = await rpc(`begin_${mode}_job_checkout`, {
      job_id, owner_id: id, ...(live ? {} : { amount_cents: 2900 }),
    });
    if (live && attempt.expires_at < Math.floor(Date.now() / 1000) + 1800) {
      return response({ error: "A previous checkout is expiring. Refresh your listings and try again later." }, 409, true);
    }
    const session = await stripe.checkout.sessions.create({
      ...(live ? { expires_at: attempt.expires_at } : {}),
      mode: "payment",
      integration_identifier: `jobtruth-${mode}-rmjxkfqp`,
      adaptive_pricing: { enabled: false },
      line_items: [{
        quantity: 1,
        price_data: { currency: "usd", unit_amount: attempt.amount_cents,
          product_data: { name: live ? "JobTruth listing for 30 days" : "JobTruth listing for 30 days (test)" } },
      }],
      metadata: { [`jobtruth_${mode}_job`]: job_id, [`jobtruth_${mode}_attempt`]: attempt.attempt_id },
      success_url: `${origin}/?job_checkout=returned`,
      cancel_url: `${origin}/?job_checkout=canceled`,
    }, { idempotencyKey: `jobtruth-${mode}-${attempt.attempt_id}` });
    if (session.livemode !== live || !session.url) return response({ error: "Checkout unavailable." }, 503, true);
    return response({ url: session.url }, 200, true);
  } catch (error) {
    return error instanceof Error && error.message === "unavailable"
      ? response({ error: "This listing is unavailable for checkout." }, 403, true)
      : response({ error: "Could not start checkout. Try again shortly." }, 502, true);
  }
});
