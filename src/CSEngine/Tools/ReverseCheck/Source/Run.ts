// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The command line's start (pnpm check): Cli.ts does the work.
import { Main } from "./Cli.ts";

process.exitCode = await Main( process.argv.slice( 2 ) );
