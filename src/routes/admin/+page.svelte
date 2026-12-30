<script lang="ts">
	import { enhance } from '$app/forms';
	import { Method, Rupees } from '#lib/format.ts';
	import { Theme } from '#lib/Theme.ts';

	let { data, form } = $props();
	let copied = $state<string | null>(null);
	$effect(() => {
		document.documentElement.dataset.theme = data.theme;
	});

	const created = $derived(typeof form?.created === 'string' ? form.created : null);
	const stillOpen = $derived(typeof form?.stillOpen === 'number' ? form.stillOpen : 0);
	const badField = $derived(typeof form?.field === 'string' ? form.field : null);

	const filters = [
		{ label: 'All', state: null },
		{ label: 'Paid', state: 'PAID' },
		{ label: 'Failed', state: 'FAILED' },
		{ label: 'Pending', state: 'PENDING' },
		{ label: 'Expired', state: 'EXPIRED' },
		{ label: 'Mismatch', state: 'MISMATCH' }
	] as const;
	const fieldNames: Record<string, string> = { amount: 'amount', hours: 'expiry', note: 'note' };
	const stateNames: Record<string, string> = { PAID: 'Paid', FAILED: 'Failed', PENDING: 'Pending', EXPIRED: 'Expired', MISMATCH: 'Mismatch' };

	async function copy(url: string): Promise<void> {
		await navigator.clipboard.writeText(url);
		copied = url;
	}

	function linkStatus(link: (typeof data.links)[number]): string {
		if (link.revoked) return 'Revoked';
		if (link.expiresAt < Date.now()) return 'Expired';
		if (link.singleUse && link.usedOrderId) return 'Used';
		return link.singleUse ? 'Open, one payment' : 'Open, reusable';
	}
</script>

<svelte:head>
	<title>Payments</title>
</svelte:head>

<div class="admin">
	<header class="admin-head">
		<h1 class="admin-title">Payments</h1>
		<form method="POST" action="?/logout">
			<button class="button button-small" type="submit">Sign out</button>
		</form>
	</header>

	<dl class="tiles">
		<div class="tile tile-paid"><dt>Collected</dt><dd>₹{Rupees.format(data.totals.paidPaise)}</dd></div>
		<div class="tile"><dt>Paid</dt><dd>{data.totals.paidCount}</dd></div>
		<div class="tile"><dt>Failed</dt><dd>{data.totals.failedCount}</dd></div>
		<div class="tile"><dt>Pending</dt><dd>{data.totals.pendingCount}</dd></div>
	</dl>

	<section class="block">
		<nav class="filters" aria-label="Filter payments">
			{#each filters as filter (filter.label)}
				<a class="filter" href={filter.state ? `?state=${filter.state}` : '/admin'} aria-current={data.state === filter.state ? 'page' : undefined}>{filter.label}</a>
			{/each}
		</nav>

		{#if data.orders.length === 0}
			<p class="empty">No payments here yet. Share your pay page or create a link below.</p>
		{:else}
			<div class="scroll">
				<table class="table payments">
					<thead>
						<tr><th>When</th><th>Payer</th><th>Contact</th><th class="number">Amount</th><th>Method</th><th>State</th><th>Reason</th><th>Reference</th></tr>
					</thead>
					<tbody>
						{#each data.orders as order (order.orderId)}
							<tr>
								<td>{Rupees.when(order.createdAt)}</td>
								<td>{order.payerName}{#if order.note}<span class="sub">{order.note}</span>{/if}</td>
								<td>{order.payerPhone}{#if order.payerEmail}<span class="sub">{order.payerEmail}</span>{/if}</td>
								<td class="number">₹{Rupees.format(order.amountPaise)}</td>
								<td>{Method.name(order.lastPayment?.method)}<span class="sub">{order.gateway}</span></td>
								<td><span class="chip chip-{order.state.toLowerCase()}">{stateNames[order.state]}</span></td>
								<td>{order.state === 'PAID' ? '' : (order.lastPayment?.message ?? '')}</td>
								<td>{order.lastPayment?.bankReference ?? order.lastPayment?.paymentId ?? ''}<span class="sub">{order.orderId}</span></td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if data.older}
				<p><a href="?{data.state ? `state=${data.state}&` : ''}before={data.older}">Older payments</a></p>
			{/if}
		{/if}
	</section>

	<section class="block">
		<h2 class="block-title">Create a fixed-amount link</h2>
		<form class="form link-form" method="POST" action="?/createLink">
			<label class="field">
				<span class="field-name">Amount in rupees</span>
				<input class="input" name="amount" inputmode="decimal" autocomplete="off" required maxlength="12" />
			</label>
			<label class="field">
				<span class="field-name">What is it for? <span class="optional">optional</span></span>
				<input class="input" name="note" autocomplete="off" maxlength="140" />
			</label>
			<label class="field">
				<span class="field-name">Valid for, in hours</span>
				<input class="input" name="hours" inputmode="numeric" autocomplete="off" required value="72" maxlength="3" />
			</label>
			<label class="check">
				<input type="checkbox" name="singleUse" checked />
				<span>Accept one payment only</span>
			</label>
			<button class="button button-pay" type="submit">Create link</button>
		</form>
		{#if badField}
			<p class="alert" role="alert">Check the {fieldNames[badField] ?? 'details'}. Amount must be within your gateway's minimum and your cap; expiry is 1 to 720 hours.</p>
		{/if}
		{#if created}
			<p class="created">
				<span class="created-url">{created}</span>
				<button class="button button-small" type="button" onclick={() => copy(created)}>{copied === created ? 'Copied' : 'Copy link'}</button>
			</p>
		{/if}

		{#if stillOpen > 0}
			<p class="alert" role="alert">The link is revoked, but {stillOpen} payment already started on it could not be cancelled at the payment gateway. It can still be paid until it expires there.</p>
		{/if}

		{#if data.links.length > 0}
			<div class="scroll">
				<table class="table">
					<thead>
						<tr><th>Created</th><th class="number">Amount</th><th>For</th><th>Expires</th><th>Status</th><th></th></tr>
					</thead>
					<tbody>
						{#each data.links as link (link.id)}
							<tr>
								<td>{Rupees.when(link.createdAt)}</td>
								<td class="number">₹{Rupees.format(link.amountPaise)}</td>
								<td>{link.note ?? ''}</td>
								<td>{Rupees.when(link.expiresAt)}</td>
								<td>{linkStatus(link)}</td>
								<td class="row-actions">
									{#if !link.revoked}
										<button class="button button-small" type="button" onclick={() => copy(link.url)}>{copied === link.url ? 'Copied' : 'Copy'}</button>
									{/if}
									{#if link.expiresAt > Date.now()}
										<form method="POST" action="?/revokeLink">
											<input type="hidden" name="id" value={link.id} />
											<button class="button button-small button-danger" type="submit">Revoke</button>
										</form>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	<section class="block">
		<h2 class="block-title">Page colour</h2>
		<p class="fineprint">Everyone who opens your pay page, links and invoices sees this colour.</p>
		<form class="swatches" method="POST" action="?/setTheme" use:enhance>
			{#each Object.entries(Theme.names) as [id, name] (id)}
				<button class="swatch" data-theme={id} type="submit" name="theme" value={id} aria-pressed={data.theme === id}>{name}</button>
			{/each}
		</form>
	</section>
</div>
