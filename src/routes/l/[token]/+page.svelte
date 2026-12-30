<script lang="ts">
	import PayCard from '#lib/PayCard.svelte';

	let { data } = $props();
</script>

<svelte:head>
	<title>Pay {data.payee}</title>
</svelte:head>

<PayCard config={data} locked={data.locked} initial={data.initial} />
