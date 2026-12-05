// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System;
using Xunit;

namespace CSEngine.Scripting.Tests
{
	public class ScriptExceptionTextTests
	{
		[Fact]
		public void AnExceptionWithoutAStackStaysOneLine()
		{
			InvalidOperationException error = new( "plain" );
			Assert.Equal( "InvalidOperationException: plain", CSScriptExceptionText.Format( error ) );
		}
	}
}
