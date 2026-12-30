# PayOnUPI, for AI agents

A self-hosted pay page. The owner picks one payment gateway in the settings, shares a page or a signed link, and sees payments in a private dashboard. All amounts are Indian rupees.

SvelteKit 3 (Svelte 5) on Cloudflare Workers, D1 for storage, Turnstile against bots, vitest for tests, pnpm for packages.

## Commands

| Command | Use |
|:--|:--|
| `pnpm install` | First step |
| `pnpm check` | Types. Must report 0 errors |
| `pnpm test` | All tests. Runs without keys or network |
| `pnpm build` | Builds the Worker into `.svelte-kit/cloudflare` |
| `pnpm db:local` | Applies `migrations/` to the local database |
| `pnpm dev` | Local site. Needs `.dev.vars`, copied from `.dev.vars.example` |
| `pnpm keys` | Prints the three random keys `.dev.vars` needs |
| `pnpm run deploy` | Builds, migrates and deploys. `pnpm deploy` without `run` is a different pnpm command |

Run `pnpm check`, `pnpm test` and `pnpm build` before you call a change done.

## Map

| Path | What is there |
|:--|:--|
| `src/lib/server/container.ts` | Reads the settings and wires every class. Start here |
| `src/lib/server/payments.ts` | `PaymentService`: starts, checks and settles orders, handles webhooks |
| `src/lib/server/ledger.ts` | `PaymentLedger`: every SQL statement in the project |
| `src/lib/server/gateways/` | One class per gateway, `gateway.ts` as the base, `registry.ts` as the list |
| `src/lib/server/console.ts` | `AdminConsole`: dashboard data, creating and revoking links |
| `src/lib/server/admin.ts` `guard.ts` | Sign-in, lockout, session cookie, route guard, security headers |
| `src/lib/server/signing.ts` | HMAC-SHA-512 signing of links and sessions |
| `src/lib/server/input.ts` | Validation of everything a payer or admin types |
| `src/lib/server/themes.ts` `src/lib/Theme.ts` | The saved colour and the list of ten |
| `src/lib/Checkout.svelte.ts` | Browser side of a payment: start, leave, return, retry |
| `src/lib/Launcher.ts` | Opens a checkout: Cashfree popup, redirect or form post |
| `src/lib/PayCard.svelte` | The pay page |
| `src/routes/` | Pages and API |
| `open-posts.js` `shielded-adapter.js` | Let gateways post forms to two API paths. See Traps |

| Route | Purpose |
|:--|:--|
| `/` | Pay any amount |
| `/l/[token]` | Pay a signed link |
| `/invoice/[id]` | Invoice of a paid order |
| `/admin` | Dashboard, links, page colour |
| `/api/orders`, `/api/orders/[id]` | Start an order, ask for its state |
| `/api/return/[id]` | Where a gateway sends the payer back |
| `/api/webhook/[gateway]` | Notifications from a gateway |

## Life of an order

1. The browser posts to `/api/orders` with an idempotency key. `PaymentService.start` validates, claims a single-use link if there is one, and calls `gateway.open`.
2. `open` returns a `Launch`: `cashfree`, `redirect` or `form`. `Launcher` acts on it.
3. The payer pays at the gateway and comes back through `/api/return/[id]`.
4. The state changes only after `gateway.read` has asked the gateway. A signed webhook triggers that read. An unsigned one does too, at most once every 3 seconds per order.
5. `PENDING`, `PAID`, `FAILED`, `EXPIRED` and `MISMATCH` are the only states. `PAID` never changes again.

## Rules that must hold

- Never mark an order paid from a webhook body, a return address or anything the browser sends. Only `gateway.read` decides, and the amount must match.
- Money is an integer number of paise. Convert with `Money.toPaise`, or `paise()` and `rupees()` in `Gateway`. No floating point sums.
- `gateway.read` throws `GatewayError` when an answer is unclear. It must never report an unclear answer as unpaid or paid.
- Never log or return keys, and never put them in an error message.
- An order remembers its gateway. Look gateways up with `registry.get(order.gateway)`, not `registry.active`, for anything after the start.
- Never edit an existing file in `migrations/`. Add the next number.
- Database text is bound with `?1`, never joined into SQL. Payer text is never rendered with `{@html}`.

## Style

- No comments and no docstrings. Names carry the meaning.
- Classes hold state and behaviour. Async everywhere, and independent work runs in `Promise.all`.
- Tabs, single quotes, semicolons.
- Plain, short English in everything a user reads.
- Colours come from the variables at the top of `src/lib/styles.css`. Do not write a brand colour anywhere else.

## Common changes

**Add a gateway.** Copy `gateways/razorpay.ts`, implement `open`, `read` and `notice`, list the class in `registry.ts`, test it in `tests/gateways.test.ts` with answers from the official documentation, and add its row to `README.md`. Set `needsEmail` or `minimumPaise` if the gateway requires it. Override `cancel` if orders can be cancelled. If it posts a form, allow its address under `form-action` in `vite.config.ts`.

**Add a colour.** Add its name in `src/lib/Theme.ts` and a `[data-theme='name']` block in `styles.css`. `tests/theme.test.ts` checks that text on it is readable.

**Add a setting.** Read it in `container.ts`, declare it in `src/app.d.ts`, and add it to `.dev.vars.example` and the README tables.

## Traps

- SvelteKit refuses form posts from other sites. Gateways need them, so `OpenPosts` admits POSTs to `/api/webhook/` and `/api/return/` only. Do not widen it: admin forms rely on the refusal.
- PhonePe, PayU, Paytm and Easebuzz orders cannot be reopened after a failure. `launch.reopens` says so, and a failed single-use link is then freed for a new order.
- PayU order ids drop the `o_` prefix. `PayU.notice` puts it back.
- PhonePe, PayU, Paytm, Easebuzz and Instamojo notifications count as unsigned hints. Razorpay and Stripe count as signed only when their webhook secret is set.
- A saved colour reaches visitors on other servers within 10 seconds. The dashboard always reads the latest one.
- Only Cashfree has been tried with sandbox payments. Do not write that the others are proven.
