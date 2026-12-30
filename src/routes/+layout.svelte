<script lang="ts">
	import '@fontsource-variable/bricolage-grotesque/opsz.css';
	import '@fontsource/instrument-serif/latin-400-italic.css';
	import '#lib/styles.css';
	import { Motion } from '#lib/Motion.ts';

	let { children } = $props();
</script>

<div class="aura" aria-hidden="true" use:Motion.aura></div>
<div class="frame">
	{@render children()}
</div>
<footer class="footer">
	<a href="/">Pay</a>
	<a href="/terms">Terms</a>
	<a href="/contact">Contact</a>
</footer>
