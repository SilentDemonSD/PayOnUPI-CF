<script lang="ts">
	import { Method, Rupees } from '#lib/format.ts';
	import { Share } from '#lib/Share.ts';

	let { data } = $props();
	let copied = $state(false);

	const invoice = $derived(data.invoice);
	const amount = $derived(Rupees.format(invoice.amountPaise));

	async function share(): Promise<void> {
		const outcome = await Share.send({ title: `Invoice from ${data.payee}`, text: `Paid ₹${amount} to ${data.payee}`, url: location.href });
		copied = outcome === 'copied';
	}
</script>

<svelte:head>
	<title>Invoice {invoice.orderId}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main class="invoice">
	<header class="invoice-head">
		<div>
			<h1 class="invoice-title">Invoice</h1>
			<p class="invoice-number">{invoice.orderId}</p>
		</div>
		<span class="chip chip-paid">Paid</span>
	</header>

	<dl class="invoice-parties">
		<div><dt>From</dt><dd>{data.payee}</dd></div>
		<div><dt>Billed to</dt><dd>{invoice.payerName}</dd></div>
		<div><dt>Paid on</dt><dd>{Rupees.when(invoice.paidAt)}</dd></div>
	</dl>

	<table class="table invoice-lines">
		<thead>
			<tr><th>Description</th><th class="number">Amount</th></tr>
		</thead>
		<tbody>
			<tr><td>{invoice.note ?? `Payment to ${data.payee}`}</td><td class="number">₹{amount}</td></tr>
		</tbody>
		<tfoot>
			<tr><th>Total paid</th><td class="number invoice-total">₹{amount}</td></tr>
		</tfoot>
	</table>

	<dl class="facts">
		{#if invoice.method}<dt>Paid with</dt><dd>{Method.name(invoice.method)}</dd>{/if}
		{#if invoice.reference}<dt>Bank reference</dt><dd>{invoice.reference}</dd>{/if}
		<dt>Processed by</dt><dd>{invoice.processor}</dd>
	</dl>

	<p class="fineprint">Created automatically when the payment was confirmed. This is a payment invoice, not a GST tax invoice.</p>

	<div class="actions screen-only">
		<button class="button button-pay" type="button" onclick={() => print()}>Save as PDF</button>
		<button class="button" type="button" onclick={share}>{copied ? 'Link copied' : 'Share'}</button>
	</div>
</main>
