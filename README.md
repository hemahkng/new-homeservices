# Home services platform — API, customer app, vendor app, staff panel v1.1.1

**First time here: [`START-HERE.md`](START-HERE.md) (Tamil).** Android and iPhone projects for customer, vendor and office (HQ, branch, executive) are in `apps/web/projects/*/android` and `ios`.

Multi-org home services marketplace: customers book electricians, plumbers and other trades; verified vendors do the work;
each city is run by its own organisation (franchise or HQ-owned), and HQ earns a configurable share.

This repository contains the **API**, the shared library, and one Angular workspace (`apps/web`, Angular 22 + Ionic 9 + Capacitor 9) with the
**customer app**, the **vendor app**, the **staff panel** and the code they share.

## What works today

| Area | Built and tested |
| --- | --- |
| Login | Mobile + OTP (SMS or voice), rate limits, 3 attempts, access + rotating refresh tokens, forced logout on block |
| Orgs | Franchise and HQ-owned orgs, agreements (commission share / GMV share / HQ-owned), zones by polygon and pincode |
| Org isolation | Three layers: request scope → every query in a scoped transaction → PostgreSQL row-level security (the API connects as a non-owner role) |
| Roles | HQ super admin, HQ finance, HQ ops, org admin, org finance, org executive, vendor, customer — permission keys per role |
| Catalog | Category → subcategory → service → variant, names in 6 languages, org local prices inside HQ min/max, org can switch variants off |
| Pricing | GST-inclusive prices, server-side quotes valid 15 minutes, commission rules (vendor → variant → service → subcategory → category → tier → org default → HQ default) frozen per order line |
| Booking | Slots shown only when a vendor is free; checkout with quote, slot re-check, order numbers per org (`CHN-2026-000001`), pay-after-service or prepaid |
| Assignment | Eligibility (skill, area, schedule, leave, clashes, daily limit), scoring, auto offers with accept timer (BullMQ), reject → next vendor, escalation to executives, broadcast and manual modes, manual assign / reassign |
| Vendor job | Offers with area-only address, accept (one winner), on the way, arrival checked by GPS (200 m), start only with customer's 4-digit OTP, extra items need customer approval, complete, collect cash / UPI |
| Vendor joining | Name, town, skills, start point and radius, photos of papers (encrypted, type-checked), last 4 Aadhaar digits only, UPI / bank (encrypted), agreement acceptance with version; org admin approves or sends single papers back with a reason; every paper opened is audited |
| Vendor time | Weekly hours, whole-day leave; jobs on those days go back to assignment only after the vendor confirms |
| Job evidence | Photos before and after are required, checked against address and clock, and cannot be changed or deleted by the application; no-show only after the waiting time |
| Money | Double-entry ledger (balanced journals, also enforced by a database trigger): payments, earnings, HQ share accrual, refunds due, finance balances per org |
| Payments | Each org's own Razorpay account. A payment counts once, whichever comes first: the signed webhook, the app's word checked with Razorpay, or a look before a new payment. Refunds from the Money page: written down first, never sent twice, a silent or failed one stays visible |
| Messages | Push (Firebase), else a recorded call for job offers, else SMS (MSG91), in the person's language; retried on outages; dead phones forgotten. People without the app get the start code by SMS |
| Calls | Customer, vendor and office ring each other through Exotel; nobody sees a number; limit per day, night hours, recording off by default; every call listed on the order |
| Connections | HQ page: which services work, the last problem in words, a real try of each. Keys stay on the server |
| Order override | HQ any amount; org admin within HQ limits (% per order, ₹ per order, ₹ per month), else HQ approves; executives request, org admin approves; discount funded by org / vendor / shared; ledger adjustment when earnings are already posted; audit trail |
| Leads | "Call me back" from the app, phone / missed-call leads, one-step convert → booked → assigned |
| Feature switches | Global defaults + per-org overrides; org admin edits only HQ-allowed settings within limits; `/config` for the apps |
| Privacy | Phone numbers and emails masked in every response for every role; full value only via audited `POST /staff/pii/reveal` (HQ and org admin, own org only) |
| Staff panel | One panel, pages by role: today (what needs a person), phone booking on one screen, calls, orders (assign, cancel, change amount, photos), amount approvals, vendor papers, prices within HQ limits, money, switches, branches, staff accounts, activity log. English and Tamil |
| Opening a city | HQ creates a draft branch (area, share, language), adds the branch's Razorpay keys (encrypted) and an admin; only then can it go live |
| Paying and collecting | Staff write down money they paid or received outside the app (UPI, bank, cash) with its reference: vendor payouts, cash handed in by vendors, customer refunds and dues. Never more than the balance, one entry per reference and per tap, undone only by a visible reversal. Earnings and collected cash are cleared against each other. Vendors see the same list in their app |
| Head office share | The branch records its payment, HQ confirms it (or not) and only then the due goes down; overdue amounts by due days; HQ can change share and due days, for jobs paid from then on |
| Cancellation and visit fees | HQ sets the rules per branch (free time, late fee, fee once the vendor has left, nobody at home, the vendor's part, block new bookings until paid). The customer sees the fee before saying yes; no fee when the vendor is late. Earned, shared with HQ and passed to the vendor only when the customer has paid; an admin can waive it with a reason |
| Bills | PDF tax invoice when a job or fee is paid (CGST and SGST, SAC, item names also in the customer's language), gapless number per branch and financial year, credit or debit note when the amount changes later. A branch without GSTIN gives a plain receipt |
| Ratings and complaints | Stars with one-tap reasons; complaints by picture, with photos, within 30 days or the warranty; urgent ones (theft, behaviour) first with a 2-hour target; office notes stay inside, the answer goes to the customer; a vendor's record on one page and a "stop new jobs" switch |
| Services and commission | HQ adds trades, groups, services and price lines (names in 6 languages, search words, limits, minutes, warranty, GST) and switches them off; commission by price line, service, group, trade or all, per branch or everywhere |
| Staff accounts | HQ gives any role; a branch admin adds only executives and finance staff in their own branch; removing someone logs them out at once |
| Vendors in several branches | An approved vendor asks in the app to work in another town for some days, or to move for good. The visited branch says yes (HQ can let visitors in without asking, and sets the longest stay). A guest's papers stay with the home branch; jobs and money belong to the branch where the work is done, never set off against each other. Nobody can be given two jobs at one time, whichever branch asks. Moving needs finished jobs and handed-in cash; stopped at home means stopped everywhere |
| Work over several days | Painting and other work longer than a visit: working days are counted without the weekly day off, the vendor is busy for all of them, and the customer pays in parts (HQ sets them per branch, e.g. 30 + 40 + 30). The vendor shows a photo, marks a part as done and the next payment is due, in the app or in cash. The customer sees the photos |
| One cart, several vendors | One person who can do everything comes alone. If nobody can, each trade gets its own vendor and order at the same time, paid with one payment. A time is offered only when different people are free |
| Free visit under warranty | From a complaint or the order: the same vendor puts the work right, or another one whom the branch pays. The customer pays nothing, HQ's share does not change |
| Deleting an account | In both apps, as the stores require. A customer's name, number and addresses go at once, bills stay. A vendor stops at once; the papers go after `PAPERS_KEEP_DAYS`. Refused with the reason while a job or money is open |
| Photo requests | Whoever cannot name the problem sends up to four photos and a few spoken or written words; the branch looks, calls back and books from the same screen. Pictures are encrypted and open only for the branch |
| Offer codes | HQ makes codes for everyone, a branch for itself within HQ's limits: amount or percent, smallest booking, days, uses in total and per customer, first booking only. The last use goes to one person even when two book together. The branch bears the discount; the vendor earns the same |
| Messages during a job | Customer and vendor write to each other while the job is on. Ready sentences are read by each side in their own language and can be heard. Phone numbers, UPI IDs and links do not get through, also in Indian digits or cut into pieces; the office can read along |
| Reports | GST per month (bills, notes, by rate) for the screen and as a sheet; settlement with head office per month from the ledger, also as PDF; income tax on vendor sales (TDS) per tax year as a calculation only |
| Papers that run out | The office sets until when a paper is good; the vendor is reminded 30 and 7 days before and sends the new one in the app while going on working; what needs a look is on the Today page |
| Area of a branch | HQ moves the pin, the distance and the pincodes later on; never into a neighbour's area. Bookings already made stay |
| Location while travelling | In the phone app it goes on with the map in front or the screen off, with a notification the whole time, and ends on arrival |
| Own server | One command starts database, Redis, API, the three websites with HTTPS and a locked daily backup; the first start creates the first HQ admin and a starting catalog, no demo data: [`docs/server.md`](docs/server.md) |
| Org blocking | HQ sets LIVE / WARNED / PAUSED / SUSPENDED / CLOSED with reason; paused orgs take no new bookings; suspension logs org staff out and they cannot log in again |

Tests: **30 unit tests** (money, GST, commission resolution, state machine, totals and discount funding, ledger balance, masking) and
**77 end-to-end scenarios** against real PostgreSQL + Redis. The four outside services are tested against stand-ins that answer as their
documentation says; **no real account has been used yet**. What to do when the accounts exist: [`docs/launch.md`](docs/launch.md) (Tamil).

## Run it locally

Requirements: Node 22.12+, Docker (or your own PostgreSQL 16 and Redis 7).

```bash
cp .env.example .env            # then set JWT_SECRET and APP_ENCRYPTION_KEY
docker compose up -d            # PostgreSQL + Redis
npm install
npm run db:migrate              # tables + row-level security + ledger trigger
npm run db:seed                 # demo orgs, catalog, staff, vendors, customer
npm run api:dev                 # http://localhost:3000/api/v1   (Swagger: /api/docs)
npm test                        # unit + end-to-end
```

### Customer app, vendor app, staff panel

```bash
cd apps/web
npm install
npm run start:customer          # http://localhost:4200   (the API must run on :3000)
npm run start:vendor            # http://localhost:4300   (use a second browser window)
npm run start:staff             # http://localhost:4400   (HQ, branch admin, executive)
npm run build                   # dist/customer, dist/vendor, dist/staff
npm run e2e:customer            # full booking in a phone-size Chrome
npm run e2e:vendor              # two phones: vendor joins, customer books, both follow the job
npm run e2e:staff               # the office: executive, branch admin, head office
npm run e2e:money               # payouts, head office share, new trade (all three apps must run)
npm run e2e:after               # rating, bill, complaint, fees
npm run e2e:long                # work over days, several vendors, free visit
npm run e2e:moves               # a vendor works in another branch; deleting an account
npm run e2e:connect             # SMS, push, calls, Razorpay and refund against stand-ins (see docs/launch.md, last part)
```

The browser tests each need a **freshly seeded** API (`npm run db:seed`, and an empty Redis) started with `OTP_MAX_SENDS_PER_IP_PER_HOUR=900 OTP_MAX_SENDS_PER_HOUR=200`.

`projects/common` = languages, voice, login, first screen, icons, styles · `projects/customer`, `projects/vendor`, `projects/staff` = one app each.

**Approving a new vendor**: staff panel → Vendors, as the branch admin (9000000011).

**Android / iOS**: `npm run native -- customer android https://api.example.in` (Node 24; Android Studio, or a Mac with Xcode for `ios`).
On Windows with a phone on the cable: `npm run phone` (or `npm run phone vendor`) builds the app and installs it. Permissions, Firebase files and the list to try on a real phone are in `docs/launch.md`. The native projects are created correctly, but have
**not** been compiled or tried on a phone yet.

- Texts: `projects/<app>/public/i18n/<lang>.json`. Telugu, Kannada, Malayalam and Hindi need a native speaker's review.
- Maps: `map-style` in `src/index.html` (OpenFreeMap, no key, business use allowed); `map-tiles` is the fallback for old phones, and the public OpenStreetMap server there is for development only.
- Address search and road route: `GEOCODER_URL` and `ROUTER_URL` in the API's settings. Without them the public servers are used in development, and nothing in production.
- With the vendor app closed, job offers arrive by push or recorded call, once Firebase or Exotel is connected.
- The vendor's location is shared only while on the way, and only while the vendor app is on screen (no background tracking yet).
- KYC papers and job photos are encrypted in `STORAGE_DIR`. **Back up that folder and `APP_ENCRYPTION_KEY`**: without the key the files cannot be read.

### Demo accounts (seed)

With `OTP_DEV_ECHO=true`, `POST /auth/otp/send` returns `devCode`; use it in `/auth/otp/verify` with `app` = `customer`, `vendor` or `staff`.

| Mobile | Who |
| --- | --- |
| 9000000001 | HQ super admin |
| 9000000002 | HQ finance |
| 9000000011 | Chennai org admin |
| 9000000012 | Chennai executive |
| 9000000021 | Tirupati org admin |
| 9100000001–3 | Chennai vendors (Murugan, Selvam, Karthik) |
| 9100000011 | Tirupati vendor |
| 9800000001 | Customer (Lakshmi Priya, Chennai) |

Orgs: **CHN** Chennai (franchise, HQ gets 30% of commission), **PTR** Puttur (HQ-owned), **TPT** Tirupati (franchise, 4% of order value).

## API map (`/api/v1`)

| Who | Endpoints |
| --- | --- |
| Anyone | `POST auth/otp/send`, `POST auth/otp/verify`, `POST auth/refresh`, `GET serviceability`, `GET catalog/...`, `GET config`, `POST leads/call-me-back`, `POST payments/webhook/:orgCode` |
| Customer | `GET/PATCH auth/me`, `GET/POST addresses`, `POST quotes`, `GET slots`, `POST orders`, `GET orders`, `GET orders/:id`, `POST orders/:id/cancel`, `POST orders/:id/extra-items/:itemId/decision`, `POST orders/:id/rating\|complaints`, `POST complaints/:id/photos`, `GET invoices/:id/file`, `POST orders/:id/pay\|pay/verify\|call`, `POST auth/push`, `POST auth/me/delete`, `GET orders/:id/photos/:photoId/file` |
| Vendor | `PUT vendor/online`, `GET vendor/offers`, `POST vendor/offers/:id/accept\|reject`, `GET vendor/jobs`, `POST vendor/moves`, `DELETE vendor/moves/:id`, `POST vendor/jobs/:id/on-the-way\|arrived\|start\|extra-items\|complete\|collect\|call\|stage` |
| Staff | `GET staff/orgs`, `GET staff/orders`, `GET staff/orders/:id`, `GET staff/orders/:id/candidates`, `POST staff/orders/:id/assign\|cancel\|overrides`, `POST staff/order-overrides/:id/decision`, `GET/POST/PATCH staff/leads`, `POST staff/leads/:id/convert`, `PUT staff/orgs/:id/status`, `PUT staff/features/:key`, `POST staff/pii/reveal`, `GET staff/finance/balances`, `GET staff/me`, `GET staff/dashboard`, `GET staff/slots`, `GET staff/available-vendors`, `POST staff/leads/:id/reveal`, `GET staff/order-overrides`, `GET staff/prices`, `PUT staff/prices/:variantId`, `GET staff/features`, `GET staff/finance/vendors`, `GET/POST staff/branches`, `PUT staff/branches/:id/payment-account`, `GET/POST/DELETE staff/users`, `GET staff/activity`, `GET staff/finance/settlement\|orders-due\|transfers`, `POST staff/finance/transfers`, `POST staff/finance/transfers/:id/decision\|reverse`, `POST staff/finance/payout-account/:membershipId`, `PUT staff/finance/agreement/:orgId`, `GET staff/catalog`, `POST/PUT staff/catalog/:level`, `GET/PUT/DELETE staff/commission`, `GET/POST staff/complaints`, `POST staff/complaints/:id/notes\|resolve`, `GET staff/vendors/:id/record`, `POST staff/vendors/:id/active`, `POST staff/orders/:id/fee/waive`, `PUT staff/branches/:id/bill`, `GET invoices/:id/file`, `POST staff/orders/:id/call`, `GET staff/orders/:id/calls`, `POST staff/leads/:id/call`, `POST staff/finance/refunds`, `POST staff/finance/refunds/:id/retry`, `POST staff/orders/:id/revisit`, `GET staff/moves`, `POST staff/moves/:id/decision`, `GET staff/connections`, `POST staff/connections/test`. HQ narrows any of them to one branch with the `X-Org-Id` header |

Errors always look like `{ code, message, messageKey, details }`; apps translate `messageKey`.

## Code layout

```
apps/api/src
  config.ts                 environment
  main.ts / app.module.ts   bootstrap, global guard, masking, error filter
  core/                     request context (org scope), auth guard, features, audit, crypto, geo, masking, redis
  db/schema.ts              Drizzle schema (source of truth) → db/migrations (generated) + db/sql (RLS, ledger trigger)
  providers/                MSG91, Firebase, Exotel, Razorpay
  modules/auth              OTP login, tokens
  modules/locations         serviceability, addresses
  modules/catalog           translated catalog with org prices
  modules/pricing           price lines, commission resolution
  modules/ledger            double-entry ledger
  modules/orders            state machine, booking, assignment, vendor jobs, payments, overrides, leads, controllers
  modules/vendors           registration, papers, hours, leave, earnings, approval
  modules/admin             org status, PII reveal, balances, everything behind the staff panel
apps/api/test               end-to-end tests
libs/shared/src             order state machine, money/GST, roles/permissions/features, masking — shared with the Angular apps
scripts/                    migrate, setup (first start), seed (demo data), login code without SMS, SMS template sheet, stand-ins
infra/                      compose file, HTTPS rules, backup and restore for one server
.github/workflows/ci.yml    typecheck, migrate, tests, build
```

Design note: the plan named Prisma; this code uses **Drizzle ORM** (pure TypeScript, no native engine download,
plain SQL migrations that sit well with row-level security). The data model is the same.

## Left out on purpose, or needing an outside account

- **Helpers of a vendor**: everybody who enters a customer's home registers with their own papers. There is no "I send my helper" switch, because then nobody has checked who comes
- Needs an account first: automatic payouts (RazorpayX), WhatsApp messages, Google Maps driving times (distances are straight lines), building the iPhone apps (a Mac; the Xcode projects are here)
- Tax questions only a CA can answer: who bills the customer (CGST section 9(5)), a receipt voucher for each part of long work, TDS and TCS. IGST is not calculated: bills assume the work is in the branch's own state
- Small things for later, when real use asks for them: own drawings for services; commission per vendor level on screen; travel time between two towns on the same day; planning long work around single busy days; sockets instead of polling

## Before production

- [`docs/server.md`](docs/server.md) and [`docs/launch.md`](docs/launch.md), step by step in Tamil
- Not tried yet: the containers in `infra/` as a whole (their programs, the HTTPS rules, first start, backup and restore were run one by one without Docker), the Android and iPhone builds, any real phone, any real provider account
- Replace the short in-app vendor rules with the full agreement your lawyer approved, and raise `VENDOR_TERMS_VERSION`; show the fees in the customer terms; publish a privacy policy (the stores ask for its address)
