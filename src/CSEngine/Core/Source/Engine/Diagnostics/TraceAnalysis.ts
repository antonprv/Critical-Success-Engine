// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FCollectedSite,
	FCseTraceFile,
	FGcEvent,
	FHostTrace,
} from "./CseTrace";
import { CpuTree, type FCpuTreeNode } from "./CpuSamples";
export type { FCpuTreeNode } from "./CpuSamples";
export type { FCpuTreeNode as CpuTreeNode } from "./CpuSamples";
import { SummarizeFrames, type FFrameSummary } from "./FrameStats";
import { ETraceKind, TraceStride } from "./Trace";

/** A span on a thread's track, in milliseconds from the recording's start. */
export interface FTimelineSpan {
	Name: string;
	Start: number;
	Ms: number;
	/** How deep it sits in the spans around it (0: on its own). */
	Depth: number;
}

/** A frame of the drawing thread. */
export interface FTimelineFrame {
	Index: number;
	Start: number;
	Ms: number;
}

/**
 * A recorded operation wait (possibly overlapping other thread work), or an
 * inferred gap in the thread's loop much longer than its usual ones.
 */
export interface FStall {
	Thread: string;
	Start: number;
	Ms: number;
	/** The wait's name, or "Idle gap". */
	Reason: string;
}

export interface FThreadTimeline {
	Thread: string;
	Spans: FTimelineSpan[];
	/** The deepest span's depth + 1: the track's rows. */
	Rows: number;
	Waits: FTimelineSpan[];
}

/** Unreal Insights' Timers panel: each span name of each thread. */
export interface FTimerRow {
	Thread: string;
	Name: string;
	Count: number;
	TotalMs: number;
	AverageMs: number;
	MinMs: number;
	MaxMs: number;
}

export interface FCounterSeries {
	Thread: string;
	Name: string;
	/** Milliseconds from the start. */
	Times: number[];
	Values: number[];
}

/**
 * Something that only grew through the recording: its floor rose in every
 * quarter.
 */
export interface FLeak {
	Thread: string;
	Name: string;
	From: number;
	To: number;
	PerSecond: number;
}

/** A frame among the worst 1 % (or 0.1 %), with what took its time. */
export interface FFrameDrop {
	Frame: FTimelineFrame;
	Level: "1%" | "0.1%";
	Causes: string[];
}

/**
 * An error a thread logged: its message and its stack's lines (a Test build's
 * point into its obfuscated code).
 */
export interface FTraceError {
	Thread: string;
	At: number;
	Message: string;
	Stack: string[];
}

/**
 * An error's text split: the first line is the message, the "at ..." lines its
 * stack.
 */
export function SplitError( text: string ): {
	Message: string;
	Stack: string[];
} {
	const lines = text.split( "\n" );
	const stack = lines.filter( ( line ) => /^\s*at\s/u.test( line ) )
		.map( ( line ) => line.trim() );
	const message = lines.filter( ( line ) => !/^\s*at\s/u.test( line ) )
		.join( "\n" );

	return { Message: message, Stack: stack };
}

/** A collection, on the recording's clock. */
export type FTimelineGc = Omit<FGcEvent, "Start"> & { Start: number; };

export interface FTraceReport {
	Title: string;
	/** Epoch ms of the recording's start: every Start is relative to it. */
	Origin: number;
	DurationMs: number;
	Threads: FThreadTimeline[];
	Frames: FTimelineFrame[];
	Summary: FFrameSummary;
	Drops: FFrameDrop[];
	Stalls: FStall[];
	Timers: FTimerRow[];
	Counters: FCounterSeries[];
	Leaks: FLeak[];
	Gc: FTimelineGc[];
	Collected: FCollectedSite[];
	Cpu: FCpuTreeNode[];
	CpuSource: FHostTrace | null;
	Bookmarks: { At: number; Name: string; }[];
	Truncated: string[];
	Resources: FCseTraceFile["Resources"] | null;
	/** Every error the threads logged, in time order. */
	Errors: FTraceError[];
}

