// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import * as fs from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { WriteAtomicProjectText, type FAtomicProjectWriteIO } from "../../../Modules/ContentBrowser/Source/AtomicProjectText";

function Fixture(run: (root: string, file: string, io: FAtomicProjectWriteIO) => void): void {
	const root = fs.mkdtempSync(join(tmpdir(), "cse-write-fault-"));
	try {
		fs.mkdirSync(join(root, "Content"));
		const file = join(root, "Content/Lock.csemap");
		fs.writeFileSync(file, "original", "utf8");
		run(root, file, { ...fs, randomUUID });
	} finally { fs.rmSync(root, { recursive: true, force: true }); }
}

function Fault(code: string): Error {
	return Object.assign(new Error("private absolute path must not appear"), { code });
}

it("reports a blocked atomic replacement and preserves the document for retry", () => Fixture((root, file, io) => {
	const result = WriteAtomicProjectText(file, "Content/Lock.csemap", "replacement", "original", { ...io,
		renameSync: () => { throw Fault("EPERM"); },
	});
	expect(result).toMatchObject({ Code: "io", Error: expect.stringContaining("EPERM") });
	expect(JSON.stringify(result)).not.toContain("private absolute path");
	expect(fs.readFileSync(file, "utf8")).toBe("original");
	expect(fs.readdirSync(join(root, "Content"))).toEqual(["Lock.csemap"]);
	expect(WriteAtomicProjectText(file, "Content/Lock.csemap", "replacement", "original", io)).toEqual({ Path: "Content/Lock.csemap" });
	expect(fs.readFileSync(file, "utf8")).toBe("replacement");
}));

it("does not hide the primary failure when owned temporary cleanup also fails", () => Fixture((root, file, io) => {
	const result = WriteAtomicProjectText(file, "Content/Lock.csemap", "replacement", "original", { ...io,
		renameSync: () => { throw Fault("EPERM"); },
		unlinkSync: () => { throw Fault("EBUSY"); },
	});
	expect(result).toMatchObject({ Code: "io", Error: expect.stringContaining("EPERM") });
	expect(result).toMatchObject({ Error: expect.stringContaining("cleanup") });
	expect(result).toMatchObject({ Error: expect.stringContaining("EBUSY") });
	expect(fs.readFileSync(file, "utf8")).toBe("original");
	expect(fs.readdirSync(join(root, "Content"))).toHaveLength(2);
}));

it("does not delete a temporary path it did not create", () => Fixture((_root, file, io) => {
	const id = "00000000-0000-4000-8000-000000000001";
	const foreign = file + "." + id + ".tmp";
	fs.writeFileSync(foreign, "foreign", "utf8");
	expect(WriteAtomicProjectText(file, "Content/Lock.csemap", "replacement", "original", { ...io, randomUUID: () => id })).toMatchObject({ Code: "io" });
	expect(fs.readFileSync(foreign, "utf8")).toBe("foreign");
	expect(fs.readFileSync(file, "utf8")).toBe("original");
}));

it("checks the expected version again after staging before replacing it", () => Fixture((root, file, io) => {
	const result = WriteAtomicProjectText(file, "Content/Lock.csemap", "replacement", "original", { ...io,
		writeFileSync: (path, data, options) => {
			io.writeFileSync(path, data, options);
			io.writeFileSync(file, "external revision", "utf8");
		},
	});
	expect(result).toMatchObject({ Code: "conflict" });
	expect(fs.readFileSync(file, "utf8")).toBe("external revision");
	expect(fs.readdirSync(join(root, "Content"))).toEqual(["Lock.csemap"]);
}));

it("cleans a partially written owned file and keeps both write and close failures", () => Fixture((root, file, io) => {
	const result = WriteAtomicProjectText(file, "Content/Lock.csemap", "replacement", "original", { ...io,
		writeFileSync: (fd, data, options) => {
			io.writeFileSync(fd, data, options);
			throw Fault("ENOSPC");
		},
		closeSync: fd => { io.closeSync(fd); throw Fault("EIO"); },
	});
	expect(result).toMatchObject({ Code: "io", Error: expect.stringContaining("writing temporary file: ENOSPC") });
	expect(result).toMatchObject({ Error: expect.stringContaining("close failed (EIO)") });
	expect(fs.readFileSync(file, "utf8")).toBe("original");
	expect(fs.readdirSync(join(root, "Content"))).toEqual(["Lock.csemap"]);
}));

it("does not replace the target if closing the staged file fails", () => Fixture((root, file, io) => {
	const result = WriteAtomicProjectText(file, "Content/Lock.csemap", "replacement", "original", { ...io,
		closeSync: fd => { io.closeSync(fd); throw Fault("EIO"); },
	});
	expect(result).toMatchObject({ Code: "io", Error: expect.stringContaining("closing temporary file: EIO") });
	expect(fs.readFileSync(file, "utf8")).toBe("original");
	expect(fs.readdirSync(join(root, "Content"))).toEqual(["Lock.csemap"]);
}));

it("sanitizes unknown errors and tolerates an already absent owned temporary file", () => Fixture((root, file, io) => {
	const result = WriteAtomicProjectText(file, "Content/Lock.csemap", "replacement", "original", { ...io,
		renameSync: temporary => { io.unlinkSync(temporary); throw Fault("private absolute path"); },
	});
	expect(result).toMatchObject({ Code: "io", Error: expect.stringContaining("replacing file: UNKNOWN") });
	expect(JSON.stringify(result)).not.toContain("private absolute path");
	expect(JSON.stringify(result)).not.toContain("cleanup failed");
	expect(fs.readFileSync(file, "utf8")).toBe("original");
	expect(fs.readdirSync(join(root, "Content"))).toEqual(["Lock.csemap"]);
}));
