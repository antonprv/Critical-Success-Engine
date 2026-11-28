// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Messaging;
using Xunit;

namespace CSEngine.Scripting.Tests
{
	public class ScriptEngineNaming
	{
		[Fact]
		public void CanonicalEngineKeepsLegacySignatureAndBindings()
		{
			CSScriptHost host = new CSScriptHost();
			ScriptEngine engine = host.Engine;
			Assert.Equal( typeof( ScriptEngine ), typeof( CSScriptHost ).GetProperty( "Engine" )!.PropertyType );
			Assert.IsType<CSScriptEngine>( engine );
			Assert.Same( engine, host.Container.Resolve<CSScriptEngine>() );
			Assert.Same( engine, host.Container.Resolve<ScriptEngine>() );
			Assert.Same( engine, host.Engine.World.Get( 7, "Wheel" ).Engine );
			Assert.Same( engine.World, host.Container.Resolve<CSWorld>() );
			DataStream stream = engine.Stream;
			Assert.IsType<CSDataStream>( stream );
			Assert.Same( stream, host.Container.Resolve<CSDataStream>() );
			Assert.Equal( typeof( DataStream ), typeof( ScriptEngine ).GetProperty( "Stream" )!.PropertyType );
			Assert.Same( stream, host.Container.Resolve<DataStream>() );
		}
	}
}
