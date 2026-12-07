// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ProjectLogMaxBody } from "../../../../Core/Source/Logging/ProjectLogLimits";

/**
 * Parent-side project log for the native physics process. The child
 * does not receive the host session or a page Play credential.
 */
export const PhysicsHostLogShell = String.raw`
function physicsLogTarget(env) {
	const url = env.CSE_PHYSICS_LOG_URL;
	const token = env.CSE_PHYSICS_LOG_SESSION;
	if (typeof url !== "string" || typeof token !== "string") return null;
	const loopback = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/__cse\/logs$/u;
	if (!loopback.test(url) || !/^[a-f0-9]{64}$/u.test(token)) return null;
	return { url: url, token: token };
}
function physicsChildEnv(env) {
	const child = { ...env };
	delete child.CSE_PHYSICS_LOG_URL;
	delete child.CSE_PHYSICS_LOG_SESSION;
	for (const key of Object.keys(child)) {
		const value = child[key];
		if (typeof value === "string" && value.includes("cse-log-session")) {
			delete child[key];
		}
	}
	return child;
}
function physicsHostRecord(data) {
	const record = data && data.csePhysicsLog;
	if (!record || typeof record !== "object" || Array.isArray(record)) return null;
	const keys = Object.keys(record).sort().join(",");
	if (keys !== "Category,Message,Severity,Time") return null;
	if (record.Category !== "Physics") return null;
	const levels = ["Debug", "Info", "Warning", "Error"];
	if (!levels.includes(record.Severity)) return null;
	if (typeof record.Time !== "string" || record.Time.length < 1 || record.Time.length > 40) return null;
	if (typeof record.Message !== "string" || record.Message.length < 1 || record.Message.length > 1024) return null;
	if (/[\u0000-\u001F\u007F]/u.test(record.Time + record.Message)) return null;
	return { Time: record.Time, Severity: record.Severity, Category: "Physics", Message: record.Message, Origin: "NativePhysics" };
}
function createPhysicsHostLog(env, fetchImpl, report) {
	const target = physicsLogTarget(env);
	const pending = [];
	const producer = target ? crypto.randomUUID() : null;
	let sequence = 1;
	let flight;
	let sending = 0;
	let dropped = 0;
	let failed = 0;
	let sealed = false;

	function deliveryFailed(count, reason) {
		if (failed === 0) report("Physics log delivery failed (" + reason + ").");
		failed += count;
	}

	async function flush() {
		while (pending.length > 0) {
			let count = Math.min(16, pending.length);
			let body = JSON.stringify({ records: pending.slice(0, count) });
			while (Buffer.byteLength(body, "utf8") > ${ProjectLogMaxBody} && count > 1) {
				count--;
				body = JSON.stringify({ records: pending.slice(0, count) });
			}
			const records = pending.splice(0, count);
			sending = records.length;
			const batch = producer + ":" + sequence;
			let reason = "transport error";
			let acknowledged = false;
			for (let attempt = 0; attempt < 2; attempt++) {
				try {
					const response = await fetchImpl(target.url, {
						method: "POST",
						redirect: "error",
						signal: AbortSignal.timeout(1000),
						headers: {
							"Content-Type": "application/json",
							"X-CSE-Log-Session": target.token,
							"X-CSE-Log-Batch": batch,
						},
						body,
					});
					response.body?.cancel().catch(() => undefined);
					if (response.ok) { acknowledged = true; break; }
					reason = "HTTP " + response.status;
					if (response.status !== 503 && response.status !== 429 && response.status !== 500) break;
				} catch {
					reason = "transport error";
				}
			}
			sending = 0;
			if (acknowledged) {
				sequence++;
			} else {
				// The receiver may have committed the failed batch. Never reuse
				// its sequence for a different body or skip past it.
				deliveryFailed(records.length + pending.length, reason);
				pending.length = 0;
				break;
			}
		}
	}

	function start() {
		flight ??= Promise.resolve().then(flush).finally(() => {
			flight = undefined;
			if (pending.length > 0) start();
		});
	}

	return {
		enqueue(data) {
			if (!target || sealed) return;
			const record = physicsHostRecord(data);
			if (!record) return;
			if (failed || pending.length + sending >= 64) {
				dropped++;
				return;
			}
			pending.push(record);
			start();
		},
		async drain() {
			if (sealed) {
				while (flight) await flight;
				return;
			}
			sealed = true;
			while (flight) await flight;
			if (dropped) report("Physics log dropped " + dropped + " records.");
			if (failed) report("Physics log delivery was not fully acknowledged (" + failed + " records).");
		},
	};
}
`;
