JobTruth Check v1

Open index.html in a browser for a quick preview.
For installable PWA behavior, serve the folder through HTTPS or localhost.

Included:
- Home screen
- Job Scam Checker with educational risk score
- Application Tracker using local storage
- Safety Resources
- PWA manifest, icons, and offline cache

Important:
The scam score is an educational screening aid and should not be represented as a guarantee or definitive fraud determination.

Employer verification administration
------------------------------------
The review screen uses the Supabase employer_admin_verification migration.
To grant access, create a dedicated Supabase Auth account, confirm its email,
and copy its user UUID from Authentication > Users. A project database
administrator can then run:

  insert into private.employer_review_admins (user_id)
  values ('REPLACE_WITH_CONFIRMED_AUTH_USER_UUID')
  on conflict do nothing;

Sign in through Employer Center and select Review employers. Review the
company website, contact email and evidence, then approve or decline the
request. Decisions appear in the employer's account and in public.audit_log.

To revoke review access, delete the corresponding membership from
private.employer_review_admins. Every review operation checks this membership
in the database. Use a separate employer account for test submissions.

Stripe test checkout
--------------------
Use an isolated Supabase project with the JobTruth schema and migrations.
Deploy job-checkout with gateway JWT verification disabled so Stripe can
call /functions/v1/job-checkout/webhook. The function verifies the actual
Stripe signature on webhook calls and validates the user's Supabase token
on browser calls. Configure the webhook for checkout.session.completed,
checkout.session.async_payment_succeeded, checkout.session.async_payment_failed,
and checkout.session.expired.

Set these in the test project's Edge Function secrets:
- JOBTRUTH_STRIPE_TEST_KEY (prefer a restricted sandbox key)
- JOBTRUTH_STRIPE_TEST_WEBHOOK_SECRET (from the test webhook endpoint)
- JOBTRUTH_TEST_ORIGIN (the exact preview origin, without a trailing slash)

For the isolated preview build, point the existing Supabase URL and public
key at the test project and add this tag to its index.html head:
  <meta name="jobtruth-stripe-test" content="enabled">

The first approved listing for a verified business publishes free for 30
days. Eligibility uses the verified website hostname, treating www and
the bare hostname alike. Standard additional-listing price is $29 for 30 days.
The production introductory rate is $19 until the owner ends the offer.
The isolated Stripe test checkout remains $29. To end the offer, restore
the amount for new attempts in begin_live_job_checkout and update the
public website and employer listing copy together. Existing attempts retain
their recorded amount so signed webhook validation remains accurate.
Only an approved unpaid listing can enter Stripe checkout.

A signed test payment publishes
a listing on the isolated job board for 30 days. Checkout return URLs never
approve a payment. The production website and database are blocked from test mode by the
checkout function.

Live Stripe preparation
-----------------------
Deploy job-checkout to the JobTruth production Supabase project with
gateway JWT verification disabled. The function checks employer Auth on
checkout calls and the Stripe signature on webhook calls.

Create a webhook in the live JobTruth Check Stripe account that points to:
https://hcspiawirffdkyycfmcf.supabase.co/functions/v1/job-checkout/webhook

Use the same Checkout events listed above. Store the Stripe live restricted
key as JOBTRUTH_STRIPE_LIVE_KEY and the endpoint's live signing secret as
JOBTRUTH_STRIPE_LIVE_WEBHOOK_SECRET in the production Edge Function secrets.
The key must be able to read the current Stripe account and create Checkout
Sessions. The production function verifies that the key belongs to the
dedicated JobTruth Check Stripe account and that charges are enabled.

GET /functions/v1/job-checkout/readiness checks live Stripe credentials.
Before enabling checkout, deploy the production build with
<meta name="jobtruth-stripe-live" content="enabled">. Confirm readiness and
the deployed listing screens, then set enabled=true on the single row in
private.jobtruth_checkout_control. Set it back to false to suspend new
checkouts. Only the trusted backend can read the control via the Data API.
The Stripe webhook remains active when checkout creation is disabled so
existing customers can still complete their payments.

Investigate any job_paid_listing_held audit entry. It means payment arrived
after the employer lost verified status, and the listing was kept private.

JobTruth review email

The jobtruth-review-email database job checks the private delivery queue each
minute. It emails remotecareerblueprint@outlook.com when an employer verification
request, a listing, or a listing edit enters review. Messages link to JobTruth
and omit employer-supplied details. No existing review items are backfilled.

Add these values through Supabase Vault to enable delivery:

- jobtruth_resend_api_key: Resend sending-only API key.
- jobtruth_review_email_from: a From address on a domain verified in Resend.

Events submitted before the sender is configured stay queued. Inspect
private.jobtruth_review_email for accepted_at, failed_at, and last_http_status
when diagnosing delivery. accepted_at records Resend's API acceptance.
