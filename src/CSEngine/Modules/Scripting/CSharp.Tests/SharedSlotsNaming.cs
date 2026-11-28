// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using Xunit;

namespace CSEngine.Scripting.Tests
{
	public class SharedSlotsNaming
	{
		[Fact]
		public void BridgeKeepsLegacySlotSignatureAndUsesCanonicalStorage()
		{
			CSScriptBridge bridge = new();
			SharedSlots slots = bridge.Slots;
			Assert.Equal( typeof( SharedSlots ), typeof( CSScriptBridge ).GetProperty( "Slots" )!.PropertyType );
			Assert.Equal( "CSEngine.Bridge.CSScriptSharedSlots", slots.GetType().FullName );
			Assert.Same( slots, bridge.Slots );
			Assert.NotSame( slots.Incoming( 0 ), slots.Outgoing( 0 ) );
			Assert.Same( slots.Incoming( 0 ), slots.Incoming( 0 ) );
			Assert.Same( slots.Phase, slots.Slot( SharedSlots.PhaseWay, 0 ) );
		}
	}
}