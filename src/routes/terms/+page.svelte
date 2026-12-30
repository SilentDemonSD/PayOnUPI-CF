<script lang="ts">
	let { data } = $props();
</script>

<svelte:head>
	<title>Terms and conditions</title>
</svelte:head>

<article class="prose">
	<h1>Terms and conditions</h1>
	<p>By paying through this site you agree to the points below.</p>
	<ol>
		<li>This site takes payments for work and services provided by {data.payee}. All amounts are in Indian rupees.</li>
		<li>Pay only the amount you agreed with {data.payee}. You are responsible for entering the correct amount and details.</li>
		<li>Payments are processed by {data.processor}. Card, UPI and bank details are entered in {data.processor}'s own page and are never seen or stored by this site.</li>
		<li>A payment counts as received only after {data.processor} confirms it. An invoice is created automatically for every confirmed payment.</li>
		<li>If a payment fails but your bank shows a debit, the bank reverses it on its own, usually within 5 to 7 working days.</li>
		<li>Payments for work already delivered are final. If you paid by mistake or paid twice, message the contact below with your order number and the extra amount is returned to the original payment method.</li>
		<li>Your name, mobile number and email are stored only to match payments to clients and are shared only with {data.processor} to process the payment. They are never sold.</li>
		<li>You must not use this site for fraud, money laundering, stolen payment methods or any unlawful purpose. Such payments may be reported and reversed.</li>
		<li>The site is provided as it is. {data.payee} is not liable for delays or failures caused by banks, payment networks or {data.processor}, and any liability is limited to the amount you paid.</li>
		<li>These terms are governed by the laws of India and may be updated at any time. The version shown on this page on the day you pay applies to that payment.</li>
	</ol>
</article>