/** Sampled CPU paths overlapping a frame, or null without a confirmed clock. */
export function CpuFrame(
	report: FTraceReport,
	frame: FTimelineFrame,
): FCpuTreeNode[] | null {
	const clock = report.CpuSource?.Clock;
	const profiles = report.CpuSource?.Cpu;

	if ( !clock || !profiles ) {
		return null;
	}
	const start = clock.TraceUs + ( report.Origin
		+ frame.Start
		- clock.EpochMs ) * 1000;

	return CpuTree(
		profiles,
		{ StartUs: start, EndUs: start + frame.Ms * 1000 },
	);
}

/**
 * The gauges a leak is looked for in (sampled every 100 ms): memory, GPU
 * objects.
 */
export function IsGauge( name: string ): boolean {
	return name.startsWith( "Memory." ) || name.startsWith( "Gpu." );
}

/**
 * Spans with their depths: a span inside another (it starts and ends within it)
 * is one deeper.
 */
export function Nest( spans: Omit<FTimelineSpan, "Depth">[] ): FTimelineSpan[] {
	const sorted = [...spans].sort(
		( a, b ) => a.Start - b.Start || b.Ms - a.Ms,
	);
	const open: number[] = [];

	return sorted.map( ( span ) => {
		while ( open.length > 0 && open.at( -1 )! <= span.Start ) {
			open.pop();
		}
		const depth = open.length;

		open.push( span.Start + span.Ms );
		return { ...span, Depth: depth };
	} );
}

/**
 * A thread's gaps between its outermost spans that are much longer than its
 * usual ones (and over 2 ms).
 */
export function IdleGaps(
	thread: string,
	spans: readonly FTimelineSpan[],
): FStall[] {
	const outer = spans.filter( ( span ) => span.Depth === 0 );
	const gaps: { Start: number; Ms: number; }[] = [];

	for ( let i = 1; i < outer.length; i++ ) {
		const end = outer[i - 1]!.Start + outer[i - 1]!.Ms;

		gaps.push( { Start: end, Ms: outer[i]!.Start - end } );
	}
	if ( gaps.length === 0 ) {
		return [];
	}
	const sorted = gaps.map( ( gap ) => gap.Ms ).sort( ( a, b ) => a - b );
	const limit = Math.max( 4 * sorted[Math.floor( sorted.length / 2 )]!, 2 );

	return gaps.filter( ( gap ) => gap.Ms > limit )
		.map(
			( gap ) => ( {
				Thread: thread,
				Start: gap.Start,
				Ms: gap.Ms,
				Reason: "Idle gap",
			} ),
		);
}

/**
 * The gauges whose floor (the least value of each quarter) rose in every
 * quarter: what was never given back.
 */
export function FindLeaks( series: readonly FCounterSeries[] ): FLeak[] {
	const leaks: FLeak[] = [];

	for ( const { Thread, Name, Times, Values } of series ) {
		if ( !IsGauge( Name ) || Values.length < 8 ) {
			continue;
		}
		const quarter = Math.floor( Values.length / 4 );
		const floors = [0, 1, 2, 3].map(
			( q ) => Math.min(
				...Values.slice(
					q * quarter,
					q === 3 ? Values.length : ( q + 1 ) * quarter,
				),
			),
		);
		const rising = floors.every(
			( floor, q ) => q === 0 || floor > floors[q - 1]!,
		);
		// bytes: by more than 5 % (a heap breathes); a count: by anything
		const enough = Name.startsWith( "Memory." )
			? floors[3]! > floors[0]! * 1.05
			: true;

		if ( rising && enough ) {
			const seconds = Math.max(
				1e-3,
				( Times.at( -1 )! - Times[0]! ) / 1000,
			);

			leaks.push(
				{
					Thread,
					Name,
					From: floors[0]!,
					To: floors[3]!,
					PerSecond: ( floors[3]! - floors[0]! ) / seconds,
				},
			);
		}
	}
	return leaks;
}

