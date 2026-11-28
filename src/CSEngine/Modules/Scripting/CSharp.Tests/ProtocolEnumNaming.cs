// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

namespace CSEngine.Scripting.Tests
{
	public class ProtocolEnumNaming
	{
		[Theory]
		[InlineData( typeof( Lifecycle ), "CSEngine.EScriptLifecycle", 2 )]
		[InlineData( typeof( Hook ), "CSEngine.EScriptHook", 4 )]
		[InlineData( typeof( OverlapEvent ), "CSEngine.EScriptOverlapEvent", 4 )]
		public void CanonicalEnumRetainsProtocolValues( Type legacy, string name, int count )
		{
			Type? canonical = legacy.Assembly.GetType( name );
			Assert.NotNull( canonical );
			Assert.Equal( Enum.GetNames( legacy ), Enum.GetNames( canonical! ) );
			Assert.Equal( Enumerable.Range( 0, count ), Enum.GetValues( canonical! ).Cast<object>().Select( Convert.ToInt32 ) );
			Assert.Equal( Enumerable.Range( 0, count ), Enum.GetValues( legacy ).Cast<object>().Select( Convert.ToInt32 ) );
		}
	}
}