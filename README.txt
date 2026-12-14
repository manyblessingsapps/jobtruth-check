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
