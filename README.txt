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
the bare hostname alike. Each additional listing costs $29 for 30 days.
Only an approved unpaid listing can enter Stripe checkout.

The Stripe integration is designed for test mode only. A signed test payment publishes
a listing on the isolated job board for 30 days. Checkout return URLs never
approve a payment. The production website and database are blocked by the
test function, and the live site does not show the test checkout button.
