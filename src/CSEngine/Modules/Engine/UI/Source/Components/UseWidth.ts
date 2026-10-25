// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { onMounted, onUnmounted, ref, type Ref } from "vue";

/** An element's width in pixels, kept up to date (800 until it is laid out, or where nothing lays it out). */
export function UseWidth(element: Ref<HTMLElement | SVGElement | null>): Ref<number> {
	const fallback = 800;
	const width = ref(fallback);
	let observer: ResizeObserver | null = null;
	onMounted(() => {
		const measure = () => { width.value = element.value!.clientWidth || fallback; };
		measure();
		if (typeof ResizeObserver !== "undefined") {
			observer = new ResizeObserver(measure);
			observer.observe(element.value!);
		}
	});
	onUnmounted(() => observer?.disconnect());
	return width;
}
