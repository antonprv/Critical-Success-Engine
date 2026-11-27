// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSAudioService } from "../../Engine/Services/AudioService";
import { CSAudioInstaller } from "./Installer";

/**
 * The Audio module's part in the game logic worker: the scripts' sounds
 * (`this.Engine.Audio`). Reached through virtual:cse/part/AudioGameLogic,
 * only in a build with the module.
 */
export const Part = { Service: CSAudioService, Installer: CSAudioInstaller };
