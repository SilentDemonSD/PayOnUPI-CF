<script lang="ts">
	import { onMount } from 'svelte';
	import { Checkout } from './Checkout.svelte.ts';
	import { Rupees } from './format';
	import { Launcher } from './Launcher';
	import { Motion } from './Motion';
	import { Share } from './Share';
	import Turnstile from './Turnstile.svelte';
	import type { OrderView, PublicConfig } from './types';

	type Locked = { token: string; amountPaise: number; note: string | null };
	type Props = { config: PublicConfig; locked: Locked | null; initial: OrderView | null };

	let { config, locked, initial }: Props = $props();
	const payee = $derived(config.payee);

	let checkout = $state<Checkout | null>(null);
	let turnstile = $state<ReturnType<typeof Turnstile> | null>(null);
	let amount = $state('');
	let name = $state('');
	let phone = $state('');
	let email = $state('');
	let note = $state('');
	let turnstileToken = $state('');
	const bars = Array.from('1122113211212111221112213211222122211123112121212321122211122121212222312221113123112122122121122131122121322331121222321311222112212223212221121121211', Number);

	let linkCopied = $state(false);
	let panelHeight = $state(0);
	let heldHeight = $state(0);

	$effect(() => {
		if (panelHeight > heldHeight) heldHeight = panelHeight;
	});

	async function shareInvoice(paid: OrderView): Promise<void> {
		const outcome = await Share.send({
			title: `Invoice from ${payee}`,
			text: `Paid ₹${Rupees.format(paid.amountPaise)} to ${payee}`,
			url: new URL(`/invoice/${encodeURIComponent(paid.orderId)}`, location.origin).href
		});
		linkCopied = outcome === 'copied';
	}

	const phase = $derived(checkout?.phase ?? (initial ? 'done' : 'form'));
	const view = $derived(checkout?.view ?? initial);
	const showForm = $derived(phase === 'form' || phase === 'creating' || phase === 'error');
	const shownAmount = $derived(locked ? Rupees.format(locked.amountPaise) : view ? Rupees.format(view.amountPaise) : Rupees.preview(amount));
	const ready = $derived(showForm && phase !== 'creating' && turnstileToken !== '' && shownAmount !== null);

	async function submit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (!checkout || !ready) return;
		await checkout.pay({
			...(locked ? { linkToken: locked.token } : { amount, note }),
			name,
			phone,
			email,
			turnstileToken
		});
		if (checkout.phase === 'error') turnstile?.reset();
	}

	onMount(() => {
		const flow = new Checkout((input, init) => fetch(input, init), sessionStorage, new Launcher().open);
		checkout = flow;
		const restored = (event: PageTransitionEvent) => void (event.persisted && flow.cameBack());
		addEventListener('pageshow', restored);
		const stop = () => removeEventListener('pageshow', restored);
		const address = new URL(location.href);
		const returned = address.searchParams.get('order');
		if (returned) history.replaceState(null, '', address.pathname);
		if (initial) flow.adopt(initial);
		else void flow.resume(returned);
		return stop;
	});
</script>

