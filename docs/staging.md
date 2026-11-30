# Hosted staging

Run staging with its own PostgreSQL 18 database, Auth0 application, credentials,
and synthetic test records. Use the same build for the React frontend and Flask
API at one HTTPS origin. Keep development data and production credentials out
of staging.

## Build and initialize

The repository Dockerfile builds React, installs the pinned Python dependencies,
and runs Waitress. The image sets `CARDFIGHT_FRONTEND_DIST` to the built files.
The hosted app serves those files and SPA deep links alongside `/api/*`,
`/auth/*` and `/join`. Leave `VITE_CARDFIGHT_API_URL` unset so browser requests
use the same origin. The platform must send requests to the configured
`PORT` and preserve the public `Host` header.

Build from a reviewed commit and record its SHA and the image digest, if the
host exposes it. To check the build locally, run `docker build -t cardfight-stage .`
from the repository root. Use manual staging deploys while testing.

Before deploying, initialize a new staging database from the same commit. Set
`DATABASE_URL` to the direct staging connection in a dedicated terminal. Use
certificate and hostname verification (`sslmode=verify-full`) and the
appropriate CA trust when connecting over the public network. Run these commands
with the project's Python environment active.

```sh
python -m deploy.container python -m backend.postgres upgrade
python -m deploy.container python -m backend.postgres status --require-current
```

