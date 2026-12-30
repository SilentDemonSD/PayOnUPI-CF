<script lang="ts">
	import { onMount } from 'svelte';

	type TurnstileApi = {
		render(target: HTMLElement, options: Record<string, unknown>): string;
		reset(widgetId: string): void;
		remove(widgetId: string): void;
	};

	let { siteKey, token = $bindable('') }: { siteKey: string; token?: string } = $props();
	let host: HTMLDivElement;
	let widgetId: string | null = null;

	const api = () => (window as unknown as { turnstile?: TurnstileApi }).turnstile;

	export function reset(): void {
		token = '';
		if (widgetId !== null) api()?.reset(widgetId);
	}

	function mount(): void {
		if (!host?.isConnected || widgetId !== null) return;
		widgetId =
			api()?.render(host, {
				sitekey: siteKey,
				theme: 'dark',
				callback: (value: string) => (token = value),
				'expired-callback': () => (token = ''),
				'error-callback': () => (token = '')
			}) ?? null;
	}

	onMount(() => {
		if (api()) mount();
		else load();
		return () => {
			if (widgetId !== null) api()?.remove(widgetId);
			widgetId = null;
		};
	});

	function load(): void {
		const script = document.createElement('script');
		script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
		script.async = true;
		script.onload = mount;
		document.head.append(script);
	}
</script>

<div class="turnstile" bind:this={host}></div>
