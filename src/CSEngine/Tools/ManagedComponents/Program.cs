// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Tools;
using System.Text.Json;

if ( args.Length != 1 )
{
	Console.Error.WriteLine( "Usage: ManagedComponents <game assembly>" );
	return 2;
}

try
{
	Console.WriteLine( JsonSerializer.Serialize( CSManagedComponentDiscovery.Read( args[ 0 ] ) ) );
	return 0;
}
catch ( Exception error )
{
	Console.Error.WriteLine( error.Message );
	return 1;
}