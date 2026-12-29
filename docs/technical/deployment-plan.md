# Deployment plan

## Environments

- Development: local Next.js app and local or disposable Supabase project.
- Preview: Vercel preview deployments (one per pull request), backed by the `moviecal-ci-dev` Supabase project — never production.
- Production: Vercel hosting and Supabase project.

## Web addresses

Production answers at two addresses:

- `https://moviecal.pelvicsorcerer.com`: the address to give people. It is a DNS-only CNAME in the Cloudflare `pelvicsorcerer.com` zone, pointing at the value shown for the domain in the Vercel project.
- `https://moviecal-nine.vercel.app`: keep it serving, with no redirect. iOS builds made before MOV-587 call it, existing calendar subscriptions point at it, and the post-deploy smoke test runs against it.

The iOS app's Release build calls the first address (`MOVIECAL_API_BASE_URL`).

The site builds its links from the address of the request, so neither needs an environment variable. The exception is links people keep or send on (the calendar subscription and list invites): a request on the old address gets them on the first one (`toShareableOrigin` in `src/lib/request-origin.ts`). Sign-in cookies belong to one address, so signing in on one does not sign you in on the other.

The production Supabase project's **Site URL** is the first address, and its redirect URLs include both. Adding or changing an address means adding the four redirect URLs below for it and updating the home page and privacy links on Google's Branding page. Calendar subscriptions never move by themselves, so an address that has served one must keep working.

## Environment variables

Use `.env.example` as the canonical placeholder list. Replace placeholders with disposable/dev-only values in `.env.local` for local work, and set the same variable names in the Vercel project for hosted runtime. Do not commit `.env.local`, screenshots of secrets, or copied dashboard values.

