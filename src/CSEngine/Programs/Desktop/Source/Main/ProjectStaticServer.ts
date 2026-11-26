// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, resolve, sep } from "node:path";

export const MimeTypes: Record<string, string> = {
	".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8", ".json": "application/json", ".csedata": "application/json", ".map": "application/json",
	".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp",
	".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
};

/**
 * What makes a game's page cross-origin isolated (`crossOriginIsolated`): its workers may then share memory
 * (SharedArrayBuffer - the desktop transport, docs/transport-design.md 3.1). `credentialless`, not `require-corp`: a
 * resource from elsewhere still loads (without credentials) instead of being blocked for lacking its own header.
 */
export const IsolationHeaders = {
	"Cross-Origin-Opener-Policy": "same-origin",
	"Cross-Origin-Embedder-Policy": "credentialless",
} as const;

/** Serves a folder on 127.0.0.1 (a game's workers and wasm need http, not file://). Port 0: any free one. */
export async function ServeDirectory(root: string): Promise<{ Url: string; Server: Server; }> {
	const base = resolve(root);
	const server = createServer((request, response) => {
		void (async () => {
			try {
				const path = decodeURIComponent(request.url!.split("?")[0]!); // a server request always has its url
				const file = resolve(base, `.${path.endsWith("/") ? `${path}index.html` : path}`);
				if (file !== base && !file.startsWith(base + sep)) { response.writeHead(403).end(); return; }
				const body = await readFile(file);
				response.writeHead(200, { "Content-Type": MimeTypes[extname(file).toLowerCase()] ?? "application/octet-stream", ...IsolationHeaders }).end(body);
			} catch {
				response.writeHead(404).end();
			}
		})();
	});
	await new Promise<void>((resolveListening, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			server.off("error", reject);
			resolveListening();
		});
	});
	return { Url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, Server: server };
}

/** Owns in-flight and listening servers for the lifetime of a project runner. */
export class CSProjectStaticServers {
	private readonly _servers = new Map<string, Promise<Awaited<ReturnType<typeof ServeDirectory>>>>();

	public async Start(directory: string): Promise<string> {
		let pending = this._servers.get(directory);
		if (!pending) {
			pending = ServeDirectory(directory).catch((error: unknown) => {
				this._servers.delete(directory);
				throw error;
			});
			this._servers.set(directory, pending);
		}
		return (await pending).Url;
	}

	public Dispose(): void {
		for (const pending of this._servers.values()) {
			void pending.then(({ Server: server }) => server.close(), () => undefined);
		}
		this._servers.clear();
	}
}

/** @deprecated Use CSProjectStaticServers. */
export { CSProjectStaticServers as ProjectStaticServers };
