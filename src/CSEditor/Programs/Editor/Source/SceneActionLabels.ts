// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Authoring labels use the renderer language until the Editor gains a language selector. */
export function EntityActionLabel(language = navigator.language): string {
	return /^ru(?:-|$)/i.test(language) ? "Добавить сущность" : "Add Entity";
}

export function ComponentActionLabel(language = navigator.language): string {
	return /^ru(?:-|$)/i.test(language) ? "Добавить компонент" : "Add Component";
}
