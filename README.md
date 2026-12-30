<div align="center">

<img src=".github/assets/banner.webp" alt="PayOnUPI. One pay page, any Indian payment gateway." width="640">

<br>

[![Check](https://img.shields.io/github/actions/workflow/status/SilentDemonSD/PayOnUPI-CF/check.yml?branch=main&style=flat-square&label=check&labelColor=140a08&color=ff5a2b)](../../actions/workflows/check.yml)
[![License](https://img.shields.io/badge/license-AGPL--3.0-ff5a2b?style=flat-square&labelColor=140a08)](LICENSE)
[![Gateways](https://img.shields.io/badge/gateways-8-ff5a2b?style=flat-square&labelColor=140a08)](#gateways)
[![Runs on](https://img.shields.io/badge/runs_on-Cloudflare_Workers-ff5a2b?style=flat-square&labelColor=140a08)](https://workers.cloudflare.com)

**Your own pay page, on your own domain.**<br>
Send a link, get paid through the gateway you already use, and see every payment in one private dashboard.

[Gateways](#gateways) · [Set it up](#set-it-up) · [How it works](#how-it-works) · [Security](#security) · [Add a gateway](#add-a-gateway)

</div>

<p align="center">
<img src=".github/assets/pay.webp" alt="The pay page: a ticket with the amount beside a short form" width="32%">
<img src=".github/assets/phones.webp" alt="Three phone screens: paying, paid, and the invoice" width="32%">
<img src=".github/assets/admin.webp" alt="The private dashboard with totals and payments" width="32%">
</p>

## What you get

| | |
|:--|:--|
| **Open pay page** | Anyone enters an amount and pays, up to a limit you set |
| **Fixed-amount links** | The amount and note are signed, so the payer cannot change them |
| **One-payment links** | A link that closes itself after it is paid. Links also expire, and you can cancel them |
| **Automatic invoice** | Every paid order has one, ready to share or save as PDF |
| **Private dashboard** | Who paid, how much, by which method, and the reason when a payment failed |
| **Ten colours** | Pick one in the dashboard and every page follows |
| **Switch any time** | Change the gateway with one setting. Older orders keep working on the old one |

<p align="center"><img src=".github/assets/themes.webp" alt="The pay page in orange, red, gold, green, teal, cyan, blue, violet, magenta and silver" width="560"></p>

## Gateways

Set `GATEWAY` to one of these and add its keys.

| Gateway | `GATEWAY` | Keys | Payer email | Tested with |
|:--|:--|:--|:--|:--|
| Cashfree | `cashfree` | `CASHFREE_CLIENT_ID` `CASHFREE_CLIENT_SECRET` | optional | Sandbox payments |
| Razorpay | `razorpay` | `RAZORPAY_KEY_ID` `RAZORPAY_KEY_SECRET` | optional | Automated tests |
| PhonePe | `phonepe` | `PHONEPE_CLIENT_ID` `PHONEPE_CLIENT_SECRET` `PHONEPE_CLIENT_VERSION` | optional | Automated tests |
| PayU | `payu` | `PAYU_KEY` `PAYU_SALT` | required | Automated tests |
| Paytm | `paytm` | `PAYTM_MID` `PAYTM_MERCHANT_KEY` | optional | Automated tests |
| Stripe | `stripe` | `STRIPE_SECRET_KEY` | optional | Automated tests |
| Easebuzz | `easebuzz` | `EASEBUZZ_KEY` `EASEBUZZ_SALT` | required | Automated tests |
| Instamojo | `instamojo` | `INSTAMOJO_CLIENT_ID` `INSTAMOJO_CLIENT_SECRET` | optional | Automated tests |

> [!IMPORTANT]
> Only Cashfree has been tried with sandbox payments so far. The other seven follow each company's official documentation or library and pass automated tests, but nobody has paid through them with a real account yet. Make one small payment before you share your page, and [open an issue](../../issues) if something is off.

> [!NOTE]
> You need your own approved merchant account. Instamojo accepts ₹9 or more, the others start at ₹1 here. Your gateway may set its own limits.

## Set it up

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and the keys of one gateway.

### With one click

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/SilentDemonSD/PayOnUPI-CF)

Cloudflare copies the project, creates the database and asks for the settings below. After it finishes, add your gateway's keys under **Workers → payonupi → Settings → Variables and Secrets**.

### From your computer

You need [Node.js](https://nodejs.org) 22 or newer and [pnpm](https://pnpm.io).

```bash
git clone https://github.com/SilentDemonSD/PayOnUPI-CF.git
cd PayOnUPI-CF
pnpm install
pnpm wrangler login
pnpm wrangler d1 create payonupi
```

Put the `database_id` it prints into `wrangler.toml`. Then deploy:

```bash
cp .dev.vars.example .dev.vars
pnpm keys
```

Copy the three keys that `pnpm keys` prints into `.dev.vars`, fill in the rest, and send everything up:

```bash
pnpm run deploy
pnpm wrangler secret bulk .dev.vars
```

### Settings

| Name | What to put there |
|:--|:--|
| `PAYEE_NAME` | The name payers see |
| `GATEWAY` | One name from the [gateway table](#gateways) |
| `GATEWAY_MODE` | `sandbox` for tests, `production` for real money |
| `ADMIN_KEY` | Your dashboard password, 32 characters or more |
| `LINK_SIGNING_KEY` | From `pnpm keys`. Changing it cancels every link you sent |
| `SESSION_KEY` | From `pnpm keys`. Changing it signs you out |
| `TURNSTILE_SITE_KEY` `TURNSTILE_SECRET` | From **Cloudflare → Turnstile**. This is the bot check |

<details>
<summary><b>Optional settings</b></summary>

<br>

| Name | What it does |
|:--|:--|
| `PAYEE_PHOTO` | Path of a picture in `static`, for example `/me.jpg` |
| `PAYEE_CONTACT` | An email address or web address for the contact page |
| `MAX_AMOUNT_RUPEES` | The largest amount allowed. Starts at `100000` |
| `RAZORPAY_WEBHOOK_SECRET` | Checks the signature on Razorpay notifications |
| `STRIPE_WEBHOOK_SECRET` | Checks the signature on Stripe notifications |
| `PAYTM_WEBSITE` | Only if Paytm gave you a different website name |

</details>

### Before you take real money

- [ ] Read the wording on `/terms` and `/contact`. They are a starting point, not legal advice
- [ ] Ask your gateway to approve your domain, if it requires that
- [ ] Add `https://<your-domain>/api/webhook/<gateway>` as the webhook address in your gateway's dashboard. Cashfree and Instamojo receive it with every order
- [ ] Use real Turnstile keys. The public test keys let every bot through
- [ ] Set `GATEWAY_MODE` to `production` and use the live keys
- [ ] Pick your colour at the bottom of `/admin`
- [ ] Pay yourself a small amount and check that `/admin` shows it as **Paid**

## How it works

```mermaid
sequenceDiagram
    autonumber
    actor Payer
    participant Page as PayOnUPI
    participant Gateway
    actor You
    You->>Payer: Send a link
    Payer->>Page: Name and mobile number
    Page->>Gateway: Create the order
    Gateway-->>Payer: Secure checkout
    Payer->>Gateway: Pay by UPI, card or bank
    Gateway-->>Page: Something changed
    Page->>Gateway: What is the real status?
    Gateway-->>Page: Paid, with the amount
    Page-->>Payer: Paid, with an invoice
    Page-->>You: Shown in the dashboard
```

Card and UPI details go straight to the gateway. PayOnUPI never sees them.

## Security

**An order is paid only when the gateway says so and the amount matches.** A message that claims "paid" is never enough. PayOnUPI always asks the gateway itself:

```math
\text{paid}(o) \iff \text{status}_{\text{gateway}}(o) = \texttt{PAID} \;\land\; \text{amount}_{\text{gateway}}(o) = \text{amount}_{\text{order}}(o)
```

If the amounts differ, the order is marked **Mismatch** for you to look at.

**A link cannot be edited.** It carries its own signature, made with a key only your Worker has:

```math
\text{token} = p \,\Vert\, \texttt{"."} \,\Vert\, \text{HMAC-SHA-512}(K_{\text{link}},\, p) \qquad p = \text{base64url}(\text{id},\, \text{amount},\, \text{note},\, \text{expiry})
```

**Money is counted in whole paise**, so rounding never loses a rupee: ₹2,500.00 is stored as $`2500 \times 100 = 250000`$ paise.

Also built in:

- A bot check on the pay form and on sign-in
- A 15 minute lock after 5 wrong dashboard passwords
- Strict browser rules that block unknown scripts, and fonts served from your own domain
- Test keys are refused in production for Cashfree, Razorpay and Stripe, where they can be recognised

> [!WARNING]
> Keep `.dev.vars` private. It holds your keys, and git already ignores it.

Found a problem? Please report it privately, as described in [SECURITY.md](SECURITY.md).

## Add a gateway

Each gateway is one small class with three required jobs:

```ts
export class MyGateway extends Gateway {
	static readonly settings = ['MYGATEWAY_KEY'] as const;
	readonly id = 'mygateway';
	readonly label = 'My Gateway';

	async open(order: NewOrder): Promise<Opened> {}
	async read(order: OrderRef, nowMs: number): Promise<Reading> {}
	async notice(rawBody: string, headers: Headers, nowMs: number): Promise<Notice | null> {}
}
```

| Job | What it does |
|:--|:--|
| `open` | Creates the order and says how to send the payer to checkout |
| `read` | Asks the gateway for the current status and amount |
| `notice` | Finds the order number in a notification |

1. Add the class to [`src/lib/server/gateways`](src/lib/server/gateways). [`razorpay.ts`](src/lib/server/gateways/razorpay.ts) is a good one to copy.
2. List it in [`registry.ts`](src/lib/server/gateways/registry.ts).
3. Test it in [`tests/gateways.test.ts`](tests/gateways.test.ts) with answers from the gateway's documentation.
4. If checkout opens by posting a form, allow its address under `form-action` in [`vite.config.ts`](vite.config.ts).

## Work on it

Working with an AI assistant? [AGENTS.md](AGENTS.md) and [llms.txt](llms.txt) explain the whole project to it.

```bash
pnpm db:local
pnpm dev
```

| Command | What it does |
|:--|:--|
| `pnpm check` | Checks the types |
| `pnpm test` | Runs every test |
| `pnpm build` | Builds the Worker |

For local work only, Turnstile has public keys that always pass: `1x00000000000000000000AA` and `1x0000000000000000000000000000000AA`.

Built with [SvelteKit](https://svelte.dev), [Cloudflare Workers](https://workers.cloudflare.com) and [D1](https://developers.cloudflare.com/d1). The first version, a single file, is still [in the history](../../tree/bd5f8e8).

## License

[AGPL-3.0](LICENSE). You may use, change and share it. If you run a changed version for others, share your changes too.

PayOnUPI is not connected to NPCI or to any gateway listed here. All names belong to their owners.

<div align="center"><br>Made by <a href="https://github.com/SilentDemonSD">SilentDemonSD</a></div>
