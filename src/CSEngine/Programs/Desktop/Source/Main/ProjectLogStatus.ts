// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ReadProjectStatusJson } from "./ProjectStatusTransport";
import { ProjectLogFeedBytes, ProjectLogMetadataKeys, ReadProjectLogMetadata, type FProjectLogMetadata } from "../../../../Core/Source/Logging/ProjectLogMetadata";

const Severities = new Set(["Debug", "Info", "Warning", "Error"]);
const Fields = ["Sequence", "Time", "Severity", "Category", "Message", "Project"];
const AllowedFields = new Set<string>([...Fields, "Session", ...ProjectLogMetadataKeys]);
const Controls = /[\u0000-\u001F\u007F]/u;

export interface FProjectLogRecord extends FProjectLogMetadata {
	Sequence: number;
	Time: string;
	Severity: "Debug" | "Info" | "Warning" | "Error";
	Category: string;
	Message: string;
	Project: string;
	Session?: string;
}

export interface FProjectLogPage {
	records: readonly FProjectLogRecord[];
	dropped: number;
}

export interface FGameProjectLogSnapshot extends FProjectLogPage {
	server: number;
}

function Invalid(): never {
	throw new Error("The project log response is invalid.");
}

function RequiredText(value: unknown, max: number): string {
	if (typeof value !== "string" || value.length === 0 || value.length > max || Controls.test(value)) Invalid();
	return value;
}

function Dropped(value: unknown): number {
	if (value === undefined) return 0;
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) Invalid();
	return value;
}

/** Reads the project server's own log. `after` is the last sequence already shown. */
export async function ReadProjectLogs(url: string, after = 0): Promise<FProjectLogPage> {
	if (!Number.isSafeInteger(after) || after < 0) Invalid();
	const body = await ReadProjectStatusJson(url, "/__cse/logs?after=" + after, "project log", ProjectLogFeedBytes) as { records?: unknown; dropped?: unknown; } | null;
	if (!body || typeof body !== "object" || Array.isArray(body) || !Array.isArray(body.records) || body.records.length > 256) Invalid();
	const dropped = Dropped(body.dropped);
	let previous = after;
	const records: FProjectLogRecord[] = [];
	for (const item of body.records) {
		if (!item || typeof item !== "object" || Array.isArray(item)) Invalid();
		const record = item as Record<string, unknown>;
		const keys = Object.keys(record);
		const hasSession = Object.hasOwn(record, "Session");
		if (keys.some(key => !AllowedFields.has(key)) || Fields.some((key) => !Object.hasOwn(record, key))) Invalid();
		const sequence = record["Sequence"];
		if (typeof sequence !== "number" || !Number.isSafeInteger(sequence) || sequence <= previous) Invalid();
		const severity = record["Severity"];
		if (typeof severity !== "string" || !Severities.has(severity)) Invalid();
		const metadata = ReadProjectLogMetadata(record);
		if (metadata === null) Invalid();
		previous = sequence;
		records.push({
			Sequence: sequence,
			Time: RequiredText(record["Time"], 40),
			Severity: severity as FProjectLogRecord["Severity"],
			Category: RequiredText(record["Category"], 64),
			Message: RequiredText(record["Message"], 1024),
			Project: RequiredText(record["Project"], 1024),
			...metadata,
			...(hasSession ? { Session: RequiredText(record["Session"], 36) } : {}),
		});
	}
	return { records, dropped };
}
