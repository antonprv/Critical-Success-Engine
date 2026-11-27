// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSSdfService } from "../../Engine/Services/SdfService";
import { CSSdfInstaller } from "./Installer";

/**
 * The Sdf module's part in the game logic worker: the scripts' SDF world
 * (`this.Engine.Sdf`). Reached through virtual:cse/part/SdfGameLogic, only
 * in a build with the module.
 */
export const Part = { Service: CSSdfService, Installer: CSSdfInstaller };