The wrapper requires an explicit hosted PostgreSQL URL in the environment.
The web service checks the configured PostgreSQL schema before serving.
[PostgreSQL setup](database-migrations.md#initialize-postgresql)

## Configure the HTTPS origin and identity

Use a separate Auth0 Regular Web Application configured for staging. If the
public URL is `https://cardfight-staging.example.com`, register the exact
callback `https://cardfight-staging.example.com/auth/callback` and web origin
`https://cardfight-staging.example.com`. Use the actual generated HTTPS
hostname if the platform supplies one. Use a lowercase hostname and omit the
default HTTPS port.

Set these variables at runtime in the hosting dashboard.

| Variable | Staging value |
| --- | --- |
| `DATABASE_URL` | Staging PostgreSQL URL from the hosting platform. The container accepts `postgres://`, `postgresql://`, and `postgresql+psycopg://`. |
| `CARDFIGHT_AUTH_MODE` | `oidc` |
| `CARDFIGHT_AUTH_PUBLIC_ORIGIN` | Exact public HTTPS origin without a trailing slash. The container defaults to Render's generated HTTPS origin on Render. |
| `CARDFIGHT_AUTH_ISSUER` | Exact staging Auth0 issuer, including its trailing slash |
| `CARDFIGHT_AUTH_CLIENT_ID`, `CARDFIGHT_AUTH_CLIENT_SECRET` | Staging Auth0 application credentials |
| `CARDFIGHT_AUTH_TRANSACTION_KEY`, `CARDFIGHT_AUTH_RESTORE_EPOCH` | Fresh Fernet key and random restore generation for staging |
| `CARDFIGHT_AUTH_ADMISSION_HOLD` | `true` for the initial deploy |

Configure and verify the Google connection, email code delivery, and
administrator MFA in the staging tenant. Generate the runtime secrets on the
operator's machine and save them in the host's secret settings.
[Authentication setup](authentication-setup.md)

## Short rehearsal on Render

Render offers a free web service with a public HTTPS `onrender.com` URL and
managed PostgreSQL 18. The free database has 1 GB of storage and expires after
30 days. It has no managed backups. The free web service sleeps after 15
minutes of inactivity and may take about a minute to wake. The lowest paid
web and database compute plans total about $13 per month, before any storage
or usage charges. Check the selected plans and current limits when creating
the resources. [Render free limits](https://render.com/docs/free)
[Pricing](https://render.com/pricing)

1. Use the public Cardfight repository URL and select the reviewed staging
   branch in **New → Blueprint**. The [staging blueprint](../render.yaml)
   defines a Free Docker web service and a Free PostgreSQL 18 database in Ohio.
   It turns off automatic web deploys, uses the database's **internal** URL, and
   blocks public database connections. Enter the requested staging-only Auth0
   values in Render. The blueprint generates the Fernet key and restore
   generation. Set the Auth0 callback and web origin
   to the generated web service URL once Render assigns it.
   [Render Blueprints](https://render.com/docs/infrastructure-as-code)
2. To initialize the empty database over Render's private network, temporarily
   set the staging service's `dockerCommand` in the Blueprint to the command
   below and sync that change. A Free web service has no pre-deploy command or
   shell access. Check the deployment log for `"status": "current"` and
   `"revision": "0001_postgresql"`. The operator command exits after the
   upgrade, so Render can report an early exit before the web service binds
   its port.

   ```sh
   python -m deploy.container python -m backend.postgres upgrade
   ```

   [Render Blueprint Docker commands](https://render.com/docs/blueprint-spec#docker)
   [Render deploy lifecycle](https://render.com/docs/deploys)
3. Restore `dockerCommand: python -m deploy.container` and sync the Blueprint.
   Confirm Render starts a new deploy of the reviewed commit, or deploy it
   manually if needed. The Blueprint uses `/api/ready` to check that the
   service can read the staging schema. Keep verification evidence outside the
   disposable service and database.
   [Render health checks](https://render.com/docs/health-checks)

## Verify the public service

With admission held, use the public HTTPS URL and a fresh browser profile.

- Check `/api/health` and `/api/ready` return 200. Liveness reports the
  application is running. Readiness also checks the configured database and
  its revision.
- Open `/decks` directly and reload. The SPA should load the sign-in gate.
  `/api/auth/session` should report OIDC and an unauthenticated account.
  Anonymous `/api/decks` should return 401, and a missing `/api/*` route must
  never return the SPA document.
- Check that the proxy preserves the canonical host and that its logs omit auth
  and invitation query strings, cookies, and request bodies. Confirm the
  trusted client-IP policy and sign-in throttle behind the proxy before opening
  admission.
- [Issue and verify a staging invitation](#issue-and-verify-a-staging-invitation).
  For the wider smoke test, invite a second test identity and use email code
  in a separate browser profile. Confirm the hosted session cookie flags,
  first-play flow, isolation of records and analytics in both directions,
  rejection of foreign IDs, and logout and account-switch behavior.

Record the commit and image identity, date, endpoint statuses, provider flows,
and isolation results. Keep tokens, invitation URLs, and test records out of
shared evidence. [Staging auth checks](authentication-setup.md#staging-verification-before-release)

Before inviting beta players, use separate production resources and verify the
production deployment and rollback, scheduled PostgreSQL backups with a restore
rehearsal, health monitoring and support ownership. Promote a tested immutable
build through an explicit production gate.
[Deployment issue #57](https://github.com/Trevasaures/cardfight/issues/57)

## Issue and verify a staging invitation

Deploy the commit under test and confirm `/api/ready` returns 200 before
rehearsing. The existing PostgreSQL schema supports invitation hardening.
The operator command adds an invitation with a token hash and expiration. The
first successful sign-in with the matching verified email creates a staging
member, links their provider identity, and consumes the invitation together.

1. Open **cardfight-staging-db → Info → Networking**. Temporarily allow only
   the workstation's public IP (`/32` for IPv4 or `/128` for IPv6). Copy the
   **External Database URL** from this database's **Connect** menu. In the
   staging web service's **Environment** page, copy the current value of
   `CARDFIGHT_AUTH_RESTORE_EPOCH` for the prompt below.
   [Render database access controls](https://render.com/docs/postgresql-creating-connecting#restricting-external-access)
2. From the checkout in a dedicated, private PowerShell terminal, run the
   following. The issuer, client values, and key in this block are temporary
   settings for the local operator process. Issuing an invite makes no Auth0
   call, so only the public origin and restore epoch need to match the live
   service. Keep the URL printed by the command private. Render deploy logs
   and CI output are unsuitable for running this command.

   ```powershell
   function Read-StagingSecret($Prompt) {
       $secret = Read-Host $Prompt -AsSecureString
       [pscredential]::new('staging', $secret).GetNetworkCredential().Password
   }

   $python = (Resolve-Path .\.venv\Scripts\python.exe -ErrorAction Stop).Path
   $env:PYTHON_DOTENV_DISABLED = '1'
   $env:DATABASE_URL = Read-StagingSecret 'Render staging External Database URL'
   $target = $null
   if (-not [Uri]::TryCreate($env:DATABASE_URL, [UriKind]::Absolute, [ref]$target) -or
       $target.Scheme -notin @('postgres', 'postgresql') -or
       $target.Host -notlike '*.render.com' -or
       $target.AbsolutePath -notmatch '^/cardfight_staging(?:_[a-z0-9]+)?$' -or
       $target.Query -or $target.Fragment) {
       throw 'Use the unmodified External Database URL from cardfight-staging-db.'
   }
   $env:DATABASE_URL = $env:DATABASE_URL -replace '^postgres(?:ql)?://', 'postgresql+psycopg://'
   $env:PGSSLMODE = 'verify-full'
   $env:PGSSLROOTCERT = & $python -m certifi
   if ($LASTEXITCODE -ne 0) { throw 'Could not load the TLS trust bundle.' }
   $env:CARDFIGHT_AUTH_MODE = 'oidc'
   $env:CARDFIGHT_AUTH_PUBLIC_ORIGIN = Read-Host 'Staging HTTPS origin'
   $env:CARDFIGHT_AUTH_RESTORE_EPOCH = Read-StagingSecret 'Staging CARDFIGHT_AUTH_RESTORE_EPOCH'
   $env:CARDFIGHT_AUTH_ADMISSION_HOLD = 'true'
   $env:CARDFIGHT_AUTH_ISSUER = 'https://operator.invalid/'
   $env:CARDFIGHT_AUTH_CLIENT_ID = 'operator-only'
   $env:CARDFIGHT_AUTH_CLIENT_SECRET = 'operator-only'
   $env:CARDFIGHT_AUTH_TRANSACTION_KEY = & $python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())'
   if ($LASTEXITCODE -ne 0) { throw 'Could not generate operator settings.' }

   & $python -m backend.postgres status --require-current
   if ($LASTEXITCODE -ne 0) { throw 'The selected staging database is unavailable or its schema is out of date.' }
   $email = Read-Host 'Verified Google email to invite'
   & $python -m backend.auth_admin invite --email $email --days 1
   if ($LASTEXITCODE -ne 0) { throw 'The invite command failed. Review its output before retrying.' }
   ```

   If the CLI reports a live invitation, use your privately retained URL or
   run the same `invite` command with `--replace`. Replacement invalidates the
   previous active link and prints one new URL. Revoke an unused invitation
   by UUID with `revoke-invitation --invitation INVITATION_UUID`. Deliver the
   current link privately. [Operator invitation rules](authentication-setup.md#create-admission-records-explicitly)

3. Remove the temporary IP allowlist entry, including if the command fails.
   On **cardfight-staging → Environment**, select **Edit** and set
   `CARDFIGHT_AUTH_ADMISSION_HOLD` to `false`. At the bottom of the
   **Environment Variables** list, open the arrow next to **Save only**.
   Select **Save and deploy**, then click the main button to apply it. Once
   the deploy is Live, check in a signed-out browser that
   `/api/auth/session` reports `access.reason` as `auth_required`. If it still
   reports `admission_hold`, check the saved value and the Deploys page before
   retrying the invite. A Blueprint sync can reapply the default hold.
   [Render environment settings](https://render.com/docs/configure-environment-variables)
4. Use two clean browser profiles with separate test identities. Try the
   replaced and revoked links with the intended account before accepting a
   fresh invite. Both should show **This beta is invite-only** after sign-in.
   Try the valid link with the other account. It should show the same denial
   and leave the fresh invite available.
5. Open the current link and complete Google sign-in with the intended account
   in the same browser profile. Verify `authenticated: true`,
   `access.workspace: true`, and `account.role: member` in `/api/auth/session`.
   The other profile should receive 401 at `/api/decks` and fail to enter via
   `/sign-in` or with the used link. After signing out, the admitted player
   should be able to use `/sign-in` and retain the same account ID. The
   PostgreSQL regression suite also verifies expiry and concurrent redemption.
6. Restore `CARDFIGHT_AUTH_ADMISSION_HOLD=true` and deploy after the rehearsal.
   Close the private terminal. Record the deployed commit, date, results, and
   audit event categories or counts. Keep links, email addresses, tokens, and
   session details out of shared evidence. Confirm access logs omit invitation
   and callback query strings before sharing them.

### Manage staging access

The address entered at **Verified Google email to invite** is the address the
recipient must choose in Google. If you need to confirm it, use the
`invitation_id` from the invite command's output in a private, read-only query
against Render staging PostgreSQL. The result includes the recipient's email.

```sql
SELECT recipient_email, expires_at, consumed_at, revoked_at
FROM public.auth_invitation
WHERE id = 'INVITATION_UUID';
```

Use the same staging-only operator configuration for account management. Get
your staging `account.id` from `/api/auth/session` after signing in. To grant
that member the Cardfight administrator role, run the command below and sign
in again. Role changes revoke the account's active sessions.

```powershell
& $python -m backend.auth_admin set-role --account ACCOUNT_UUID --role admin
```

The operator CLI also issues and revokes invites, suspends accounts, and
revokes sessions. Catalog writes in the browser require recent MFA.
[Account and invitation commands](authentication-setup.md#create-admission-records-explicitly)

### Diagnose an invite-only denial

Open the original invitation and finish Google sign-in in the same browser
window. If Cardfight returns **This beta is invite-only**, open
`/api/auth/session` in another tab in that same window. Use just `generation`
from the response and `invitation_id` from issuance. Run this against the
Render staging database in a private SQL console. Keep the result private.

```sql
BEGIN READ ONLY;
SELECT i.recipient_email,
       i.expires_at > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AS unexpired,
       i.consumed_at IS NOT NULL AS used,
       i.revoked_at IS NOT NULL AS revoked,
       s.public_id IS NOT NULL AS browser_found,
       COALESCE(s.invitation_hash = i.token_hash, false) AS correct_link_in_browser,
       s.restore_epoch = i.restore_epoch AS invite_matches_current_epoch
FROM public.auth_invitation AS i
LEFT JOIN public.auth_session AS s ON s.public_id = 'BROWSER_GENERATION'
WHERE i.id = 'INVITATION_UUID';
COMMIT;
```

Compare the recipient with the account Google displayed, including any dots or
`+` suffix. A false `correct_link_in_browser` means this browser session lacks
the matching invite. Reopen the original link and retry promptly in that
window. If `invite_matches_current_epoch` is false, verify the staging web
service's restore epoch before replacing the invite. If the invite matches the
browser, is valid, and the recipient is correct, check **Email Verified** on
the Google user record in Auth0.
