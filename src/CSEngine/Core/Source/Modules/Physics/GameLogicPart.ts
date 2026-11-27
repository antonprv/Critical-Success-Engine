// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSPhysicsService } from "../../Engine/Services/PhysicsService";
import { CSPhysicsInstaller } from "./Installer";

/**
 * The Physics module's part in the game logic worker: the simulation as the
 * scripts and the components see it (`this.Engine.Physics`). Reached through
 * virtual:cse/part/PhysicsGameLogic, only in a build with the module.
 */
export const Part = { Service: CSPhysicsService, Installer: CSPhysicsInstaller };
