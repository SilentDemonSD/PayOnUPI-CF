<script lang="ts">
	import PayCard from '#lib/PayCard.svelte';

	let { data } = $props();
</script>

<svelte:head>
	<title>Pay {data.payee}</title>
</svelte:head>

<PayCard config={data} locked={null} initial={null} />
