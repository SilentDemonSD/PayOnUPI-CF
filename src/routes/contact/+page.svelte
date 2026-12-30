<script lang="ts">
	let { data } = $props();
	const address = $derived(data.contact?.includes('@') && !data.contact.includes('/') ? `mailto:${data.contact}` : data.contact);
</script>

<svelte:head>
	<title>Contact</title>
</svelte:head>

<article class="prose">
	<h1>Contact</h1>
	{#if data.contact}
		<p>Reach {data.payee}: <a href={address} rel="noopener noreferrer">{data.contact.replace('https://', '')}</a></p>
	{:else}
		<p>Reply to the message that brought you here to reach {data.payee}.</p>
	{/if}
</article>
