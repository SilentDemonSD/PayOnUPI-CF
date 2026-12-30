<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>{page.status}</title>
</svelte:head>

<article class="prose">
	<h1>{page.status === 404 ? 'Nothing to pay here' : 'This page is not working'}</h1>
	<p>{page.status === 404 ? 'The link is wrong, expired or was withdrawn. Ask for a new one.' : 'Nothing was charged. Try again in a minute.'}</p>
	<p><a href="/">Go to the pay page</a></p>
</article>
