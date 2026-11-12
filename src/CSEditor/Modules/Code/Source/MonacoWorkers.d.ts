// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

declare module "*editor.worker.js?worker" {
	const WorkerFactory: new () => Worker;
	export default WorkerFactory;
}

declare module "*css.worker.js?worker" {
	const WorkerFactory: new () => Worker;
	export default WorkerFactory;
}

declare module "*html.worker.js?worker" {
	const WorkerFactory: new () => Worker;
	export default WorkerFactory;
}

declare module "*json.worker.js?worker" {
	const WorkerFactory: new () => Worker;
	export default WorkerFactory;
}

declare module "*ts.worker.js?worker" {
	const WorkerFactory: new () => Worker;
	export default WorkerFactory;
}
