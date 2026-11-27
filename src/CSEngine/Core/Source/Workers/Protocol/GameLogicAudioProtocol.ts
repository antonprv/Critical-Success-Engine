// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ESoundAction } from "../Common/CommonEnums";

export type GameLogicToAudioMessage = {
	action: ESoundAction.PlaySound;
	soundId: string;
	position?: [number, number, number];
};
