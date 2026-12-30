<script lang="ts">
	import Turnstile from '#lib/Turnstile.svelte';

	let { data, form } = $props();
</script>

<svelte:head>
	<title>Admin sign in</title>
</svelte:head>

<article class="signin">
	<h1 class="signin-title">Admin sign in</h1>
	<form class="form" method="POST">
		<label class="field">
			<span class="field-name">Admin key</span>
			<input class="input" name="key" type="password" autocomplete="current-password" required maxlength="200" />
		</label>
		<Turnstile siteKey={data.siteKey} />
		{#if form?.failed}
			<p class="alert" role="alert">Sign-in failed. Check the key. After five wrong tries, wait 15 minutes.</p>
		{/if}
		<button class="button button-pay" type="submit">Sign in</button>
	</form>
</article>
