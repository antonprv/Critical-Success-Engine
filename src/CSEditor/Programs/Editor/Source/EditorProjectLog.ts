// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export interface FEditorProjectLogRecord {
	Sequence: number;
	Time: string;
	Severity: string;
	Category: string;
	Message: string;
	Project: string;
	Session?: string;
	Origin?: "CSharp" | "NativePhysics";
	SourceFile?: string;
	SourceLine?: number;
	Stack?: string;
}

export interface FEditorProjectLogSnapshot {
	server: number;
	records: readonly FEditorProjectLogRecord[];
	dropped?: number;
}

export interface IEditorProjectLogHost {
	ReadProjectLogs?(file: string): Promise<FEditorProjectLogSnapshot | null>;
}

/** The console shows the descriptor file name, not its directory. */
export function ProjectLogConsoleLine(record: FEditorProjectLogRecord): string {
	let name = record.Project;
	for (const part of record.Project.split(/[/\\]/u)) {
		if (part.length > 0) name = part;
	}
	let message = record.Message;
	if (record.SourceFile && record.SourceLine && !message.includes(record.SourceFile)) {
		message += ` [Source: ${record.SourceFile}:${record.SourceLine}]`;
	}
	const stack = record.Stack?.replace(/\s+/gu, " ").trim();
	if (stack && !message.replace(/\s+/gu, " ").includes(stack)) message += ` [Stack: ${stack}]`;
	return `[${record.Severity}] ${record.Category} (${name}): ${message}`;
}

/** Appends each new project-server record once. It does not change the status bar. */
export class CSEditorProjectLog {
	private _version = 0;
	private _timer: ReturnType<typeof setTimeout> | undefined;
	private _server: number | null = null;
	private _sequence = 0;
	private _dropped = 0;
	private _unavailable = false;

	public constructor(private readonly _report: (line: string, record?: FEditorProjectLogRecord) => void) {}

	public SetProject(file?: string, host?: IEditorProjectLogHost): void {
		const version = ++this._version;
		if (this._timer !== undefined) clearTimeout(this._timer);
		this._timer = undefined;
		this._server = null;
		this._sequence = 0;
		this._dropped = 0;
		this._unavailable = false;
		const read = host?.ReadProjectLogs;
		if (file && read) void this.PollInternal(() => read.call(host, file), version);
	}

	private async PollInternal(
		read: () => Promise<FEditorProjectLogSnapshot | null>, version: number,
	): Promise<void> {
		try {
			let snapshot: FEditorProjectLogSnapshot | null;
			try { snapshot = await read(); }
			catch (error) {
				if (version === this._version) this.UnavailableInternal(String(error));
				return;
			}
			if (version !== this._version) return;
			if (snapshot) this.ObserveInternal(snapshot);
			else if (this._server !== null) this.UnavailableInternal("The project server is no longer available.");
		} finally {
			if (version === this._version) {
				this._timer = setTimeout(() => {
					this._timer = undefined;
					void this.PollInternal(read, version);
				}, 500);
			}
		}
	}

	private UnavailableInternal(detail: string): void {
		if (this._unavailable) return;
		this._unavailable = true;
		this._report(`Project log unavailable: ${detail}`);
	}

	private ObserveInternal(snapshot: FEditorProjectLogSnapshot): void {
		if (this._server !== snapshot.server) {
			this._server = snapshot.server;
			this._sequence = 0;
			this._dropped = 0;
		}
		this._unavailable = false;
		for (const record of snapshot.records) {
			if (!Number.isSafeInteger(record.Sequence) || record.Sequence <= this._sequence) continue;
			this._sequence = record.Sequence;
			this._report(ProjectLogConsoleLine(record), record);
		}
		const dropped = snapshot.dropped;
		if (typeof dropped !== "number" || !Number.isSafeInteger(dropped)
			|| dropped <= this._dropped) return;
		this._dropped = dropped;
		const noun = dropped === 1 ? "record" : "records";
		this._report(`Project log dropped ${dropped} older ${noun}.`);
	}
}
