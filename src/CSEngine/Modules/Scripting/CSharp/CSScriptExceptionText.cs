// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;

namespace CSEngine
{
	/// <summary>Exception text stored for a managed script failure.</summary>
	internal static class CSScriptExceptionText
	{
		internal static string Format( Exception error )
		{
			string head = $"{error.GetType().Name}: {error.Message}";
			string? stack = error.StackTrace;
			if ( string.IsNullOrWhiteSpace( stack ) )
			{
				return head;
			}

			return string.Concat( head, "\n", stack );
		}
	}
}
