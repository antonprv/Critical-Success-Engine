import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Stores the editor's bake trigger in the desktop profile, independently of the project and editor origin. */
export class CSLightingBakePreference {
	private readonly file: string;

	public constructor(private readonly profile: string) {
		this.file = join(profile, "editor-lighting-bake-mode");
	}

	public Read(): boolean {
		try {
			return readFileSync(this.file, "utf8") === "continuous\n";
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
			throw error;
		}
	}

	public Write(continuous: boolean): void {
		if (typeof continuous !== "boolean") throw new TypeError("Invalid lighting bake mode.");
		mkdirSync(this.profile, { recursive: true });
		const temporary = `${this.file}.${randomUUID()}.tmp`;
		try {
			writeFileSync(temporary, continuous ? "continuous\n" : "manual\n", { flag: "wx" });
			renameSync(temporary, this.file);
		} finally {
			rmSync(temporary, { force: true });
		}
	}
}

/** @deprecated Use CSLightingBakePreference. */
export { CSLightingBakePreference as LightingBakePreference };
