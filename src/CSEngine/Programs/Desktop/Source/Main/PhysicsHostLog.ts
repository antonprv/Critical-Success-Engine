// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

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
	return { Time: record.Time, Severity: record.Severity, Category: "Physics", Message: record.Message };
}
function postPhysicsHostLog(env, data, fetchImpl) {
	const target = physicsLogTarget(env);
	const record = physicsHostRecord(data);
	if (!target || !record || typeof fetchImpl !== "function") return;
	void Promise.resolve(fetchImpl(target.url, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"X-CSE-Log-Session": target.token,
		},
		body: JSON.stringify({ records: [record] }),
	})).catch(function () { return undefined; });
}
`;
