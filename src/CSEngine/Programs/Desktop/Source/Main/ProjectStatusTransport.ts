// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Only the runner's already-announced loopback endpoint is passed here. Never follow redirects. */
export async function ReadProjectStatusResponse(
	url: string, endpoint: string, label: string, limit: number,
	acceptedStatuses: readonly number[] = [200],
	method: "GET" | "POST" = "GET",
): Promise<{ status: number; value: unknown; }> {
	const response = await fetch(new URL(endpoint, url), {
		method, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(2000),
	});
	if (!acceptedStatuses.includes(response.status)
		|| !response.headers.get("content-type")?.startsWith("application/json")
		|| !response.body) {
		await response.body?.cancel();
		throw new Error("The " + label + " endpoint did not return JSON.");
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > limit) throw new Error("The " + label + " response is too large.");
			chunks.push(value);
		}
	} finally { await reader.cancel(); }
	return {
		status: response.status,
		value: JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown,
	};
}

export async function ReadProjectStatusJson(
	url: string, endpoint: string, label: string, limit: number,
): Promise<unknown> {
	return (await ReadProjectStatusResponse(url, endpoint, label, limit)).value;
}
