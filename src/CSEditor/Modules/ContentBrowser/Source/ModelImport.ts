// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Validates a self-contained glTF or GLB before preserving its original bytes. */
export function ValidateModelImport(name: string, bytes: Uint8Array): string | null {
	if (!/^[^\\/]+\.(gltf|glb)$/i.test(name)) return "Choose a glTF or GLB file.";
	let json: string;
	try {
		if (/\.glb$/i.test(name)) {
			if (bytes.length < 20) return "That GLB file is incomplete.";
			const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
			if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== bytes.length) return "That GLB file is invalid.";
			const length = view.getUint32(12, true);
			if (view.getUint32(16, true) !== 0x4e4f534a || length % 4 !== 0 || length > bytes.length - 20) return "That GLB file is invalid.";
			json = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(20, 20 + length)).trim();
			let offset = 20 + length;
			while (offset < bytes.length) {
				if (bytes.length - offset < 8) return "That GLB file is invalid.";
				const chunkLength = view.getUint32(offset, true);
				if (chunkLength % 4 !== 0 || chunkLength > bytes.length - offset - 8) return "That GLB file is invalid.";
				offset += 8 + chunkLength;
			}
		} else json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		const document = JSON.parse(json) as { asset?: { version?: unknown }; buffers?: unknown; images?: unknown; };
		if (document?.asset?.version !== "2.0") return "That file is not glTF 2.0.";
		for (const items of [document.buffers, document.images]) {
			if (items === undefined) continue;
			if (!Array.isArray(items)) return "That glTF file is invalid.";
			for (const item of items) {
				if (!item || typeof item !== "object" || Array.isArray(item)) return "That glTF file is invalid.";
				const uri = (item as { uri?: unknown }).uri;
				if (uri !== undefined && (typeof uri !== "string" || !uri.startsWith("data:"))) return "Import a self-contained glTF or GLB file.";
			}
		}
		return null;
	} catch { return "That glTF file is invalid."; }
}
