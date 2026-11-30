// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import * as fs from "node:fs";
import { randomUUID } from "node:crypto";
import type { FProjectWriteResult } from "./ProjectStore";

export type FAtomicProjectWriteIO = Pick<typeof fs, "statSync" | "readFileSync" | "writeFileSync" | "renameSync" | "unlinkSync" | "openSync" | "closeSync"> & { randomUUID: typeof randomUUID };

const DefaultIO: FAtomicProjectWriteIO = { ...fs, randomUUID };

function ErrorCode(error: unknown): string {
	const code = (error as { code?: unknown } | null)?.code;
	return typeof code === "string" && /^[A-Z][A-Z0-9_]{1,31}$/.test(code) ? code : "UNKNOWN";
}

function Conflict(): FProjectWriteResult {
	return { Error: "The file changed on disk. Reopen it before saving.", Code: "conflict" };
}

/** Internal storage operation. The caller must validate the provider and resolved path. */
export function WriteAtomicProjectText(full: string, path: string, text: string, expected: string, io: FAtomicProjectWriteIO = DefaultIO): FProjectWriteResult {
	const temporary = full + "." + io.randomUUID() + ".tmp";
	let owned = false;
	let phase = "checking file";
	let result: FProjectWriteResult;
	let closeFailure = "";
	try {
		if (!io.statSync(full).isFile()) return { Error: "That path is not allowed.", Code: "denied" };
		if (io.readFileSync(full, "utf8") !== expected) return Conflict();
		phase = "creating temporary file";
		const fd = io.openSync(temporary, "wx");
		owned = true;
		phase = "writing temporary file";
		let written = false;
		try {
			io.writeFileSync(fd, text, "utf8");
			written = true;
		} finally {
			try { io.closeSync(fd); }
			catch (error) {
				if (written) { phase = "closing temporary file"; throw error; }
				closeFailure = " Temporary file close failed (" + ErrorCode(error) + ").";
			}
		}
		phase = "checking file version";
		if (io.readFileSync(full, "utf8") !== expected) result = Conflict();
		else {
			phase = "replacing file";
			io.renameSync(temporary, full);
			owned = false;
			result = { Path: path };
		}
	} catch (error) {
		const code = ErrorCode(error);
		const hint = phase === "replacing file" && ["EPERM", "EACCES", "EBUSY"].includes(code)
			? " Close any application locking the file and retry." : "";
		result = { Error: "The file could not be saved (" + phase + ": " + code + "). Your changes are still open." + hint + closeFailure, Code: "io" };
	}
	if (owned) {
		try { io.unlinkSync(temporary); }
		catch (error) {
			const code = ErrorCode(error);
			if (code !== "ENOENT" && "Error" in result) result.Error += " Temporary file cleanup failed (" + code + ").";
		}
	}
	return result;
}
