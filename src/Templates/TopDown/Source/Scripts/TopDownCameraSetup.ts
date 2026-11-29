// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	StrategyCamera,
} from "@cse/core/Engine/Components/Camera/StrategyCamera";
import { Inject } from "@cse/di";
import { Component } from "@cse/core/Engine/Core/Component";
import { IDataAssets } from "@cse/core/Engine/DI/Contracts";
import { CSTopDownCamera } from "../Data/TopDownCamera";

/**
 * Puts the CSTopDownCamera data asset's numbers on the StrategyCamera beside it
 * (listed before it, so it runs first).
 */
export class CTopDownCameraSetup extends Component {
	public DataId = "TopDownCamera";

	@Inject( IDataAssets ) private readonly _data!: IDataAssets;

	public override Awake(): void {
		const camera = this.Entity.GetComponent( StrategyCamera );

		if ( !camera ) {
			return;
		}
		const data = this._data.GetOrDefault(
			CSTopDownCamera,
			this.DataId,
		);
		Object.assign(
			camera,
			{
				Zoom: data.Zoom,
				ZoomMin: data.ZoomMin,
				ZoomMax: data.ZoomMax,
				PitchNear: data.PitchNear,
				PitchFar: data.PitchFar,
				RotateSpeed: data.RotateSpeed,
				EdgeScroll: data.EdgeScroll,
			},
		);
	}
}

/** @deprecated Use CTopDownCameraSetup. */
export { CTopDownCameraSetup as TopDownCameraSetup };
