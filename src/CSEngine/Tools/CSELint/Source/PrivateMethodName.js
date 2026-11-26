// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export default {
	meta: {
		type: "suggestion",
		schema: [],
		messages: {
			name:
				"Name private methods in PascalCase with the Internal suffix.",
		},
	},
	create( context ) {
		function Check( node ) {
			if ( node.kind !== "method" || node.computed ) {
				return;
			}
			const key = node.key;

			if ( node.accessibility !== "private"
				&& key.type !== "PrivateIdentifier" ) {
				return;
			}
			const name = key.name ?? key.value;

			if ( !/^[A-Z][A-Za-z0-9]*Internal$/.test( name ) ) {
				context.report( { node: key, messageId: "name" } );
			}
		}

		return {
			MethodDefinition: Check,
			TSAbstractMethodDefinition: Check,
		};
	},
};
