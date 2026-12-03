// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Tools;
using System.Text.Json;

bool bManifest = args.Length == 4 && args[ 0 ] == "--manifest";
if ( args.Length != 1 && !bManifest )
{
	Console.Error.WriteLine( "Usage: ManagedComponents <game assembly> or --manifest <game assembly> <project directory> <manifest file>" );
	return 2;
}

try
{
	if ( bManifest )
	{
		CSManagedComponentManifest.Write( args[ 1 ], args[ 2 ], args[ 3 ] );
	}
	else
	{
		Console.WriteLine( JsonSerializer.Serialize( CSManagedComponentDiscovery.Read( args[ 0 ] ) ) );
	}
	return 0;
}
catch ( Exception error )
{
	Console.Error.WriteLine( error.Message );
	return 1;
}