const Overlaps = ( start: number, ms: number, frame: FTimelineFrame ) => (
	start < frame.Start + frame.Ms && start + ms > frame.Start
);

/**
 * What took a dropped frame's time: collections in it, threads that stood
 * still, the longest work of each thread.
 */
export function Causes(
	frame: FTimelineFrame,
	report: Pick<FTraceReport, "Gc" | "Stalls" | "Threads">,
	top = 5,
): string[] {
	const causes: { Ms: number; Text: string; }[] = [];

	for ( const gc of report.Gc ) {
		if ( Overlaps( gc.Start, gc.Ms, frame ) ) {
			causes.push(
				{
					Ms: gc.Ms + 1e6,
					Text:
						`GC ${ gc.Kind } ${ gc.Ms.toFixed( 2 ) } ms `
							+ `on ${ gc.Thread }`,
				},
			);
		}
	}
	for ( const stall of report.Stalls ) {
		if ( Overlaps( stall.Start, stall.Ms, frame ) ) {
			causes.push(
				{
					Ms: stall.Ms,
					Text:
						`${ stall.Thread }: ${ stall.Reason } `
							+ `${ stall.Ms.toFixed( 2 ) } ms`,
				},
			);
		}
	}
	for ( const thread of report.Threads ) {
		let longest: FTimelineSpan | null = null;

		for ( const span of thread.Spans ) {
			if ( Overlaps( span.Start, span.Ms, frame ) && ( !longest
				|| span.Ms > longest.Ms ) ) {
				longest = span;
			}
		}
		if ( longest && longest.Ms >= frame.Ms * 0.25 ) {
			causes.push(
				{
					Ms: longest.Ms,
					Text:
						`${ thread.Thread }: ${ longest.Name } ${ longest.Ms.toFixed( 2 ) } ms`,
				},
			);
		}
	}
	return causes.sort( ( a, b ) => b.Ms - a.Ms ).slice( 0, top )
		.map( ( cause ) => cause.Text );
}

/**
 * A script's name as DevTools gives it: its file without the extension and a
 * build's hash (RenderWorker-1a2b.js -> RenderWorker).
 */
