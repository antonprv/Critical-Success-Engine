// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using Xunit;

#pragma warning disable CS0618 // The test is the legacy construction name.

namespace CSEngine.Scripting.Tests
{
	public class CommandWriterNaming
	{
		[Fact]
		public void LegacyCommandWriterBuildsTheCanonicalWriter()
		{
			Type legacy = typeof( CommandWriter );
			Type? canonical = legacy.Assembly.GetType( "CSEngine.CSScriptCommandWriter" );
			Assert.NotNull( canonical );
			Assert.True( canonical!.IsAssignableFrom( legacy ) );
			CommandWriter writer = new CommandWriter();
			CSScriptCommandWriter chained = writer.Hook( Hook.Update, 0.25f );
			Assert.IsAssignableFrom( canonical, writer );
			Assert.Same( writer, chained );
			SlotAreas areas = chained.ToAreas();
			Assert.Equal( 1d, areas.Numbers[ 0 ] );
			Assert.Equal( (double)EScriptCommand.Hook, areas.Numbers[ 1 ] );
			Assert.Equal( (double)Hook.Update, areas.Numbers[ 2 ] );
			Assert.Equal( 0.25d, areas.Numbers[ 3 ] );
		}
	}
}