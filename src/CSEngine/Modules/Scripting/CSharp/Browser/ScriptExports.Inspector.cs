// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Runtime.InteropServices.JavaScript;

namespace CSEngine.Browser
{
	public static partial class ScriptExports
	{
		[JSExport]
		public static string? ReadInspectorEnum( int componentId, string fieldName ) =>
			Host.ReadInspectorEnum( componentId, fieldName );

		[JSExport]
		public static string? ReadInspectorCollection( int componentId, string fieldName ) =>
			Host.ReadInspectorCollection( componentId, fieldName );
	}
}
