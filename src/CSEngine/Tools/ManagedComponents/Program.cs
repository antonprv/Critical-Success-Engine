// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Tools;
using System.Text.Json;

bool bManifest = args.Length == 4 && args[ 0 ] == "--manifest";
bool bHotReloadBaseline = args.Length == 4 && args[ 0 ] == "--hot-reload-baseline";
bool bHotReloadSession = args.Length == 4 && args[ 0 ] == "--hot-reload-session";
if ( args.Length != 1 && !bManifest && !bHotReloadBaseline && !bHotReloadSession )
{
	Console.Error.WriteLine( "Usage: ManagedComponents <game assembly>, --manifest <game assembly> <project directory> <manifest file>, or --hot-reload-baseline/--hot-reload-session <intermediate assembly> <project directory> <expected MVID>" );
	return 2;
}

try
{
	if ( bManifest )
	{
		CSManagedComponentManifest.Write( args[ 1 ], args[ 2 ], args[ 3 ] );
	}
	else if ( bHotReloadBaseline )
	{
		Console.WriteLine( JsonSerializer.Serialize( CSManagedHotReloadBaseline.Validate(
			args[ 1 ], args[ 2 ], Guid.Parse( args[ 3 ] ) ) ) );
	}
	else if ( bHotReloadSession )
	{
		using var session = CSManagedHotReloadSession.Open( args[ 1 ], args[ 2 ], Guid.Parse( args[ 3 ] ) );
		session.Run( Console.In, Console.Out );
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
