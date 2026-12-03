// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Messaging;
using CSEngine.Tools;
using Xunit;

namespace CSEngine.Scripting.Tests
{
	public class ManagedComponentMetadataTests
	{
		[Fact]
		public void ReadsActualInheritedPublicMembersAndTheirWriteEligibility()
		{
			var catalog = CSManagedComponentDiscovery.Read( typeof( CMetadataShape ).Assembly.Location );
			var entry = Assert.Single( catalog.Components, component => component.FullName == typeof( CMetadataShape ).FullName );
			var members = entry.Members.ToDictionary( member => member.Name );
			Assert.Equal( new[] { "Count", "GetterOnly", "InheritedPower", "Label", "PrivateSetter", "ReadOnly", "Tags" },
				members.Keys.OrderBy( name => name, StringComparer.Ordinal ) );
			Assert.Equal( new FManagedComponentMember( "InheritedPower", typeof( CMetadataBase ).FullName!, "System.Single", "field", true ), members[ "InheritedPower" ] );
			Assert.Equal( new FManagedComponentMember( "Count", typeof( CMetadataShape ).FullName!, "System.Int32", "field", true ), members[ "Count" ] );
			Assert.Equal( new FManagedComponentMember( "Label", typeof( CMetadataShape ).FullName!, "System.String", "property", true ), members[ "Label" ] );
			Assert.Equal( typeof( List<int> ).ToString(), members[ "Tags" ].Type );
			Assert.True( members[ "Tags" ].Writable );
			Assert.False( members[ "ReadOnly" ].Writable );
			Assert.False( members[ "GetterOnly" ].Writable );
			Assert.False( members[ "PrivateSetter" ].Writable );
		}

		[Fact]
		public void WritableDeclarationsAgreeWithTheActualSceneFieldMapper()
		{
			var catalog = CSManagedComponentDiscovery.Read( typeof( CMetadataShape ).Assembly.Location );
			var entry = Assert.Single( catalog.Components, component => component.FullName == typeof( CMetadataShape ).FullName );
			var authored = new Dictionary<string, object?>
			{
				[ "Count" ] = 7.0,
				[ "InheritedPower" ] = 2.5,
				[ "Label" ] = "saved",
				[ "Tags" ] = new List<object?> { 3.0, 4.0 },
			};
			Assert.Equal( authored.Keys.OrderBy( name => name, StringComparer.Ordinal ),
				entry.Members.Where( member => member.Writable ).Select( member => member.Name ).OrderBy( name => name, StringComparer.Ordinal ) );
			authored[ "ReadOnly" ] = 99.0;
			authored[ "GetterOnly" ] = 99.0;
			authored[ "PrivateSetter" ] = 99.0;
			var instance = new CMetadataShape();
			MessageMapper.Populate( instance, authored );
			Assert.Equal( 7, instance.Count );
			Assert.Equal( 2.5f, instance.InheritedPower );
			Assert.Equal( "saved", instance.Label );
			Assert.Equal( new[] { 3, 4 }, instance.Tags );
			Assert.Equal( 11, instance.ReadOnly );
			Assert.Equal( 12, instance.GetterOnly );
			Assert.Equal( 13, instance.PrivateSetter );
		}

		[Fact]
		public void DoesNotInvokeUserConstructorsOrGettersToGuessDefaults()
		{
			var catalog = CSManagedComponentDiscovery.Read( typeof( CMetadataThrowing ).Assembly.Location );
			var entry = Assert.Single( catalog.Components, component => component.FullName == typeof( CMetadataThrowing ).FullName );
			Assert.Equal( new FManagedComponentMember( "Value", typeof( CMetadataThrowing ).FullName!, "System.Int32", "property", true ),
				Assert.Single( entry.Members ) );
		}
	}

	public abstract class CMetadataBase : CScriptComponent
	{
		public float InheritedPower = 1;
	}

	public sealed class CMetadataShape : CMetadataBase
	{
		public int Count;
		public readonly int ReadOnly = 11;
		public static int Shared;
		public const int Constant = 5;
		public string Label { get; set; } = "";
		public List<int> Tags { get; set; } = new();
		public int GetterOnly => 12;
		public int PrivateSetter { get; private set; } = 13;
		public int WriteOnly
		{
			set => Count = value;
		}
		public int this[ int index ] => index;
		private int Hidden { get; set; }
	}

	public sealed class CMetadataThrowing : CScriptComponent
	{
		public CMetadataThrowing() => throw new InvalidOperationException( "No discovery-time construction." );

		public int Value
		{
			get => throw new InvalidOperationException( "No discovery-time getter." );
			set => throw new InvalidOperationException( "No discovery-time setter." );
		}
	}
}