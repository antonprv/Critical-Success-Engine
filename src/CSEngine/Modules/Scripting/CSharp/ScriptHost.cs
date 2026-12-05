// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using CSEngine.Bridge;
using CSEngine.DI;
using CSEngine.Messaging;
using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Numerics;
using System.Reflection;

namespace CSEngine
{
	/// <summary>
	/// Runs a game's C# components for the TypeScript runtime: <see cref="Run"/> takes one phase's commands (see
	/// Protocol.cs) and writes what came of them in their place. Nothing here knows about the browser; Browser/ScriptExports.cs hands
	/// it to JavaScript, the tests call it directly.
	/// </summary>
	public class CSScriptHost
	{
		// Component ids in creation order: hooks run in this order (the manifest's).
		private readonly List<int> _order = new();
		private readonly Dictionary<int, Component> _components = new();
		private readonly SlotWriter _writer = new( new SlotAreas() );
		private BatchReceiver? _fromTypeScript;
		private Container? _container;

		public CSScriptHost()
		{
			ScriptingEngine = new CSScriptEngine();
			Engine.Stream.Connect( new CSDataStreamDelegateLink( Engine.Results.AddStream, receive => _fromTypeScript = receive ) );
			Bridge.Resolver = ResolveInternal;
		}

		public ScriptEngine Engine => ScriptingEngine;

		private CSScriptEngine ScriptingEngine { get; }

		public CSScriptRegistry Registry { get; } = new();

		/// <summary>Reads the declared name of an exposed enum field on an existing component.</summary>
		public string? ReadInspectorEnum( int componentId, string fieldName )
		{
			if ( !TryGetInspectorFieldInternal( componentId, fieldName, out var component, out var field )
				|| !( Nullable.GetUnderlyingType( field.FieldType ) ?? field.FieldType ).IsEnum )
			{
				return null;
			}
			return field.GetValue( component ) is Enum value ? Enum.GetName( value.GetType(), value ) : null;
		}

		[UnconditionalSuppressMessage( "Trimming", "IL2075", Justification = "The game assembly is rooted by CSEngine.Game.targets." )]
		private bool TryGetInspectorFieldInternal( int componentId, string fieldName,
			[NotNullWhen( true )] out Component? component, [NotNullWhen( true )] out FieldInfo? field )
		{
			field = null;
			if ( !_components.TryGetValue( componentId, out component ) || fieldName.Length is 0 or > 256 )
			{
				return false;
			}
			field = component.GetType().GetField( fieldName, BindingFlags.Instance | BindingFlags.Public );
			return field is not null && ( field.IsDefined( typeof( ExposeAttribute ), false ) || field.IsDefined( typeof( ExposeAsAttribute ), false ) );
		}

		/// <summary>Copies exposed numeric, vector, primitive collection or nested data values for Inspector readback.</summary>
		public string? ReadInspectorCollection( int componentId, string fieldName )
		{
			if ( !TryGetInspectorFieldInternal( componentId, fieldName, out var component, out var field )
				|| field.GetValue( component ) is not object value || value.GetType() != field.FieldType )
			{
				return null;
			}
			return InspectorCollectionSnapshot.Copy( field.FieldType, value, component.GetType().Assembly );
		}

		/// <summary>Calls between C# and TypeScript through contracts (.contract files).</summary>
		public CSScriptBridge Bridge { get; } = new();

		/// <summary>
		/// The game's C# container, made on first use: the engine (ScriptEngine, its World, Ui, Log, Time, Input, Stream,
		/// and the Bridge), then the game's installers. C# components get their [Inject] fields from it before Awake.
		/// </summary>
		public Container Container => _container ??= BuildContainerInternal();