| Variable | Local `.env.local` | Vercel project env | Purpose |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | required | required (preview-scoped value points at `moviecal-ci-dev`, production-scoped value points at the production project) | browser-safe Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | required | required (preview-scoped value points at `moviecal-ci-dev`, production-scoped value points at the production project) | browser-safe Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | required | required (preview-scoped value points at `moviecal-ci-dev`, production-scoped value points at the production project) | server-only Supabase access for protected data and token/feed operations |
| `TMDB_API_KEY` | required | required | server-only TMDb search and refresh access |
| `AMC_API_KEY` | optional | optional | server-only AMC showtimes; the Showtimes button is hidden without this or `API_CINEMA_KEY`. A new or changed value applies from the next deployment |
| `API_CINEMA_KEY` | optional | optional | server-only showtimes of theaters other than AMC, from API Cinéma. Preview and production share one weekly limit of 100 requests |
| `APPLE_SIGN_IN_PRIVATE_KEY` | optional | optional, production only | server-only key that revokes Apple access when an account is deleted; see [Revoking Apple access](#revoking-apple-access-when-an-account-is-deleted) |
| `APPLE_PUSH_PRIVATE_KEY` | leave empty | optional, production only | server-only key that sends notifications to the iPhone app; see [Notifications in the iPhone app](#notifications-in-the-iphone-app) |
| `APPLE_PUSH_KEY_ID` | leave empty | optional, production only | the ID of that key at Apple, 10 characters. Not a secret |
| `CRON_SECRET` | required | required | protects `/api/cron/refresh-releases` and `/api/cron/refresh-theaters`, and authorizes Vercel Cron |

Notes:

- No separate application origin variable is required today; the calendar settings page builds subscription URLs from the incoming request host/protocol headers.
- Supabase itself is the system of record for database schema, RLS, and disposable auth users. Those are configured in the Supabase project, not committed as app secrets in the repository.
- **Preview deployments must never point at the production Supabase project.** The three Supabase-related Vercel env vars each carry a Preview-target value pointing at `moviecal-ci-dev` (ref `utaxvnghaqungrvrqnbc`, the same project already used for CI per `docs/operators/supabase-ci-secret-recovery.md`) that is distinct from the Production-target value. When adding or rotating any of these three variables, always set both a Production-scoped and a Preview-scoped value — never one shared value applied to both targets.

## Deployment steps

1. Copy `.env.example` to `.env.local` and replace every placeholder with disposable or dev-only values before local auth, search, watchlist, calendar, or cron testing.
2. Run `npm run build` locally against those disposable/dev-only values so the runtime env contract is validated before deploy.
3. Create or reuse a Supabase project for the target environment.
4. Apply the database schema and RLS migrations to that Supabase project.
5. Create at least one disposable email/password user in Supabase Auth so you can exercise authenticated flows after deploy.
6. Create a Vercel project linked to this GitHub repository.
7. Add `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TMDB_API_KEY`, and `CRON_SECRET` to the Vercel project for the environments you plan to deploy.
8. Deploy the Next.js app to Vercel.
9. Keep the repo's `vercel.json` cron entry in place so Vercel schedules `GET /api/cron/refresh-releases` at `0 5 * * *` (05:00 UTC daily) and `GET /api/cron/refresh-theaters` at `0 6 * * *`. The file also turns off automatic deployments for `agent/ios/**` branches; see `docs/operators/branch-and-ci-conventions.md` §iPhone-only branches. Every other branch gets a preview, and `master` deploys to production.
10. Confirm `CRON_SECRET` is present in Vercel so Vercel Cron automatically sends `Authorization: Bearer <CRON_SECRET>` to the refresh route.
11. Keep the fallback `x-cron-secret` header documented only for trusted non-Vercel server-side callers when needed; do not normalize it as a public/manual browser workflow.
12. Run the post-deploy smoke checks below.

## Turning on Sign in with Apple

The website shows **Continue with Apple** by itself once the Supabase project is set up, with no deploy or new environment variable. Apple's return address is registered only for the production project, so previews cannot complete a real Apple sign-in.

In the production Supabase project's Authentication settings, finish with the provider so the button only appears when the rest is ready:

1. URL Configuration: add `https://moviecal.pelvicsorcerer.com/auth/apple/callback` and `https://moviecal-nine.vercel.app/auth/apple/callback` to the redirect URLs.
2. Sign-in settings: turn **on** "Allow manual linking". "Allow new users to sign up" can be on or off: when it is on, people new to moviecal can join with Apple; when it is off, only existing accounts can use Apple.
3. Apple provider: set the client ID to the Services ID `com.pelvicsorcerer.moviecal.web`, set the secret key to a client secret generated from the Apple `.p8` key file, and enable it.

The client secret is a signed token that Apple limits to six months. Generate it on your own machine or in the browser-only generator in [Supabase's Apple guide](https://supabase.com/docs/guides/auth/social-login/auth-apple) (use Chrome or Firefox; it does not work in Safari), and never paste the `.p8` file or the secret into a chat, issue or pull request. Set a reminder to replace it: when it expires, Apple sign-in fails and email sign-in keeps working.

The iOS app signs in with an Apple identity token issued to its bundle ID, so the Apple provider's Client IDs must be `com.pelvicsorcerer.moviecal.web,com.pelvicsorcerer.moviecal`. Keep the Services ID first: Supabase uses the first entry for the website. The app needs no client secret.

To turn Apple sign-in off, disable the provider. If the public hostname changes, add its callback URL in step 1 and register the new domain on the Services ID.

### Revoking Apple access when an account is deleted

Deleting an account also ends moviecal's access to the person's Apple Account, once the server has the `.p8` key (key ID `X35MLCNDCW`). Until then accounts are still deleted, and people are told how to remove the access themselves.

1. In the Vercel project's environment variables, add `APPLE_SIGN_IN_PRIVATE_KEY` for **Production** only, marked Sensitive, with the whole contents of the `.p8` file. Never paste the key into a chat, issue, pull request or terminal.
2. Redeploy. The new value applies from that deployment.

The BEGIN and END lines and the line breaks may be missing or written as `\n`; the server copes. If the logs say the key "could not be read as an Apple key", copy it again. The key does not expire, unlike the client secret above. If it is ever replaced at Apple, change the key ID in `src/lib/auth/apple-tokens.ts` too.

## Notifications in the iPhone app

The server sends notifications about movie plans and tonight's vote straight to Apple, once it has a push key. Until then it sends none, says so once in the log, and everything else works.

1. On [Apple's keys page](https://developer.apple.com/account/resources/authkeys/list), make a key with Apple Push Notifications service (APNs) turned on, for the **Production** environment only and for `com.pelvicsorcerer.moviecal` only. Apple lets you download the `.p8` file once.
2. In the Vercel project's environment variables, for **Production** only, add `APPLE_PUSH_PRIVATE_KEY`, marked Sensitive, with the whole contents of the file, and `APPLE_PUSH_KEY_ID` with the key's ID. Never paste the key into a chat, issue, pull request or terminal. Previews get neither.
3. Redeploy. The new values apply from that deployment.

As with the key above, lost line breaks don't matter, and "could not be read as an Apple key" in the logs means to copy it again. The key does not expire.

To replace it, make a new key at Apple, change both values in Vercel, redeploy, and only then revoke the old one. A `403` under "Apple refused some notifications" in the logs means that the key was revoked, or that the key and its ID don't belong together. No phone is forgotten because of that.

## Turning on Sign in with Google

The website shows **Continue with Google** by itself once the Google provider is on in the Supabase project, with no deploy or new environment variable. The two optional variables below only change the route it takes. Previews cannot complete a real Google sign-in.

1. Google Cloud console, in a project for moviecal: set up the Google Auth Platform with an **External** audience, only the `openid`, `email` and `profile` scopes, and publish the app to production. While it is in testing, only listed test users can sign in. On 2026-12-24 **Publish app** stayed greyed out with a home page set on the Branding page and no privacy policy link (MOV-563).
2. Create an OAuth client of type **Web application** with the redirect URI `https://qcolvrlqdsmitdsrlhsk.supabase.co/auth/v1/callback`.
3. Production Supabase project, Authentication → URL Configuration: add `https://moviecal.pelvicsorcerer.com/auth/google/callback` and `https://moviecal-nine.vercel.app/auth/google/callback` to the redirect URLs. "Allow manual linking" must be on, as for Apple.
4. Google provider: enter the client ID and client secret, leave "Skip nonce checks" off, and enable it last. Never paste the secret into a chat, issue or pull request.

Until Google verifies the app's branding, its page names the domain it returns to instead of moviecal: the Supabase address, or this site after the steps below. Branding verification needs a home page on a domain we own and a privacy policy.

### Naming this site on Google's page

1. Google Cloud, the same web client: **add** `https://<site host>/auth/google/callback` to the authorized redirect URIs, once for **each** host that serves the site (`moviecal.pelvicsorcerer.com` and `moviecal-nine.vercel.app`). A host left out fails with `redirect_uri_mismatch`. Keep the Supabase one, which is the way back.
2. Still on that client, create a second client secret. Leave the first in place: Supabase uses it.
3. Vercel Production: set `GOOGLE_CLIENT_ID` (the ID Supabase has) and `GOOGLE_CLIENT_SECRET` (the second secret), then redeploy.
4. Check with a real sign-in that Google's page names the site.

Removing either variable and redeploying returns Google sign-in to the route through Supabase.

### Google in the iOS app

1. Google Cloud, the same project as the website's client: create an OAuth client of type **iOS** with the bundle ID `com.pelvicsorcerer.moviecal`, the team ID `6KP4VA8F3S`, and, once the app is on the App Store, its App Store ID. It has no secret.
2. Put the part of its client ID before `.apps.googleusercontent.com` in the `MOVIECAL_GOOGLE_IOS_CLIENT` build setting, for Debug and Release. It is public.

`MOVIECAL_GOOGLE_WEB_CLIENT` is the website's client, the same one as in Supabase and `GOOGLE_CLIENT_ID`. If that client is ever replaced, change it here too and ship a new build; until people update, keep the old ID in Supabase's client IDs.

To turn Google sign-in off, disable the provider. If the public hostname changes, add its callback URL in step 3 above and, while these variables are set, on the Google client.

## Turning on new accounts

The website shows **Create an account** by itself once the Supabase project allows new sign-ups, with no deploy or new environment variable. In the production project's Authentication settings, turn sign-ups on last:

1. Set up a custom email sender (SMTP). Supabase's built-in one only delivers to the project's own team, and the site cannot detect that, so new people would wait for an email that never comes.
2. URL Configuration: add `https://moviecal.pelvicsorcerer.com/auth/sign-up/confirm**` and `https://moviecal-nine.vercel.app/auth/sign-up/confirm**` to the redirect URLs. The `**` is needed because the link carries the page to return to.
3. Email provider: keep "Confirm email" **on**. With it off, the site hides email sign-up. Keep the minimum password length at 8 or lower, which is what the page asks for. Keep the option that requires the current password to change it (`update_password_require_current_password`) **off**, because someone new has no password they know yet.
4. Emails: in the "Confirm sign up" template, make the link `{{ .RedirectTo }}&token_hash={{ .TokenHash }}` instead of `{{ .ConfirmationURL }}`. **Do this before turning sign-ups on.** With the old link, nobody can choose a password.
5. Turn on "Allow new users to sign up".

To close new accounts, turn that setting off. Existing accounts keep working.

## Turning on password reset

The website shows **Forgot your password?** only when `PASSWORD_RESET_EMAILS` is `on`, because it cannot read the Supabase email template. In the production project, in this order:

1. Set up a custom email sender (SMTP).
2. Authentication → URL Configuration: add `https://moviecal.pelvicsorcerer.com/auth/reset-password/confirm**` and `https://moviecal-nine.vercel.app/auth/reset-password/confirm**` to the redirect URLs.
3. Authentication → Emails: in the "Reset password" template, make the link `{{ .RedirectTo }}&token_hash={{ .TokenHash }}` instead of `{{ .ConfirmationURL }}`. Do this **before turning sign-ups on**, whether or not the site's link is showing: anyone can ask Supabase for this email, and the default link confirms an unconfirmed address without changing its password.
4. In Vercel, set `PASSWORD_RESET_EMAILS` to `on` for Production and redeploy.

People who joined with Apple and hid their email only receive it once the sending domain is registered with Apple's private email relay.

After step 3, "Send password recovery" in the Supabase dashboard produces a link that does not work; use the website's page.

## Post-deploy smoke checks

CI's `smoke-post-deploy` lane runs against `SMOKE_URL=https://moviecal-nine.vercel.app`. This hostname was chosen because Vercel Deployment Protection on this project is scoped `all_except_custom_domains`: every other `*.vercel.app` host on the project 302s to a Vercel login page that an unauthenticated CI runner can't pass, and the project had no custom domain when it was chosen. The custom domain added later (see [Web addresses](#web-addresses)) is also exempt. A Protection Bypass for Automation token was rejected: an extra long-lived secret for no additional coverage over an exempt hostname.

Run these checks against the deployed environment using disposable/dev-only credentials:

1. Open `/` and confirm the home page renders without server errors.
2. Open `/sign-in` and confirm the form renders normally.
3. Sign in with a disposable Supabase user and confirm you land on `/watchlist`.
4. Open `/search?q=matrix` and confirm the page can render TMDb-backed results instead of a server error.
5. Add a movie from search, then confirm `/watchlist` shows the saved movie.
6. Open `/settings/calendar` and confirm the page shows a private subscription URL.
7. Open that subscription URL in a separate browser session and confirm the response is `text/calendar`.
8. Change the token in the feed URL to a bogus value and confirm the response is `404`.
9. Request `/api/cron/refresh-releases` without auth and confirm it returns `401`.
10. Confirm a scheduled Vercel Cron invocation reaches `/api/cron/refresh-releases` with bearer auth and no longer fails as unauthorized once `CRON_SECRET` is configured.

## Security notes

- Keep credentials out of the repository.
- Keep real environment values only in local env files and hosting-provider secret stores.
- Do not paste secrets, calendar URLs, or cron headers into public PRs, issues, screenshots, CI logs, or shared shell history.
- Do not paste real calendar tokens in public issues, logs, screenshots, or PR descriptions.
- Treat calendar URLs as bearer credentials.
- Monitor logs for calendar endpoint abuse, TMDb rate limiting, and cron failures.
