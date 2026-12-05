// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Globalization;

namespace CSEngine
{
	/// <summary>Caller file and line stored in a managed script log message.</summary>
	internal static class CSScriptLogOrigin
	{
		internal static string Format( string text, string? file, int line )
		{
			if ( string.IsNullOrWhiteSpace( file ) || line < 1 )
			{
				return text;
			}

			return string.Concat(
				file,
				"(",
				line.ToString( CultureInfo.InvariantCulture ),
				"): ",
				text );
		}
	}
}