		private Container BuildContainerInternal()
		{
			ContainerBuilder builder = new();
			builder.BindInstance( Engine );
			builder.BindInstance( ScriptingEngine );
			builder.BindInstance( Engine.World );
			builder.BindInstance<CSWorld>( Engine.World );
			builder.BindInstance( Engine.Ui );
			builder.BindInstance( Engine.ScriptUi );
			builder.BindInstance( Engine.Log );
			builder.BindInstance( Engine.ScriptLog );
			builder.BindInstance( Engine.Time );
			builder.BindInstance( Engine.ScriptTime );
			builder.BindInstance( Engine.Input );
			builder.BindInstance( Engine.ScriptInput );
			builder.BindInstance( Engine.Stream );
			builder.BindInstance( Engine.ScriptStream );
			builder.BindInstance( Bridge );
			foreach ( Installer installer in Registry.Installers() )
			{
				builder.Install( installer );
			}
			return builder.Build();
		}

		/// <summary>What answers TypeScript: a C# component of the entity implementing the contract, else the container.</summary>
		private object? ResolveInternal( Type contract, int entity )
		{
			// asked on every call from TypeScript: a component found is kept until components come or go (what the
			// container gives is asked of it each time - a transient binding makes a new one)
			if ( _resolved.TryGetValue( (contract, entity), out Component? known ) )
			{
				return known;
			}
			if ( entity != CSScriptBridge.NoEntity && Engine.World.Get( entity ) is CSEntity found )
			{
				foreach ( Component component in found.Components )
				{
					if ( contract.IsInstanceOfType( component ) )
					{
						_resolved[ (contract, entity) ] = component;
						return component;
					}
				}
			}
			return Container.TryResolve( contract );
		}

		private readonly Dictionary<(Type, int), Component> _resolved = new();

		/// <summary>The live components by id.</summary>
		public IReadOnlyDictionary<int, Component> Components => _components;

		/// <summary>Runs a batch of commands written in <paramref name="phase"/> and writes the results there (returned).</summary>
		public SlotAreas Run( SlotAreas phase )
		{
			FScriptResults results = Engine.Results;
			SlotReader reader = new( phase );
			for ( int count = reader.Int(); count > 0; count-- )
			{
				ExecuteInternal( ref reader );
			}
			Engine.Stream.Flush();
			foreach ( CSEntity entity in Engine.World.Entities.Values )
			{
				if ( entity.Transform.Changed )
				{
					entity.Transform.Changed = false;
					results.Transforms.Add( (entity.Id, entity.Transform.Position, entity.Transform.Rotation) );
				}
			}
			// cleared after, not before: what C# did between phases (TypeScript calling it) goes with this phase
			return TakeResults( phase );
		}

		/// <summary>
		/// A hook run without commands (nothing else queued): the time as numbers, the entities' poses in the bridge's
		/// pose area (<paramref name="poseCount"/> of them in; the ones that changed out, at its start). Returns how many
		/// changed, plus <see cref="MoreResults"/> when there is more (logs, toasts, errors, stream batches...): then
		/// <see cref="TakeResults"/> has it; plus <see cref="PosesMoved"/> when the pose area grew.
		/// </summary>
		public int RunHookFast( Hook hook, float dt, double elapsed, long frameCount, long physicsStepCount, int poseCount )
		{
			Engine.Time.Elapsed = elapsed;
			Engine.Time.FrameCount = frameCount;
			Engine.Time.PhysicsStepCount = physicsStepCount;
			double[] poses = Bridge.Slots.Poses;
			for ( int i = 0; i < poseCount; i++ )
			{
				int at = i * CSScriptSharedSlots.PoseStride;
				Engine.World.Get( (int)poses[ at ] )?.Transform.Set(
					new Vector3( (float)poses[ at + 1 ], (float)poses[ at + 2 ], (float)poses[ at + 3 ] ),
					new Quaternion( (float)poses[ at + 4 ], (float)poses[ at + 5 ], (float)poses[ at + 6 ], (float)poses[ at + 7 ] ) );
			}
			RunHookInternal( (EScriptHook)hook, dt );
			Engine.Stream.Flush();
			Bridge.Slots.GrowPoses( Engine.World.Entities.Count );
			// (a grown area is elsewhere: TypeScript asks where once, not on every run)
			bool moved = !ReferenceEquals( poses, Bridge.Slots.Poses );
			poses = Bridge.Slots.Poses;
			int changed = 0;
			foreach ( CSEntity entity in Engine.World.Entities.Values )
			{
				if ( !entity.Transform.Changed )
				{
					continue;
				}
				entity.Transform.Changed = false;
				int at = changed++ * CSScriptSharedSlots.PoseStride;
				Vector3 position = entity.Transform.Position;
				Quaternion rotation = entity.Transform.Rotation;
				poses[ at ] = entity.Id;
				poses[ at + 1 ] = position.X;
				poses[ at + 2 ] = position.Y;
				poses[ at + 3 ] = position.Z;
				poses[ at + 4 ] = rotation.X;
				poses[ at + 5 ] = rotation.Y;
				poses[ at + 6 ] = rotation.Z;
				poses[ at + 7 ] = rotation.W;
			}
			return changed | ( Engine.Results.IsEmpty ? 0 : MoreResults ) | ( moved ? PosesMoved : 0 );
		}

