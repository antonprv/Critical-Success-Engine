// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	CameraComponent,
} from "@cse/core/Engine/Components/Camera/CameraComponent";
import { Inject } from "@cse/di";
import { Component } from "@cse/core/Engine/Core/Component";
import {
	IDataAssets, ISettingsSubsystem,
} from "@cse/core/Engine/DI/Contracts";
import { CSThirdPersonCamera } from "../Data/ThirdPersonCamera";

/**
 * The Third Person game's own setting: how far behind the player the camera
 * sits (its numbers: CSThirdPersonCamera).
 */
export class CCameraDistance extends Component {
	@Inject( IDataAssets ) private readonly _data!: IDataAssets;

	@Inject(
		ISettingsSubsystem,
	) private readonly _settings!: ISettingsSubsystem;

	public override Awake(): void {
		const camera = this._data.GetOrDefault(
			CSThirdPersonCamera,
			"ThirdPersonCamera",
		);
		this._settings.Declare(
			{
				Key: "CameraDistance",
				Label: "Camera distance",
				Category: "Third Person",
				Kind: "Number",
				Default: camera.Distance,
				Min: camera.Min,
				Max: camera.Max,
				Step: camera.Step,
			},
		);
	}

	public override Update(): void {
		const camera = this.Entity.GetComponent( CameraComponent );

		if ( camera ) {
			camera.ArmLength = this._settings.Number( "CameraDistance" );
		}
	}
}

/** @deprecated Use CCameraDistance. */
export { CCameraDistance as CameraDistance };
