// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

interface IEditorProjectPreviewHost {
	PrepareGamePreview?(file: string): Promise<string>;
	BeginGamePreviewLog?(file: string): Promise<string>;
	EndGamePreviewLog?(file: string): Promise<void>;
}

/** Rejects preview responses after the editor has changed projects. */
export class CSEditorProjectPreview {
	private _file: string | null = null;
	private _version = 0;
	private _stopLogging: (() => Promise<void>) | undefined;

	public get File(): string | null { return this._file; }
	public get HasLogging(): boolean { return this._stopLogging !== undefined; }

	public SetProject(file?: string): void {
		this.StopLogging();
		this._version++;
		this._file = typeof file === "string" && file.length > 0 ? file : null;
	}

	public async Prepare(host?: IEditorProjectPreviewHost): Promise<string> {
		const file = this._file;
		const version = this._version;
		if (!file) throw new Error("Open a project before starting the game.");
		if (!host?.PrepareGamePreview) throw new Error("Game preview is not available in this host.");
		const url = await host.PrepareGamePreview(file);
		if (this._version !== version) throw new Error("The project changed while the game was starting.");
		return url;
	}

	public async StartLogging(url: string, host?: Pick<IEditorProjectPreviewHost, "BeginGamePreviewLog" | "EndGamePreviewLog">): Promise<string> {
		const file = this._file;
		const end = host?.EndGamePreviewLog;
		if (!file || !host?.BeginGamePreviewLog || !end) return url;
		const stop = () => end(file);
		this._stopLogging = stop;
		const sessionUrl = await host.BeginGamePreviewLog(file);
		if (this._stopLogging !== stop) throw new Error("The game preview was stopped.");
		const address = new URL(sessionUrl);
		address.hash = "";
		if (address.href !== new URL(url).href) throw new Error("The game server address changed before Play.");
		return sessionUrl;
	}

	public StopLogging(): void {
		void this.RevokeLogging().catch(() => console.warn("Could not close the game log session."));
	}

	public async RevokeLogging(): Promise<void> {
		const stop = this._stopLogging;
		this._stopLogging = undefined;
		await stop?.();
	}
}

/** @deprecated Use CSEditorProjectPreview. */
export { CSEditorProjectPreview as EditorProjectPreview };