<main class="slip">
	<header class="slab" use:Motion.ticket>
		<div class="slab-face">
			<p class="slab-verb">Pay</p>
			<div class="slab-who">
				{#if config.photo}
					<img class="slab-photo" src={config.photo} alt="" width="64" height="64" decoding="async" />
				{/if}
				<h1 class="slab-payee">{payee}</h1>
			</div>
			<p class="slab-amount" class:slab-amount-empty={shownAmount === null} use:Motion.bump={shownAmount}>
				<span class="rupee" aria-hidden="true">₹</span>{shownAmount ?? '0.00'}
			</p>
			{#if locked?.note}
				<p class="slab-note">For: {locked.note}</p>
			{/if}
		</div>
		<div class="slab-stub">
			<span class="barcode" aria-hidden="true">{#each bars as width}<i class="w{width}"></i>{/each}</span>
			<p class="slab-secured">Processed by {config.processor}</p>
		</div>
	</header>

	<section class="panel" aria-live="polite" bind:offsetHeight={panelHeight} style:--held="{heldHeight}px">
		{#if showForm}
			<form class="form" onsubmit={submit} novalidate={false}>
				{#if !locked}
					<label class="field">
						<span class="field-name">Amount in rupees</span>
						<input class="input input-amount" bind:value={amount} name="amount" inputmode="decimal" autocomplete="off" placeholder="2500" required maxlength="12" />
					</label>
				{/if}
				<label class="field">
					<span class="field-name">Your name</span>
					<input class="input" bind:value={name} name="name" autocomplete="name" required maxlength="60" />
				</label>
				<label class="field">
					<span class="field-name">Mobile number</span>
					<input class="input" bind:value={phone} name="phone" type="tel" inputmode="numeric" autocomplete="tel-national" pattern="[6-9][0-9]{'{9}'}" required maxlength="10" placeholder="10 digits" />
				</label>
				<label class="field">
					<span class="field-name">Email {#if !config.needsEmail}<span class="optional">optional</span>{/if}</span>
					<input class="input" bind:value={email} name="email" type="email" autocomplete="email" required={config.needsEmail} maxlength="120" />
				</label>
				{#if !locked}
					<label class="field">
						<span class="field-name">What is this for? <span class="optional">optional</span></span>
						<input class="input" bind:value={note} name="note" autocomplete="off" maxlength="140" />
					</label>
				{/if}

				<Turnstile bind:this={turnstile} siteKey={config.siteKey} bind:token={turnstileToken} />

				{#if checkout?.error}
					<p class="alert" role="alert">{checkout.error}</p>
				{/if}

				<button class="button button-pay" type="submit" disabled={!ready} use:Motion.magnet>
					{phase === 'creating' ? 'Starting payment' : shownAmount ? `Pay ₹${shownAmount}` : 'Pay'}
				</button>
				<p class="fineprint">You pay on {config.processor}'s secure page. Card and UPI details never touch this site.</p>
			</form>
		{:else if phase === 'paying'}
			<div class="result result-wait">
				<h2 class="result-title">Finish the payment</h2>
				<p>{config.processor} is opening. This page updates when you are done.</p>
			</div>
		{:else if phase === 'checking'}
			<div class="result result-wait">
				<h2 class="result-title">Checking the payment</h2>
				<p>Asking {config.processor} what happened. Keep this page open.</p>
			</div>
		{:else if view}
			<div class="result result-{view.state.toLowerCase()}">
				{#if view.state === 'PAID'}
					<h2 class="result-title">Paid</h2>
					<p>₹{Rupees.format(view.amountPaise)} reached {payee}.</p>
					<dl class="facts">
						{#if view.reference}<dt>Bank reference</dt><dd>{view.reference}</dd>{/if}
						{#if view.paidAt}<dt>Paid at</dt><dd>{Rupees.when(view.paidAt)}</dd>{/if}
						<dt>Order</dt><dd>{view.orderId}</dd>
					</dl>
				{:else if view.state === 'FAILED'}
					<h2 class="result-title">Payment failed</h2>
					<p>{view.reason}</p>
					<p>Nothing was received. If your bank shows a debit, it reverses on its own.</p>
				{:else if view.state === 'PENDING'}
					<h2 class="result-title">Not confirmed yet</h2>
					<p>If you paid, the bank can take a minute to confirm. If you closed the window without paying, nothing was charged.</p>
				{:else if view.state === 'EXPIRED'}
					<h2 class="result-title">This payment request expired</h2>
					<p>Nothing was charged.</p>
				{:else}
					<h2 class="result-title">Amount does not match</h2>
					<p>{config.processor} reports a different amount than this request. Contact {payee} and quote order {view.orderId}.</p>
				{/if}

				{#if checkout?.error}
					<p class="alert" role="alert">{checkout.error}</p>
				{/if}

				<div class="actions">
					{#if view.state === 'PAID'}
						<a class="button button-pay" href="/invoice/{encodeURIComponent(view.orderId)}">View invoice</a>
						<button class="button" type="button" onclick={() => shareInvoice(view)}>{linkCopied ? 'Link copied' : 'Share'}</button>
					{/if}
					{#if view.state === 'PENDING'}
						<button class="button" type="button" onclick={() => checkout?.recheck()}>Check again</button>
					{/if}
					{#if checkout?.canRetry}
						<button class="button button-pay" type="button" onclick={() => checkout?.retry()}>Pay again</button>
					{:else if view.state === 'FAILED' || view.state === 'EXPIRED'}
						<button class="button button-pay" type="button" onclick={() => checkout?.startOver()}>Start over</button>
					{/if}
				</div>
			</div>
		{/if}
	</section>
</main>
