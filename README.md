<p align="center">
  <img src="public/logos/zvc_logo_logomark_rgb_color.svg" alt="Zero Vision Cinema" width="180" />
</p>

<h1 align="center">Zero Vision Cinema</h1>

The website, ticketing platform, and content hub for **Zero Vision Cinema (ZVC)** —
a film screening pop-up — and its sister community, **Astoria
Horror Club (AHC)**.

The site sells screening tickets, publishes screening listings, runs a newsletter, and delivers tickets by email. It is built as a
single Next.js app with an embedded [Payload CMS](https://payloadcms.com/) admin.

---

## Table of contents

- [What this is (non-technical)](#what-this-is-non-technical)
- [How to use it (hosts / creeps)](#how-to-use-it-hosts-creeps)
- [Technical overview](#technical-overview)
- [Architecture & key flows](#architecture--key-flows)
- [How to develop](#how-to-develop)
  - [Prerequisites](#prerequisites)
  - [First-time setup](#first-time-setup)
  - [Environment variables](#environment-variables)
  - [Running locally](#running-locally)
  - [Testing checkout & the ticket-email queue locally](#testing-checkout--the-ticket-email-queue-locally)
  - [QA-ing emails without payments](#qa-ing-emails-without-payments)
  - [Project structure](#project-structure)
  - [Database & migrations](#database--migrations)
  - [Testing](#testing)
- [Deployment](#deployment)

---

## What this is (non-technical)

Zero Vision Cinema hosts movie screenings and community events. This site is where
fans:

- **Browse upcoming and past screenings** and buy tickets online.
- **Read editorials and film reviews** written by the ZVC team.
- **Follow the Astoria Horror Club**, a related community (with its own page,
  book club, and Discord).
- **Sign up for the newsletter** for upcoming screenings and cult-film picks.

When someone buys a ticket, they pay by card or a digital wallet (Apple Pay /
Google Pay), and their ticket is emailed to them automatically.

Organizers manage everything — events, prices, venues, content, and orders —
through a built-in admin dashboard, without touching code.

### Event types

The site supports three kinds of events:

| Type                          | Who                | Notes                                                                      |
| ----------------------------- | ------------------ | -------------------------------------------------------------------------- |
| **ZVC screening**             | Zero Vision Cinema | Paid ticketed film screenings. Shown on the main site.                     |
| **Astoria Horror Club (AHC)** | AHC community      | Free community events. Shown on the AHC page (kept out of search results). |
| **Astoria Horror Book Club**  | AHC community      | Free book-club events with book cover/details.                             |

---

## How to use it (hosts / creeps)

Everything is managed from the **admin dashboard at `/admin`** (e.g.
`https://zerovisioncinema.com/admin`). Sign in with your organizer account.

### Creating a screening / event

1. Go to **Events → Create New**.
2. Choose the **event type** (ZVC / AHC / Book Club).
3. Fill in the basics: name, date/time, and **Location** (venues are managed
   under **Locations**, each with a seating **capacity**).
4. **Auto-fill film details:** enter the film's **IMDb ID** and the poster,
   director, cast, runtime, rating, and synopsis are pulled in automatically
   (via OMDB). For book-club events, look up the book to pull its cover and
   details (via Open Library).
5. Set the **price** (ZVC screenings). A price of `0` marks the event as free.
6. Publish. The event appears on the site and becomes purchasable.

> **Sold out** is automatic: once tickets sold reach the venue's capacity, the
> event shows a "Sold Out" stamp and checkout is disabled. Leave capacity at `0`
> to treat an event as unlimited.

### Orders

- **Orders** (under the admin) are created automatically after a successful
  payment — they record the buyer, amount, quantity, and Stripe receipt. Orders
  are read-only.

### Content

- **Articles / Editorials** and **Reviews** are authored in the admin (rich-text)
  and appear under `/editorials/...` and `/reviews/...`.
- **Authors** manages editorial bylines.
- **Merch** holds sellable merchandise.

### Newsletter

Newsletter sign-ups (site footer and checkout opt-in) are added as **Resend**
contacts and opted in to the "This week at ZVC" topic (`lib/resend.ts`).

---

## Technical overview

A single **Next.js (App Router)** application with an embedded **Payload CMS**
admin, deployed on **Vercel**.

| Concern                  | Technology                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| Framework                | Next.js 15 (App Router, React 19)                                                         |
| CMS / admin / data layer | Payload CMS 3 (`/admin`)                                                                  |
| Database                 | Postgres (Neon / Vercel Postgres) via `@payloadcms/db-vercel-postgres`                    |
| Media storage            | Vercel Blob (`@payloadcms/storage-vercel-blob`)                                           |
| Payments                 | Stripe — PaymentIntents + Stripe Elements / Express Checkout; `@payloadcms/plugin-stripe` |
| Background jobs / queue  | Upstash QStash (durable ticket-email delivery, retries, DLQ)                              |
| Transactional email      | Resend + React Email templates (`emails/`)                                                |
| Newsletter               | Resend contacts + topics                                                                  |
| Film / book metadata     | OMDB (movies), Open Library (books)                                                       |
| Logging                  | BetterStack (Logtail)                                                                     |
| Analytics                | Vercel Analytics + Speed Insights                                                         |
| Styling                  | Tailwind CSS v4 + custom `zvc-*` design system, custom fonts                              |
| Testing                  | Vitest + Testing Library                                                                  |

**Payload collections:** `Users` (admin auth), `Media`, `Locations`, `Events`,
`Merch`, `Orders`, `Authors`, `Articles`.

---

## Architecture & key flows

### Purchase → ticket delivery

The most important flow. Price is always computed **server-side** so the client
can't influence it.

```
Ticket page (/events/[id])
  → POST /api/stripe/payment-intent      (creates/updates a PaymentIntent, server-priced)
  → Stripe Elements / Express Checkout   (card + Apple Pay / Google Pay / Link)
  → confirmPayment                        (double-charge guarded)
        │
        ▼  Stripe fires webhook
  POST /api/stripe/webhook  (payment_intent.succeeded)
     • idempotent on paymentIntentId
     • creates the Order, then bumps ticketsSold
     • enqueues the ticket email to QStash  ──►  QStash (retries + DLQ)
                                                     │
                                                     ▼
                              POST /api/tasks/send-ticket-email  (signed)
                                 • idempotent via order.ticketEmailSentAt
                                 • builds poster (blob or OMDB) + sends via Resend
                              POST /api/tasks/send-ticket-email/failure (on DLQ)
```

The email is **queued, not sent inline**, so a transient OMDB/Resend failure
can't cause a paying customer to miss their ticket — QStash retries, dead-letters,
and calls the failure endpoint (logged to BetterStack).

### Notable API routes

| Route                                         | Purpose                                                                 |
| --------------------------------------------- | ----------------------------------------------------------------------- |
| `POST /api/stripe/payment-intent`             | Create/update a server-priced PaymentIntent for the ticket page         |
| `POST /api/stripe/webhook`                    | Stripe fulfillment (`payment_intent.succeeded`) → order + enqueue email |
| `POST /api/tasks/send-ticket-email`           | QStash worker: sends the ticket email (idempotent, retried)             |
| `POST /api/tasks/send-ticket-email/failure`   | QStash dead-letter callback (alerting)                                  |
| `POST /api/tasks/send-refund-email`           | QStash worker: sends the refund email (idempotent, retried)             |
| `POST /api/refund`                            | Buyer's ticket-email link: refunds 48h+ out; inside 48h files a request |
| `POST /api/refund-requests/:id/approve`       | Admin: issue the Stripe refund (optionally void the buyer's codes)      |
| `POST /api/refund-requests/:id/decline`       | Admin: decline; queues the decline email once its wording exists        |
| `POST /api/refund-requests/for-order/:id`     | Admin: file a request for a buyer who emailed in                        |
| `POST /api/tasks/send-refund-request-email`   | QStash worker: emails us about a new refund request                     |
| `POST /api/tasks/send-due-broadcasts`         | QStash schedule (daily 9am ET): dispatches the broadcasts due that day  |
| `POST /api/tasks/send-broadcast`              | QStash worker: sends one event announcement/reminder broadcast          |
| `POST /api/tasks/post-discord`                | QStash worker: Discord weekly post (Sun 10am ET) / day-of post (noon ET) |
| `POST /api/subscribe`                         | Newsletter sign-up → Resend contact                                     |
| `POST /api/contact`                           | Contact form                                                            |
| `/api/omdb-lookup`, `/api/openlibrary-lookup` | Admin metadata auto-fill                                                |

---

## How to develop

### Prerequisites

- **Node.js 20+** (22 recommended)
- A **Postgres** database (a Neon dev branch works well)
- Accounts/keys for the integrations you intend to exercise (see
  [Environment variables](#environment-variables)). At minimum you need the
  database and Payload secret to boot the app.

### First-time setup

```bash
git clone <repo-url>
cd zero-vision-cinema
npm install
cp .env.example .env.local   # if present; otherwise create .env.local (see below)
# fill in .env.local, then:
npm run payload migrate       # apply DB migrations to your dev database
npm run dev
```

Open <http://localhost:3000> for the site and <http://localhost:3000/admin> for
the CMS.

### Environment variables

Create `.env.local` with the following. `NEXT_PUBLIC_*` values are exposed to the
browser; everything else is server-only.

**Core**
| Var | What it's for |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `PAYLOAD_SECRET` | Payload CMS encryption/JWT secret |
| `NEXT_PUBLIC_BASE_URL` | Public origin of the deployment (e.g. `http://localhost:3000` locally, `https://zerovisioncinema.com` in prod). **Must be publicly reachable in prod** — QStash calls the ticket-email worker at this URL. |

**Payments (Stripe)**
| Var | What it's for |
|---|---|
| `STRIPE_SECRET_KEY` | Stripe secret key (`sk_test_…` in dev) |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Stripe publishable key |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for the webhook (locally, the value from `stripe listen`) |

**Queue (Upstash QStash)**
| Var | What it's for |
|---|---|
| `QSTASH_TOKEN` | QStash publish token |
| `QSTASH_CURRENT_SIGNING_KEY` / `QSTASH_NEXT_SIGNING_KEY` | Verify inbound QStash requests |
| `QSTASH_URL` | **Local only** — point at the QStash dev server. Do **not** set in prod (must default to the cloud). |

**Discord (event posts)**
| Var | What it's for |
|---|---|
| `DISCORD_WEBHOOK_URL_TEST` | Webhook for the private test channel. Default target for every post (Preview + Production). |
| `DISCORD_WEBHOOK_URL` | Webhook for the real channel (Production only). Unused unless `DISCORD_POST_TO_LIVE=true`. |
| `DISCORD_POST_TO_LIVE` | Set to `true` in Production to post to the real channel. Leave unset until approved. |

Try a post in the test channel with `npm run discord:test -- --kind weekly --dry-run` (drop `--dry-run` to post; `--kind dayof`; `--at <ISO time>` to build it as of another moment).

**Email / newsletter**
| Var | What it's for |
|---|---|
| `RESEND_API_KEY` | Transactional email (Resend) |

**Media (Vercel Blob)**
| Var | What it's for |
|---|---|
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob storage |
| `VERCEL_BLOB_URL` | Public base URL for stored media (used to build poster image URLs) |

**Metadata / logging / misc**
| Var | What it's for |
|---|---|
| `OMDB_API_KEY` | Film metadata & poster fallback |
| `BETTERSTACK_SOURCE_TOKEN` | BetterStack (Logtail) source token |
| `BETTERSTACK_INGESTING_HOST` | BetterStack source ingesting host (bare host or full URL) |
| `DISCORD_INVITE_URL` | AHC Discord invite link |
| `SEERR_HOME_HOST` | Optional host rewrite for `requests.zerovisioncinema.com` |

### Running locally

```bash
npm run dev          # Next.js dev server (http://localhost:3000) + /admin
npm run dev:email    # preview the email templates with sample data (see below)
npm test             # run the test suite (Vitest)
npm run lint         # lint
npm run payload      # Payload CLI (e.g. `npm run payload migrate`)
```

### Testing checkout & the ticket-email queue locally

The full purchase flow touches Stripe **and** QStash, both of which call back into
your app — so localhost needs help receiving those callbacks.

1. **Forward Stripe webhooks** and copy the printed `whsec_…` into
   `STRIPE_WEBHOOK_SECRET`:
   ```bash
   stripe listen --forward-to localhost:3000/api/stripe/webhook
   ```
2. **Run the QStash dev server** (cloud QStash can't reach localhost). It prints a
   local `QSTASH_URL`, token, and signing keys — put those in `.env.local`:
   ```bash
   npx @upstash/qstash-cli dev
   ```
3. Restart `npm run dev` so it picks up the QStash env (the QStash client reads
   `QSTASH_URL` once at startup).
4. Buy a ticket on `/events/[id]` with test card `4242 4242 4242 4242`. You should
   see: order created → QStash delivers → worker sends via Resend →
   `order.ticketEmailSentAt` stamped.

> Tip: `QSTASH_TARGET_BASE_URL` (in `lib/qstash.ts`) resolves from
> `NEXT_PUBLIC_BASE_URL`; keep it at `http://localhost:3000` locally so the QStash
> dev server can reach the worker.

#### The local-publishing guard

Cloud QStash can't call `localhost`. Without the dev server running, a local event
save would queue messages aimed at `http://localhost:3000` that burn their retries
and dead-letter — and, worse, `rescheduleEventBroadcasts` would first *cancel* the
event's real messages (cancelling works from anywhere) and null out its ids.

`QSTASH_DELIVERY_ENABLED` in `lib/qstash.ts` prevents that: when the target is
localhost and `QSTASH_URL` isn't itself a local dev server, broadcast
scheduling/rescheduling is skipped with a `console.warn` and existing messages are
left untouched. Start `npx @upstash/qstash-cli dev` and point `QSTASH_URL` at it to
exercise the queue locally.

### Event broadcasts (announcement + reminder)

One QStash **schedule** runs every morning and asks which events are due a
broadcast:

```
QStash schedule  CRON_TZ=America/New_York 0 9 * * *
   └─► POST /api/tasks/send-due-broadcasts
          ├─ events happening today      → kind: 'reminder'      "Today: …"
          └─ events happening in 6 days  → kind: 'announcement'  "Coming up: …"
                 └─► one immediate message each to
                     POST /api/tasks/send-broadcast → Resend broadcast
```

`send-broadcast` sends to the audience segment scoped to the event type's topic.
The dispatcher publishes rather than sending inline so each event keeps its own
retries and dead-letter entry — one flaky OMDB lookup can't strand the rest of the
morning.

**Why a daily schedule and not one message per event.** The original design
published a delayed message per event from the `Events` `afterChange` hook. QStash
caps delays at 7 days on this plan (`quota maxDelay exceeded, current limit:
604800`), and the announcement fires 6 days out, so an event created more than a
week ahead — nearly all of them — could never be scheduled. The hook logged and
swallowed the error, so it failed silently for every event. Querying by date each
morning has no horizon, and it also means **moving, unpublishing, or deleting an
event needs no reconciliation**: the next run just sees current data. That's why
there are no broadcast hooks on the collection and no stored message ids.

**Why QStash's scheduler and not Vercel cron.** Vercel cron expressions are always
UTC, so a 9am ET job would be an hour off for half the year unless you run hourly
and redo the DST logic in code (and Hobby is capped at once per day). QStash takes
an IANA zone in the expression, and its scheduled requests are signed, so
`verifyQstashRequest` covers auth with no `CRON_SECRET` path.

`announcementSentAt` / `reminderSentAt` on the event are now the **only** thing
preventing a repeat send — nothing else records that a broadcast went out. The
dispatcher also sets a `deduplicationId` of `broadcast-<id>-<kind>-<YYYYMMDD>` to
close the gap where a retried dispatch could publish twice before the first stamp
lands. (Note: a `:` in a `deduplicationId` makes `publishJSON` throw.)

**Managing the schedule:**

```bash
npm run schedule:broadcasts -- --dry-run   # show it, and what's on the account
npm run schedule:broadcasts                # create or update
npm run schedule:broadcasts -- --delete    # remove
```

Idempotent — a fixed `scheduleId` means create() updates the existing schedule
instead of stacking duplicates.

**Testing delivery in production without sending an email:** publish a QStash
message by hand (from the Upstash console, so it's signed — a direct `curl` will
401 by design) to `https://zerovisioncinema.com/api/tasks/send-due-broadcasts` with
an empty body, on a day nothing is due. A `200` with `{"dispatched":0}` proves
signature verification, routing, and the DB query all work in production, with no
email sent. A `401` means the signing keys in Vercel don't match the Upstash
project. The same trick works on `send-broadcast` with a **past** event's id, which
that route skips.

#### Running scripts against production

`npm run schedule:broadcasts` goes through `scripts/with-prod-env.sh`, which pulls
the production env from Vercel, runs with `NODE_ENV=production`, and deletes the
pulled file on the way out (an `EXIT` trap, so it goes even on failure or Ctrl-C).
Requires the project to be linked — `vercel link` if the pull fails.

> ⚠️ `NODE_ENV=production` is not cosmetic. `payload.config.ts` passes no `push`
> option to `vercelPostgresAdapter`, so without it Payload treats the connection as
> a dev database and tries to **push schema changes** — aimed at production, that
> means offering to DROP columns before the script does any work. Use
> `with-prod-env.sh` for anything that opens the prod database.

> ⚠️ Env vars marked **Sensitive** in Vercel cannot be pulled — `vercel env pull`
> returns the literal string `[SENSITIVE]`, and whatever needs them fails as though
> the credential were wrong (QStash reports `invalid token`). The wrapper lists them
> on every run. Fill a specific one from `.env.local` with
> `PROD_ENV_FALLBACK=NAME`, but only where the local credential targets the same
> upstream account — a blanket fallback would happily run production work against a
> Stripe test key.

### Custom broadcasts (hand-written emails)

The **Email Broadcasts** collection (`collections/CustomBroadcasts.ts`) is for
one-off emails to the whole list: subject, optional headline, stacked images, a
rich-text body (links, headings, lists) and an optional button. It renders
`emails/CustomBroadcastEmail.tsx` with the ZVC header.

These do **not** use QStash. Resend holds the schedule:

```
Save as "Scheduled"  ──►  POST api.resend.com/broadcasts  { send: true, scheduled_at }
                           └─► Resend sends to the whole segment at that time
```

- **Audience** is chosen per entry with the **Segment** field, and has no
  default so it is always a deliberate choice:
  - *Everyone (main list)* → `RESEND_SEGMENT_ID`
  - *Test segment (development)* → `RESEND_TEST_SEGMENT_ID`, a Resend segment
    holding only our own addresses. It can be scheduled from **any** environment
    and its subject is prefixed `[TEST]`, so it exercises the real flow —
    scheduling, rescheduling, cancelling, a working unsubscribe link — without
    mailing anyone.

  No topic is set, so per-topic unsubscribes don't apply — only a full
  unsubscribe opts out. To add a segment, add it to `BROADCAST_SEGMENTS` in
  `lib/customBroadcasts.ts` and to the `enum_custom_broadcasts_segment` enum in
  a new migration.
- **The HTML is rendered when you save**, not when it sends. Editing a scheduled
  entry schedules a fresh Resend broadcast and cancels the old one; switching
  back to Draft, or deleting the entry, cancels it.
- **Send time** must be at least 10 minutes out. The entry **locks 5 minutes
  before it sends** and stays locked afterwards — make a new entry to send again.
  Payload never hears back from Resend, so a sent entry still reads "Scheduled";
  the Resend dashboard is the record of delivery (these are named `[custom] …`).
- **"Send test to"** emails the entry to one address on save. It works on drafts
  and in every environment, and is not stored. The unsubscribe link is only
  filled in by a real broadcast.
- **Images** can be any size or shape. Each gets a width from its own
  dimensions (full column for wide/square, narrower for portrait, never scaled
  up) and no fixed height, so nothing is cropped. JPG/PNG/GIF only — WebP and
  SVG don't render in Outlook.

**`BROADCAST_SENDING_ENABLED=true` is what allows scheduling to the main list**,
and it should be set in Vercel **Production only**. Local dev and preview
deployments share the Resend account, so without the gate a test entry would
mail the real list; with it unset, saving a main-list entry as Scheduled is
refused with a clear message, while the Test segment still works. Unsetting it is
also the kill switch (then cancel anything already queued in the Resend
dashboard).

### QA-ing emails without payments

To check the **look, content, and deliverability** of the email templates you
don't need Stripe, QStash, or an order — just the two tools below. (Reserve the
full Stripe test-mode run above for validating the webhook/refund _wiring_.)

**Visual preview:**

```bash
npm run dev:email    # http://localhost:3000
```

Renders the real templates with realistic sample data at seven routes:
`TicketPreview`, `RefundPreview`, `CustomBroadcastPreview` (hand-written
broadcast with mismatched image sizes), and one per event broadcast copy variant —
`BroadcastPaidPreview` (paid ZVC → "Get Tickets"), `BroadcastZvcFreePreview`
(free ZVC $0), `BroadcastAhcPreview` (free Astoria Horror Club movie), and
`BroadcastBookClubPreview` (free book club). Broadcast copy is keyed by event
type, and **only paid ZVC screenings show a CTA** — every free event (ZVC $0,
AHC, book club) renders no call to action, since the email itself carries all
the details and there's nothing to buy or RSVP to. The templates' production
default props were removed for safety, so the preview server is pointed at
`emails/previews/` — small wrappers that feed each template shared sample data
from `emails/previews/sample-data.tsx` (edit that to try different content). Each
preview also has a built-in **Send** button.

The film/book content (plot, poster, rating, cover, synopsis) is **real OMDB /
Open Library data**, captured in `emails/previews/fixtures.generated.ts` (a
committed file, so previews work offline). Refresh it — or swap in different
titles by editing the ids at the top of the generator — with:

```bash
npm run email:fixtures    # needs OMDB_API_KEY (loaded via --env-file)
```

**Send the real templates to your own inbox** (true Gmail / Apple Mail rendering
and deliverability, via your live Resend key):

```bash
npm run email:send -- you@example.com
# or set EMAIL_QA_TO and omit the argument
```

This renders every template and sends them `From:` the verified ZVC address
with sample content — so send it **to yourself, not a customer list**. Requires
`RESEND_API_KEY` in `.env.local` (it's loaded via `--env-file`).

> The sample data is dev-only; production sends always use live
> order/event/Stripe data. `tsconfig.scripts.json` just forces the automatic JSX
> runtime for the `tsx`-run send script.

### Project structure

```
app/
  (frontend)/            Public site: home, events, /events/[id], links,
                         astoriahorrorclub, editorials, reviews
  (payload)/             Payload admin (/admin) + Payload's own API
  api/                   Route handlers (stripe, tasks, subscribe, contact, lookups)
collections/             Payload collections (Events, Orders, Locations, Merch, …)
components/              React UI (checkout, hero, event cards, nav, footer, ui/…)
emails/                  React Email templates (TicketEmail, RefundEmail, BroadcastEmail, CustomBroadcastEmail)
  previews/              Sample-data wrappers for `npm run dev:email` (dev-only)
lib/                     Integrations (stripe, qstash, resend, omdb, openlibrary, logtail)
utils/                   Helpers (getEvents, isSoldOut, formatDate, richText, …)
scripts/                 One-off scripts (e.g. preview-emails — send templates to your inbox)
migrations/              Payload/Postgres migrations (run on build)
payload.config.ts        Payload CMS config (collections, plugins, storage, email)
middleware.ts            Adds noindex headers for the AHC section
```

### Database & migrations

- The schema is defined by Payload collections and applied via **migrations** in
  `migrations/`.
- Migrations are **additive / idempotent / expand-only** (safe to re-run,
  backward-compatible with running code).
- Create a migration with `npm run payload migrate:create`, and apply with
  `npm run payload migrate`. The production **`build` script runs
  `payload migrate` automatically** before `next build`.

### Testing

- `npm test` runs **Vitest** (jsdom + Testing Library). Config in
  `vitest.config.ts`; setup in `vitest.setup.ts`.
- Existing coverage includes the checkout **double-charge guards** and the
  **ticket-email worker** (idempotency, retry-on-failure, signature auth).
- Note: unit tests mock external clients (Stripe/QStash/Resend), so contract-level
  issues (e.g. a malformed QStash payload) require a real local run to catch.

---

## Deployment

Deployed on **Vercel**. Every deploy runs:

```
payload migrate && next build   # then: next-sitemap (postbuild)
```

so migrations apply automatically before the build.

**Before deploying, set the environment variables in Vercel** (all environments).
Key production notes:

- `NEXT_PUBLIC_BASE_URL` must be the **public https origin** (`https://zerovisioncinema.com`)
  — cloud QStash delivers the ticket email to this URL.
- Set `QSTASH_TOKEN` + both signing keys. **Do not set `QSTASH_URL`** in prod (it
  must default to the QStash cloud).
- Use production Stripe keys and the **dashboard** webhook signing secret (not a
  `stripe listen` secret).
- Set `RESEND_TEST_SEGMENT_ID` (all environments, and `.env.local`) to a Resend
  segment containing only your own addresses — the custom-broadcast Test segment.
- Set `BROADCAST_SENDING_ENABLED=true` in **Production only** to allow custom
  broadcasts to be scheduled (see "Custom broadcasts"). Leave it unset for the
  first deploy of that feature and turn it on after a test send looks right.

**Post-deploy smoke test:** make one real purchase and confirm the ticket email
arrives and the QStash console shows delivery with an empty dead-letter queue.
