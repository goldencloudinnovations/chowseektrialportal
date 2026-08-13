# Chowseek organization-trial portal

This folder is a static admin site. It can be copied directly to GitHub Pages; there is no application server and no server secret in the browser.

## Security model

- The page signs in with Supabase email + password.
- The browser contains only the Chowseek **publishable** Supabase key.
- The database keeps portal administrators in `chowseek_private.portal_admins`, which is not exposed through the Data API.
- RLS on `public.chowseek_trial_offers` permits CRUD only when `chowseek_private.is_portal_admin()` is true.
- Trial-redemption inserts are never granted to browser roles. A confirmed Supabase email is matched by database logic against an active domain or exact-email offer.
- There is intentionally **no portal sign-up button**. A normal Chowseek user cannot promote themselves to portal admin.

## One-time admin bootstrap

Choose the Supabase Auth account that should administer the portal. It must have a password. Then, from the Supabase SQL Editor, add that existing user to the private allowlist:

```sql
insert into chowseek_private.portal_admins (user_id)
select id
from auth.users
where lower(email) = lower('YOUR_ADMIN_EMAIL@example.com')
on conflict (user_id) do nothing;
```

If the account previously used only Chowseek magic links, use **Set or reset admin password** on the portal. Add the deployed GitHub Pages URL to **Authentication → URL Configuration → Redirect URLs** first. A typical project-pages pattern is `https://YOUR_GITHUB_USERNAME.github.io/YOUR_REPOSITORY/**`.

## GitHub Pages

The portal has no build step. Publish this `portal/` directory as the Pages site root, or copy its three files into a repository's `docs/` directory and configure Pages to deploy `docs/` from the desired branch.

The Supabase client import is pinned to `@supabase/supabase-js@2.95.0` through `esm.sh`.

## Trial behavior

A domain offer such as `school.edu` applies to confirmed users whose email domain is exactly `school.edu`. An exact-email offer applies only to that full address. The first eligible claim creates a redemption ending one calendar month later. Each Supabase user can redeem one organization trial total. Pausing or expiring an offer stops new claims but does not shorten already-started trials.

## Recommended Supabase Auth hardening

Supabase's security advisor currently reports that leaked-password protection is disabled. Enable **Authentication → Password Security → Leaked password protection** before using the portal with a production administrator password.
