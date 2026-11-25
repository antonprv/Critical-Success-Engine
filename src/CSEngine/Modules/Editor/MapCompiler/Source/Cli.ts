import { CompileMapFile } from "./CompileMapFile.ts";

const args = process.argv.slice( 2 );

if ( args.length !== 2 ) {
	console.error( "Usage: compile <source.csemap> <output.csemapbin|output.cselevelbin>" );
	process.exitCode = 1;
} else {
	try {
		await CompileMapFile( args[0]!, args[1]! );
	} catch ( error ) {
		console.error( error instanceof Error ? error.message : String( error ) );
		process.exitCode = 1;
	}
}
