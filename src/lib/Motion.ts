import { gsap } from 'gsap';

type Bound = { destroy(): void };

export class Motion {
	static readonly #calm = '(prefers-reduced-motion: no-preference)';
	static readonly #mouse = '(prefers-reduced-motion: no-preference) and (hover: hover) and (pointer: fine)';

	static #when(query: string, node: Element, build: () => void | (() => void)): Bound {
		const media = gsap.matchMedia(node);
		media.add(query, build);
		return { destroy: () => media.revert() };
	}

	static ticket(node: HTMLElement): Bound {
		return Motion.#when(`${Motion.#mouse} and (min-width: 52.0625rem)`, node, () => {
			gsap.set(node, { rotation: -2.5, transformPerspective: 900 });
			const tiltX = gsap.quickTo(node, 'rotationX', { duration: 0.5, ease: 'power3.out' });
			const tiltY = gsap.quickTo(node, 'rotationY', { duration: 0.5, ease: 'power3.out' });
			let box = node.getBoundingClientRect();
			const enter = () => (box = node.getBoundingClientRect());
			const move = (event: PointerEvent) => {
				tiltY(((event.clientX - box.left) / box.width - 0.5) * 14);
				tiltX((0.5 - (event.clientY - box.top) / box.height) * 10);
			};
			const rest = () => {
				tiltX(0);
				tiltY(0);
			};
			node.addEventListener('pointerenter', enter);
			node.addEventListener('pointermove', move);
			node.addEventListener('pointerleave', rest);
			return () => {
				node.removeEventListener('pointerenter', enter);
				node.removeEventListener('pointermove', move);
				node.removeEventListener('pointerleave', rest);
			};
		});
	}

	static magnet(node: HTMLElement): Bound {
		return Motion.#when(Motion.#mouse, node, () => {
			const pullX = gsap.quickTo(node, 'x', { duration: 0.4, ease: 'power3.out' });
			const pullY = gsap.quickTo(node, 'y', { duration: 0.4, ease: 'power3.out' });
			const move = (event: PointerEvent) => {
				const box = node.getBoundingClientRect();
				pullX((event.clientX - box.left - box.width / 2) * 0.12);
				pullY((event.clientY - box.top - box.height / 2) * 0.3);
			};
			const rest = () => {
				pullX(0);
				pullY(0);
			};
			node.addEventListener('pointermove', move);
			node.addEventListener('pointerleave', rest);
			return () => {
				node.removeEventListener('pointermove', move);
				node.removeEventListener('pointerleave', rest);
			};
		});
	}

	static aura(node: HTMLElement): Bound {
		return Motion.#when(Motion.#mouse, node, () => {
			gsap.set(node, { left: 0, top: 0, xPercent: -50, yPercent: -50, x: innerWidth * 0.78, y: innerHeight * 0.12 });
			const place = gsap.quickSetter(node, 'css') as (position: { x: number; y: number }) => void;
			const move = (event: PointerEvent) => place({ x: event.clientX, y: event.clientY });
			addEventListener('pointermove', move, { passive: true });
			return () => removeEventListener('pointermove', move);
		});
	}

	static bump(node: HTMLElement, _value: unknown): Bound & { update(value: unknown): void } {
		const calm = matchMedia(Motion.#calm);
		return {
			update: () => {
				if (calm.matches) gsap.fromTo(node, { scale: 1.07 }, { scale: 1, duration: 0.4, ease: 'back.out(3)', overwrite: true });
			},
			destroy: () => gsap.killTweensOf(node)
		};
	}
}
