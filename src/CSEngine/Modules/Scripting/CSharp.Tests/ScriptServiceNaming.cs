// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

namespace CSEngine.Scripting.Tests
{
	public class ScriptServiceNaming
	{
		[Fact]
		public void CanonicalServicesRetainLegacyPropertyAndContainerContracts()
		{
			CSScriptHost host = new();
			AssertService( host, nameof( ScriptEngine.Time ), host.Engine.Time, "CSScriptTimeInfo" );
			AssertService( host, nameof( ScriptEngine.Ui ), host.Engine.Ui, "CSScriptUi" );
			AssertService( host, nameof( ScriptEngine.Log ), host.Engine.Log, "CSScriptLog" );
			AssertService( host, nameof( ScriptEngine.Input ), host.Engine.Input, "CSScriptInput" );
			Assert.Same( host.Engine.Time, host.Container.Resolve<CSScriptTimeInfo>() );
			Assert.Same( host.Engine.Ui, host.Container.Resolve<CSScriptUi>() );
			Assert.Same( host.Engine.Log, host.Container.Resolve<CSScriptLog>() );
			Assert.Same( host.Engine.Input, host.Container.Resolve<CSScriptInput>() );
			Assert.NotNull( typeof( Component ).GetMethod(
				nameof( Component.OnInputUpdate ), [ typeof( Input ), typeof( float ) ]
			) );
		}

		private static void AssertService<T>(
			CSScriptHost host, string property, T instance, string canonical
		) where T : class
		{
			Assert.Equal( typeof( T ), typeof( ScriptEngine ).GetProperty( property )!.PropertyType );
			Assert.Equal( canonical, instance.GetType().Name );
			Assert.Same( instance, host.Container.Resolve<T>() );
		}
	}
}