		/// <summary>In <see cref="RunHookFast"/>'s answer: there are results beyond the poses (<see cref="TakeResults"/>).</summary>
		public const int MoreResults = 1 << 30;

		/// <summary>In <see cref="RunHookFast"/>'s answer: the pose area grew in the run, so it is elsewhere now.</summary>
		public const int PosesMoved = 1 << 29;

		/// <summary>The results so far (a fast hook run's), written in <paramref name="areas"/> as <see cref="Run"/> answers.</summary>
		public SlotAreas TakeResults( SlotAreas areas )
		{
			Engine.Results.Write( _writer.Reset( areas ) );
			Engine.Results.Clear();
			return areas;
		}

		private void ExecuteInternal( ref SlotReader reader )
		{
			EScriptCommand command = (EScriptCommand)reader.Int();
			switch ( command )
			{
			case EScriptCommand.Create:
				int created = reader.Int();
				int entityId = reader.Int();
				string entityName = reader.String();
				string className = reader.String();
				CreateInternal( created, entityId, entityName, className, MessageMapper.ReadValue( ref reader ) as IDictionary<string, object?> );
				break;
			case EScriptCommand.Lifecycle:
				int target = reader.Int();
				EScriptLifecycle lifecycle = (EScriptLifecycle)reader.Int();
				WithInternal( target, component =>
				{
					if ( lifecycle == EScriptLifecycle.Awake )
					{
						component.Awake();
					}
					else
					{
						component.Start();
					}
				} );
				break;
			case EScriptCommand.Hook:
				EScriptHook hook = (EScriptHook)reader.Int();
				RunHookInternal( hook, reader.Float() );
				break;
			case EScriptCommand.Event:
				int listener = reader.Int();
				EScriptOverlapEvent kind = (EScriptOverlapEvent)reader.Int();
				int otherId = reader.Int();
				CSEntity other = Engine.World.Get( otherId, reader.String() );
				WithInternal( listener, component =>
				{
					switch ( kind )
					{
					case EScriptOverlapEvent.TriggerEnter:
						component.OnTriggerEnter( other );
						break;
					case EScriptOverlapEvent.TriggerExit:
						component.OnTriggerExit( other );
						break;
					case EScriptOverlapEvent.CollisionEnter:
						component.OnCollisionEnter( other );
						break;
					default:
						component.OnCollisionExit( other );
						break;
					}
				} );
				break;
			case EScriptCommand.Enabled:
				int toggled = reader.Int();
				bool enabled = reader.Bool();
				WithInternal( toggled, component =>
				{
					component.Enabled = enabled;
					if ( enabled )
					{
						component.OnEnable();
					}
					else
					{
						component.OnDisable();
					}
				} );
				break;
			case EScriptCommand.Destroy:
				int id = reader.Int();
				WithInternal( id, component => component.OnDestroy() );
				if ( _components.Remove( id, out Component? removed ) )
				{
					_resolved.Clear();
					Bridge.Forget();
					_order.Remove( id );
					removed.Entity.Components.Remove( removed );
					if ( removed.Entity.Components.Count == 0 )
					{
						Engine.World.Entities.Remove( removed.Entity.Id );
					}
				}
				break;
			case EScriptCommand.Transforms:
				for ( int count = reader.Int(); count > 0; count-- )
				{
					int entity = reader.Int();
					Vector3 position = reader.Vector3();
					Engine.World.Get( entity )?.Transform.Set( position, reader.Quaternion() );
				}
				break;
			case EScriptCommand.Stream:
				_fromTypeScript!( reader.Batch() );
				break;
			case EScriptCommand.Input:
				Input input = Engine.Input;
				input.Down = StringsInternal( ref reader );
				input.Pressed = StringsInternal( ref reader );
				input.Values.Clear();
				for ( int count = reader.Int(); count > 0; count-- )
				{
					string action = reader.String();
					input.Values[ action ] = reader.Number();
				}
				float moveX = reader.Float();
				input.MoveVector = new Vector2( moveX, reader.Float() );
				break;
			case EScriptCommand.Time:
				Engine.Time.Elapsed = reader.Number();
				Engine.Time.FrameCount = (long)reader.Number();
				Engine.Time.PhysicsStepCount = (long)reader.Number();
				break;
			default:
				throw new FormatException( $"Unknown script command {(int)command}" );
			}
		}