export function ScriptStem( url: string ): string {
	const file = url.split( /[?#]/u )[0]!.split( "/" ).at( -1 )!;

	return file.replace( /\.[cm]?js$/u, "" )
		// (Vite's hash: 8 characters of base64url, a dash among them at times)
		.replace( /-(?:[A-Za-z0-9_-]{8}|[A-Za-z0-9_]{6,})$/u, "" );
}

/** Reads a recording into what the profiler shows. */
export function Analyze( file: FCseTraceFile ): FTraceReport {
	const origin = file.Started;
	const threads: FThreadTimeline[] = [];
	const counters: FCounterSeries[] = [];
	const timers = new Map<string, FTimerRow>();
	const stalls: FStall[] = [];
	const errors: FTraceError[] = [];
	let frames: FTimelineFrame[] = [];

	for ( const trace of file.Threads ) {
		const spans: Omit<FTimelineSpan, "Depth">[] = [];
		const waits: FTimelineSpan[] = [];
		const series = new Map<string, FCounterSeries>();
		const own: FTimelineFrame[] = [];
		const events = trace.Events;

		for ( let i = 0; i < events.length; i += TraceStride ) {
			const name = trace.Names[events[i + 1]!]!;
			const start = events[i + 2]! - origin;
			const value = events[i + 3]!;

			switch ( events[i] as ETraceKind ) {
				case ETraceKind.Span: {
					spans.push( { Name: name, Start: start, Ms: value } );
					const key = `${ trace.Thread }\u0000${ name }`;
					const row = timers.get( key )
						?? {
							Thread: trace.Thread,
							Name: name,
							Count: 0,
							TotalMs: 0,
							AverageMs: 0,
							MinMs: Infinity,
							MaxMs: 0,
						};

					row.Count++;
					row.TotalMs += value;
					row.MinMs = Math.min( row.MinMs, value );
					row.MaxMs = Math.max( row.MaxMs, value );
					timers.set( key, row );
					break;
				}
				case ETraceKind.Wait:
					waits.push(
						{ Name: name, Start: start, Ms: value, Depth: 0 },
					);
					stalls.push(
						{
							Thread: trace.Thread,
							Start: start,
							Ms: value,
							Reason: name,
						},
					);
					break;
				case ETraceKind.Frame:
					own.push( { Index: own.length, Start: start, Ms: value } );
					break;
				case ETraceKind.Counter: {
					const counter = series.get( name )
						?? {
							Thread: trace.Thread,
							Name: name,
							Times: [],
							Values: [],
						};

					counter.Times.push( start );
					counter.Values.push( value );
					series.set( name, counter );
					break;
				}
				case ETraceKind.Error:
					errors.push(
						{
							Thread: trace.Thread,
							At: start,
							...SplitError( name ),
						},
					);
					break;
				case ETraceKind.Mark:
					break;
			}
		}
		const nested = Nest( spans );

		threads.push(
			{
				Thread: trace.Thread,
				Spans: nested,
				Rows: nested.reduce(
					( rows, span ) => Math.max( rows, span.Depth + 1 ),
					0,
				),
				Waits: waits,
			},
		);
		stalls.push( ...IdleGaps( trace.Thread, nested ) );
		counters.push( ...series.values() );
		// the frames: the drawing thread's (Render), else the first thread that
		// has any
		if ( own.length > 0 && ( trace.Thread === "Render"
			|| frames.length === 0 ) ) {
			frames = own;
		}
	}
	for ( const row of timers.values() ) {
		row.AverageMs = row.TotalMs / row.Count;
	}
	const summary = SummarizeFrames( frames.map( ( frame ) => frame.Ms ) );
	// DevTools names a worker by its script (a hardened build's: a hash): the
	// thread that runs it
	const scripts = new Map(
		file.Threads.filter( ( thread ) => thread.Script )
			.map( ( thread ) => [ScriptStem( thread.Script! ), thread.Thread] ),
	);
	const named = ( thread: string ) => scripts.get( thread ) ?? thread;
	const gc = ( file.Host?.Gc
		?? [] ).map(
		( event ) => ( {
			...event,
			Thread: named( event.Thread ),
			Start: event.Start - origin,
		} ),
	);
	const report: FTraceReport = {
		Title: file.Title,
		Origin: origin,
		DurationMs: file.Ended - file.Started,
		Threads: threads,
		Frames: frames,
		Summary: summary,
		Drops: [],
		Stalls: stalls.sort( ( a, b ) => a.Start - b.Start ),
		Timers: [...timers.values()].sort( ( a, b ) => b.TotalMs - a.TotalMs ),
		Counters: counters,
		Leaks: FindLeaks( counters ),
		Gc: gc,
		Collected: ( file.Host?.Collected
			?? [] ).map(
			( site ) => ( { ...site, Thread: named( site.Thread ) } ),
		),
		Cpu: CpuTree( file.Host?.Cpu ?? [] ),
		CpuSource: file.Host,
		Bookmarks: file.Bookmarks.map(
			( mark ) => ( { At: mark.At - origin, Name: mark.Name } ),
		),
		Truncated: file.Threads.filter( ( thread ) => thread.Truncated )
			.map( ( thread ) => thread.Thread ),
		Resources: file.Resources ?? null,
		Errors: errors.sort( ( a, b ) => a.At - b.At ),
	};

	// the worst 1 % of frames by rank (as the 1 % low counts them), the worst
	// 0.1 % among them; in time order
	const worst = [...frames].sort(
		( a, b ) => b.Ms - a.Ms || a.Index - b.Index,
	);
	const low1 = frames.length === 0
		? 0
		: Math.max( 1, Math.round( frames.length * 0.01 ) );
	const low01 = Math.max( 1, Math.round( frames.length * 0.001 ) );

	report.Drops = worst.slice( 0, low1 ).map( ( frame, rank ) => ( {
		Frame: frame, Level: rank < low01 ? "0.1%" as const : "1%" as const,
		Causes: Causes( frame, report ),
	} ) )
		.sort( ( a, b ) => a.Frame.Index - b.Frame.Index );
	return report;
}

/** How much of a span lies inside from..to (ms). */
export function ClipMs(
	start: number,
	ms: number,
	from: number,
	to: number,
): number {
	return Math.max( 0, Math.min( start + ms, to ) - Math.max( start, from ) );
}

/**
 * Timers for the visible window of time, as Unreal Insights' Timing view
 * filters the Timers panel when you zoom.
 */
export function TimersInRange(
	threads: readonly FThreadTimeline[],
	from: number,
	to: number,
): FTimerRow[] {
	const timers = new Map<string, FTimerRow>();

	for ( const thread of threads ) {
		for ( const span of thread.Spans ) {
			const ms = ClipMs( span.Start, span.Ms, from, to );

			if ( ms <= 0 ) {
				continue;
			}
			const key = `${ thread.Thread }\u0000${ span.Name }`;
			const row = timers.get( key )
				?? {
					Thread: thread.Thread,
					Name: span.Name,
					Count: 0,
					TotalMs: 0,
					AverageMs: 0,
					MinMs: Infinity,
					MaxMs: 0,
				};

			row.Count++;
			row.TotalMs += ms;
			row.MinMs = Math.min( row.MinMs, ms );
			row.MaxMs = Math.max( row.MaxMs, ms );
			timers.set( key, row );
		}
	}
	for ( const row of timers.values() ) {
		row.AverageMs = row.TotalMs / row.Count;
	}
	return [...timers.values()].sort( ( a, b ) => b.TotalMs - a.TotalMs );
}

/** A caller or callee of a timer, aggregated by name. */
export interface FRelatedTimer {
	Thread: string;
	Name: string;
	Count: number;
	TotalMs: number;
}

function ParentSpan(
	spans: readonly FTimelineSpan[],
	child: FTimelineSpan,
): FTimelineSpan | null {
	for ( let i = spans.length - 1; i >= 0; i-- ) {
		const span = spans[i]!;

		if (
			span.Depth === child.Depth - 1
			&& span.Start <= child.Start
			&& span.Start + span.Ms >= child.Start + child.Ms
		) {
			return span;
		}
	}
	return null;
}

function AddRelated(
	map: Map<string, FRelatedTimer>,
	thread: string,
	name: string,
	ms: number,
): void {
	const key = `${ thread }\u0000${ name }`;
	const row = map.get( key )
		?? { Thread: thread, Name: name, Count: 0, TotalMs: 0 };

	row.Count++;
	row.TotalMs += ms;
	map.set( key, row );
}

/**
 * Who called a timer in the window, and what it called: nested spans on the
 * same thread, as Insights' Callers / Callees panels.
 */
export function TimerRelations(
	threads: readonly FThreadTimeline[],
	threadName: string,
	timerName: string,
	from: number,
	to: number,
): { Callers: FRelatedTimer[]; Callees: FRelatedTimer[]; } {
	const callers = new Map<string, FRelatedTimer>();
	const callees = new Map<string, FRelatedTimer>();

	for ( const thread of threads ) {
		if ( thread.Thread !== threadName ) {
			continue;
		}
		for ( const span of thread.Spans ) {
			if ( span.Name !== timerName ) {
				continue;
			}
			const ms = ClipMs( span.Start, span.Ms, from, to );

			if ( ms <= 0 ) {
				continue;
			}
			const parent = ParentSpan( thread.Spans, span );

			if ( parent ) {
				AddRelated(
					callers,
					thread.Thread,
					parent.Name,
					ClipMs( parent.Start, parent.Ms, from, to ),
				);
			}
			for ( const child of thread.Spans ) {
				if (
					child.Depth === span.Depth + 1
					&& child.Start >= span.Start
					&& child.Start + child.Ms <= span.Start + span.Ms
				) {
					const childMs = ClipMs( child.Start, child.Ms, from, to );

					if ( childMs > 0 ) {
						AddRelated(
							callees, thread.Thread, child.Name, childMs,
						);
					}
				}
			}
		}
	}
	const sort = ( rows: FRelatedTimer[] ) => rows.sort(
		( a, b ) => b.TotalMs - a.TotalMs,
	);

	return {
		Callers: sort( [...callers.values()] ),
		Callees: sort( [...callees.values()] ),
	};
}

/** The sampled tree under one node, depths relative to it. */
export function CpuSubtree(
	nodes: readonly FCpuTreeNode[],
	thread: string,
	id: number,
): FCpuTreeNode[] {
	const selected = nodes.find(
		( node ) => node.Thread === thread && node.Id === id,
	);

	if ( !selected ) {
		return [];
	}
	const keep = new Set<number>( [id] );
	let growing = true;

	while ( growing ) {
		growing = false;
		for ( const node of nodes ) {
			if (
				node.Thread === thread
				&& node.Parent !== null
				&& keep.has( node.Parent )
				&& !keep.has( node.Id )
			) {
				keep.add( node.Id );
				growing = true;
			}
		}
	}
	return nodes.filter(
		( node ) => node.Thread === thread && keep.has( node.Id ),
	)
		.map(
			( node ) => ( {
				...node, Depth: node.Depth - selected.Depth,
			} ),
		);
}

/** Ancestors of a sampled node, root first. */
export function CpuCallers(
	nodes: readonly FCpuTreeNode[],
	thread: string,
	id: number,
): FCpuTreeNode[] {
	const byId = new Map(
		nodes.filter( ( node ) => node.Thread === thread )
			.map( ( node ) => [node.Id, node] ),
	);
	const stack: FCpuTreeNode[] = [];
	let at = byId.get( id )?.Parent ?? null;

	while ( at !== null ) {
		const node = byId.get( at );

		if ( !node ) {
			break;
		}
		stack.push( node );
		at = node.Parent;
	}
	return stack.reverse();
}

/** Direct children of a sampled node. */
export function CpuCallees(
	nodes: readonly FCpuTreeNode[],
	thread: string,
	id: number,
): FCpuTreeNode[] {
	return nodes.filter(
		( node ) => node.Thread === thread && node.Parent === id,
	);
}

/** @deprecated Use FTimelineSpan. */
export type { FTimelineSpan as TimelineSpan };

/** @deprecated Use FTimelineFrame. */
export type { FTimelineFrame as TimelineFrame };

/** @deprecated Use FStall. */
export type { FStall as Stall };

/** @deprecated Use FThreadTimeline. */
export type { FThreadTimeline as ThreadTimeline };

/** @deprecated Use FTimerRow. */
export type { FTimerRow as TimerRow };

/** @deprecated Use FCounterSeries. */
export type { FCounterSeries as CounterSeries };

/** @deprecated Use FLeak. */
export type { FLeak as Leak };

/** @deprecated Use FFrameDrop. */
export type { FFrameDrop as FrameDrop };

/** @deprecated Use FTraceError. */
export type { FTraceError as TraceError };

/** @deprecated Use FTimelineGc. */
export type { FTimelineGc as TimelineGc };

/** @deprecated Use FTraceReport. */
export type { FTraceReport as TraceReport };

/** @deprecated Use FRelatedTimer. */
export type { FRelatedTimer as RelatedTimer };
