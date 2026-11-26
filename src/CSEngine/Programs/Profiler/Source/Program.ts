// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The profiler's start: its one form (a trace given on the command line opens at once).
import { Application } from "@cse/program";
import { CSProfilerForm } from "./ProfilerForm";

export async function main(): Promise<void> {
	await Application.Run(CSProfilerForm, "Profiler");
}
