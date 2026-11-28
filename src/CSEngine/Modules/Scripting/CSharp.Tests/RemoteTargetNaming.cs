// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using Xunit;

namespace CSEngine.Scripting.Tests
{
	public class RemoteTargetNaming
	{
		private sealed class Probe( RemoteTarget target )
		{
			public RemoteTarget Target { get; } = target;
		}

		[Fact]
		public void LegacyProxyFactoryReceivesCanonicalTarget()
		{
			Func<RemoteTarget, Probe> factory = target => new Probe( target );
			Contracts.Register( "Naming.RemoteTargetProbe", factory,
				( Probe _, int _, ref SlotReader _, SlotWriter _ ) => { } );
			RemoteTarget target = new CSScriptBridge().TypeScript<Probe>().Target;
			Assert.Equal( "CSEngine.Bridge.CSRemoteTarget", target.GetType().FullName );
			Assert.False( target.Fast );
			Assert.Throws<BridgeException>( () => target.Begin( 0 ) );
		}
	}
}