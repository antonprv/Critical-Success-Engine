// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using System.Numerics;
using Xunit;

#pragma warning disable CS0618 // The test is the legacy construction name.

namespace CSEngine.Scripting.Tests
{
	public class TransformNaming
	{
		[Fact]
		public void LegacyTransformBuildsTheCanonicalTransform()
		{
			Type legacy = typeof( Transform );
			Type? canonical = legacy.Assembly.GetType( "CSEngine.CSTransform" );
			Assert.NotNull( canonical );
			Assert.True( canonical!.IsAssignableFrom( legacy ) );
			Transform built = new Transform();
			Assert.IsAssignableFrom( canonical, built );
			Assert.Equal( Vector3.Zero, built.Position );
			Assert.Equal( Quaternion.Identity, built.Rotation );
			Assert.False( built.Changed );
			built.Position = new Vector3( 1, 2, 3 );
			Assert.True( built.Changed );
			Quaternion rotation = Quaternion.CreateFromAxisAngle( Vector3.UnitZ, 0.5f );
			built.Rotation = rotation;
			Assert.Equal( rotation, built.Rotation );
			built.Changed = false;
			built.Set( new Vector3( 4, 5, 6 ), Quaternion.Identity );
			Assert.Equal( new Vector3( 4, 5, 6 ), built.Position );
			Assert.Equal( Quaternion.Identity, built.Rotation );
			Assert.False( built.Changed );
			CSScriptHost host = new CSScriptHost();
			var found = host.Engine.World.Get( 7, "Wheel" );
			Assert.Equal( "CSEngine.CSTransform", found.Transform.GetType().FullName );
			Assert.Equal( Vector3.Zero, found.Transform.Position );
			Assert.False( found.Transform.Changed );
		}
	}
}