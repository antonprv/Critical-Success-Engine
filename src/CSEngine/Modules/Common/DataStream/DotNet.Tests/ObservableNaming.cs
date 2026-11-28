// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

using Xunit;

namespace CSEngine.Messaging.Tests
{
	public class ObservableNaming
	{
		[Fact]
		public void LegacyObservableFactoryUsesCanonicalTypesAndDisposesOnce()
		{
			int stopped = 0;
			Observable<int> source = Observable.From<int>( next =>
			{
				next( 7 );
				return () => stopped++;
			} );
			Assert.IsType<CSObservable<int>>( source );
			List<int> values = new();
			IDisposable subscription = source.Where( value => value > 0 ).Subscribe( values.Add );
			Assert.IsAssignableFrom<Subscription>( subscription );
			Assert.IsType<CSSubscription>( subscription );
			Assert.Equal( new[] { 7 }, values );
			subscription.Dispose();
			subscription.Dispose();
			Assert.Equal( 1, stopped );
		}
	}
}