		[UnconditionalSuppressMessage( "Trimming", "IL2072", Justification = "Component types come from the rooted game assembly." )]
		private void CreateInternal( int id, int entityId, string entityName, string className, IDictionary<string, object?>? fields )
		{
			Type? type = Registry.Find( className );
			if ( type is null )
			{
				Engine.Results.Errors.Add( (id, $"There is no C# component \"{className}\" (a public, non-abstract Component with a parameterless constructor)") );
				return;
			}
			CSEntity entity = Engine.World.Get( entityId, entityName );
			Component component = (Component)Activator.CreateInstance( type )!;
			component.Entity = entity;
			GuardInternal( id, () =>
			{
				if ( fields is not null )
				{
					MessageMapper.Populate( component, fields );
				}
				// its [Inject] / [FromTypeScript] fields, before anything of it runs
				Container.Inject( component );
			} );
			entity.Components.Add( component );
			_resolved.Clear();
			Bridge.Forget();
			// an id given again (a new runtime on the same host) replaces the component, it doesn't run twice
			_order.Remove( id );
			_components[ id ] = component;
			_order.Add( id );
		}

		private void RunHookInternal( EScriptHook hook, float dt )
		{
			Engine.Time.Delta = dt;
			// a copy: components may be destroyed (and created) by the hooks
			foreach ( int id in _order.ToArray() )
			{
				if ( !_components.TryGetValue( id, out Component? component ) || !component.Enabled )
				{
					continue;
				}
				GuardInternal( id, () =>
				{
					switch ( hook )
					{
					case EScriptHook.InputUpdate:
						component.OnInputUpdate( Engine.Input, dt );
						break;
					case EScriptHook.Update:
						component.Update( dt );
						break;
					case EScriptHook.UIUpdate:
						component.OnUIUpdate( dt );
						break;
					default:
						component.OnPhysicsUpdate( dt );
						break;
					}
				} );
			}
		}

		private void WithInternal( int id, Action<Component> action )
		{
			if ( _components.TryGetValue( id, out Component? component ) )
			{
				GuardInternal( id, () => action( component ) );
			}
		}

		/// <summary>A component's exception is reported for it and doesn't stop the others.</summary>
		private void GuardInternal( int id, Action action )
		{
			try
			{
				action();
			}
			catch ( Exception error )
			{
				Engine.Results.Errors.Add( (id, $"{error.GetType().Name}: {error.Message}") );
			}
		}

		private static HashSet<string> StringsInternal( ref SlotReader reader )
		{
			HashSet<string> set = new();
			for ( int count = reader.Int(); count > 0; count-- )
			{
				set.Add( reader.String() );
			}
			return set;
		}
	}

	/// <summary>Legacy construction name for <see cref="CSScriptHost"/>.</summary>
	[Obsolete( "Use CSScriptHost." )]
	public sealed class ScriptHost : CSScriptHost
	{
	}
}
