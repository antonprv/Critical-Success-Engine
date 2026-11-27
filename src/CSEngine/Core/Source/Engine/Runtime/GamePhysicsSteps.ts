// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EPhysObjectKind } from "../../Workers/Common/CommonEnums";
import type { FTimeInfo } from "../Core/EngineContext";
import type { CSEntityWorld } from "../Core/EntityWorld";
import { CSPhysicsStepClock } from "../Core/PhysicsStepClock";
import type { CSInputService } from "../Services/InputService";
import type { FOverlapEventData, CSPhysicsService } from "../Services/PhysicsService";

/** Applies a completed physics step to the game world in lifecycle order. */
export class CSGamePhysicsSteps {
	private readonly _physicsClock = new CSPhysicsStepClock();

	private _sdfPhysicsEpoch = 0;

	public constructor(
		private readonly _time: FTimeInfo,
		private readonly _world: CSEntityWorld,
		private readonly _physics: CSPhysicsService,
		private readonly _input: CSInputService,
		private readonly _isLoading: () => boolean,
		private readonly _runScripts: ( dt: number ) => void,
	) {
	}

	public get SdfEpoch(): number {
		return this._sdfPhysicsEpoch;
	}

	public Reset(): void {
		this._physicsClock.Reset();
		this._sdfPhysicsEpoch = 0;
	}

	public ToRaw( epoch: number, step: number ): number | null {
		return this._physicsClock.ToRaw( epoch, step );
	}

	public Run(
		step: number,
		overlaps: FOverlapEventData[],
		epoch: number,
	): void {
		if ( this._isLoading() ) {
			return;
		}

		this._time.PhysicsStepCount++;
		this._sdfPhysicsEpoch = epoch;
		this._physicsClock.Observe( epoch, step, this._time.PhysicsStepCount );
		const dt = this._time.FixedDelta;

		this._world.FlushLifecycle();
		this._world.RunPhysicsSync();
		this._physics.ConfirmRenderStep( this._time.PhysicsStepCount );

		for ( const event of overlaps ) {
			this.DispatchOverlapInternal( event );
		}

		this._world.FlushLifecycle();
		this._world.RunPhysicsUpdate( dt );
		this._runScripts( dt );
		this._input.EndPhysicsStep();

		this._world.FlushDestroyed();
		this._physics.Flush();
	}

	private DispatchOverlapInternal( event: FOverlapEventData ): void {
		const a = this._world.Get( event.entityA );
		const b = this._world.Get( event.entityB );

		if ( !a || !b || a === b ) {
			return;
		}

		const isTrigger = this._physics.GetKind(
			a.Id,
		) === EPhysObjectKind.Trigger
			|| this._physics.GetKind( b.Id ) === EPhysObjectKind.Trigger;
		this._world.DispatchOverlap( a, b, event.entered, isTrigger );
	}
}

/** @deprecated Use CSGamePhysicsSteps. */
export { CSGamePhysicsSteps as GamePhysicsSteps };
