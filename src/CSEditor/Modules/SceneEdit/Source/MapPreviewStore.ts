// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ReadMapDocument } from "../../../../CSEngine/Core/Source/Engine/Scenes/MapDocument";

export const MapPreviewLimit = 16 * 1024 * 1024;
const PngPrefix = "data:image/png;base64,";
const PngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function PreviewPath(root: string, mapText: string): string {
	const id = createHash("sha256").update(ReadMapDocument(mapText).id).digest("hex");
	const saved = join(realpathSync(root), "Saved");
	const folder = join(saved, "MapPreviews");
	const file = join(folder, `${id}.png`);
	for (const path of [saved, folder, file]) {
		if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
			throw new Error("Map preview storage cannot use symbolic links.");
		}
	}
	return file;
}

function IsPng(bytes: Buffer): boolean {
	return bytes.length >= 33 && bytes.subarray(0, 8).equals(PngSignature);
}

export function ReadMapPreview(root: string, mapText: string): string | undefined {
	try {
		const file = PreviewPath(root, mapText);
		const stat = lstatSync(file, { throwIfNoEntry: false });
		if (!stat?.isFile() || stat.size > MapPreviewLimit) return undefined;
		const bytes = readFileSync(file);
		return IsPng(bytes) ? PngPrefix + bytes.toString("base64") : undefined;
	} catch {
		return undefined;
	}
}

export function SaveMapPreview(root: string, mapText: string, image: string): boolean {
	if (!image.startsWith(PngPrefix)) return false;
	const encoded = image.slice(PngPrefix.length);
	const bytes = Buffer.from(encoded, "base64");
	if (bytes.length > MapPreviewLimit || !IsPng(bytes) || bytes.toString("base64") !== encoded) return false;
	try {
		const file = PreviewPath(root, mapText);
		mkdirSync(dirname(file), { recursive: true });
		const temporary = `${file}.${randomUUID()}.tmp`;
		try {
			writeFileSync(temporary, bytes, { flag: "wx" });
			renameSync(temporary, file);
		} finally {
			rmSync(temporary, { force: true });
		}
		return true;
	} catch {
		return false;
	}
}
