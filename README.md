# Deriv Trading Bot

A self-hosted, visual trading-bot builder on the Deriv WebSocket API. Drag-and-drop
strategy building with Blockly, an interactive SmartCharts chart, automated strategy
execution, and dashboard/tutorials.

> **Note:** Unlike the other templates in this repo (Rise/Fall, Accumulators, Digits)
> which are **Next.js** apps, the bot is a **[Rsbuild](https://rsbuild.dev) + React
> Router** single-page app. The commands, build output, and environment variables
> below differ accordingly.

## Prerequisites

- Node.js 22 or later
- PostgreSQL 14 or later
- An SMTP relay for verification and password-recovery email

## Step 1: Register Your App ID

1. Navigate to [App Registration](https://developers.deriv.com/dashboard/) and register a new application.
2. Set the **Redirect URI** to the URL where you will host this app (e.g. `http://localhost:4003` for local development).
3. Copy the **App ID** shown after registration — you will need it in the next step.

## Step 2: Configure `.env`

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

```env
# Required: PostgreSQL connection for authentication, membership, sessions, and audit records.
DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/tradinghub_auth
APP_ORIGIN=http://localhost:4003

# Configure an authenticated SMTP relay. Account verification and recovery fail closed without it.
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASSWORD=
MAIL_FROM=

# One-time, out-of-band first-administrator setup secret (32+ random characters).
INITIAL_ADMIN_SETUP_TOKEN=

# Public Deriv app id — drives member-initiated OAuth and WebSocket connections.
NEXT_PUBLIC_DERIV_APP_ID=your_app_id_here

# Optional: environment + affiliate attribution.
NEXT_PUBLIC_DERIV_ENV=production
NEXT_PUBLIC_DERIV_REFERRAL_LINK=your_referral_link_here

# Optional Google Drive Picker integration (restrict the API key by origin/API).
GD_CLIENT_ID=
GD_APP_ID=
GD_API_KEY=
```

| Variable | Description |
|---|---|
| `NEXT_PUBLIC_DERIV_APP_ID` | Deriv app id issued for your registered app. Drives OAuth login/sign-up and WebSocket connections. Without it, Log in / Sign up stay disabled. |
| `NEXT_PUBLIC_DERIV_ENV` | `production` for live Deriv endpoints; `preview` (or `staging`) for staging. Read by both the bot's URL resolver and `@deriv/core` for OAuth. |
| `NEXT_PUBLIC_DERIV_REFERRAL_LINK` | Affiliate referral link — appended as `affiliate_token` / `utm_campaign` on OAuth (optional). |
| `DATABASE_URL` | Private PostgreSQL connection string. Use the provider's private network and TLS in production. |
| `APP_ORIGIN` | Exact public origin used for origin checks and email links. Must use HTTPS in production. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` | SMTP relay settings. Store these only in the host's secret manager. |
| `INITIAL_ADMIN_SETUP_TOKEN` | One-time first-admin setup secret. Generate outside the codebase and remove after setup. |
| `GD_CLIENT_ID`, `GD_APP_ID`, `GD_API_KEY` | Optional Google Drive Picker settings. The browser API key must be restricted by origin and API. |

Only explicitly public `NEXT_PUBLIC_*` and Google Picker settings are injected at
build time. `DATABASE_URL`, SMTP credentials, and the admin setup secret remain
server-side and are never passed to Rsbuild's `source.define`.

## Branding (`brand.config.json`)

The App Builder also writes branding into `brand.config.json`. Relevant `platform` keys:

| Key | Description |
|---|---|
| `platform.name` | In-app display name (header, tab title, favicon). Set in App Builder Customise. Overridden by `NEXT_PUBLIC_DERIV_APP_NAME` when that env var is set. |
| `platform.show_name` | `true` (default) shows the name next to the logo on desktop; `false` hides it |

Tab title and favicon use `NEXT_PUBLIC_DERIV_APP_NAME` when set, otherwise `platform.name` (with a generic fallback), and are not blanked when `show_name` is false. OAuth/consent registration name is separate and is not written into these fields by App Builder.

## Step 3: Local Development

```bash
npm install
npm run dev
```

Configure a local PostgreSQL database and the variables in `.env` first. The dev
command starts both the authentication API on port `4004` and the Rsbuild app on
`http://localhost:4003`. Email-based registration and recovery require a working
SMTP relay; they return an explicit service error when SMTP is not configured.

Generate a one-time administrator setup secret with a cryptographically secure
random generator, set it as `INITIAL_ADMIN_SETUP_TOKEN`, then open `/setup`.
The first administrator must still verify their email. Remove the setup secret
from the host after successful verification; setup is disabled once an admin
record exists. Do not paste the secret into source files, commits, chat, or logs.

## Step 4: Build for Production

```bash
npm run build
npm start
```

The production server serves the build and enforces session authorization before
serving private application routes. **Do not deploy `dist/` to a static host**:
static-only hosting cannot enforce the server-side page and API access controls.
Use a Node host with PostgreSQL, HTTPS, and secret environment variables; a
Render blueprint is provided in `render.yaml`.

Production requires `NODE_ENV=production`, HTTPS `APP_ORIGIN`, `DATABASE_URL`,
SMTP settings, and a valid first-admin setup secret on the initial deployment.
The server uses Secure, HttpOnly, SameSite cookies, database-backed sessions,
CSRF/origin checks, and server-side role checks. Set the repository to private
in GitHub separately; repository visibility is not controlled by this app.

## Authentication tests

```bash
npm run test:auth
npm run type-check
npm run build
```

The authentication integration suite uses an in-memory PostgreSQL-compatible
test database and a fake email transport. It covers unauthenticated route/API
denial, email verification, approval and registration modes, invitation reuse,
admin authorization, session expiry/revocation, password recovery, and login
rate limiting. Configure a real PostgreSQL database and SMTP relay separately
before deployment.

## Existing optional integrations

Saving/loading strategies to Google Drive stays disabled unless `GD_CLIENT_ID`,
`GD_APP_ID`, and `GD_API_KEY` are all set. These are browser integration
identifiers, not administrator or Deriv account credentials; restrict the Google
API key to the deployed origin and required APIs.

1. **Get the credentials** — follow Google's [Picker set-up guide](https://developers.google.com/workspace/drive/picker/guides/web-picker#set-up-environment):
   enable the **Google Picker API** + **Drive API**, then create an **OAuth 2.0
   Client ID** (Web application) and an **API key**. Use the project number as `GD_APP_ID`.
2. **Authorize your domain** — add your deployed URL (e.g. `https://your-app.vercel.app`)
   to the OAuth client's **Authorized JavaScript origins** (exact origin; no wildcards).
3. **Set them in your host env — not in source** — add the three vars to your Node
   host's environment settings. Don't commit them to the repo.
4. **Rebuild** — they're baked in at build time (`source.define`), so trigger a new build/deploy.

> Deploying via Deriv App Builder? Open your app in **Edit** mode and enter these
> three values — App Builder injects them into your host environment for you
> (never into the app source).

## Branding & White-labeling

Branding (logo, primary color, fonts, app name) is driven by **`brand.config.json`**,
not Next.js config:

- **Colors / fonts / app name** — edit `brand.config.json`, then run
  `npm run generate:brand-css` to bake the values into the theme CSS variables. This
  runs automatically on `npm install`, `npm run dev`, and `npm run build`.
- **Logo** — drop a `public/logo.<png|jpg|jpeg|webp>` to set the header logo; it is also
  used as the favicon. Without it, a letter badge (the app name's first letter) is shown.
- **Theme** — a light/dark toggle lives in the header; the chart re-themes with it.

When assembled by the App Builder, these are configured for you (logo upload, color,
font, and app name are injected at deploy time).
