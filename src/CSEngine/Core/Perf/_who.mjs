import { readFileSync } from "node:fs";
const p = JSON.parse( readFileSync( process.argv[2], "utf8" ) );
const parent = new Map(), nodes = new Map();
for ( const n of p.nodes ) { nodes.set( n.id, n ); for ( const c of n.children ?? [] ) parent.set( c, n.id ); }
const ms = new Map();
p.samples.forEach( ( id, i ) => ms.set( id, ( ms.get( id ) ?? 0 ) + ( p.timeDeltas[i + 1] ?? 0 ) / 1000 ) );
const stacks = new Map();
for ( const n of p.nodes ) if ( n.callFrame.functionName === process.argv[3] ) {
	let s = [], id = parent.get( n.id );
	while ( id !== undefined && s.length < 9 ) { const f = nodes.get( id ).callFrame; s.push( `${ f.functionName }:${ f.lineNumber + 1 }` ); id = parent.get( id ); }
	const k = s.join( " < " ); stacks.set( k, ( stacks.get( k ) ?? 0 ) + ( ms.get( n.id ) ?? 0 ) );
}
for ( const [ k, v ] of [ ...stacks ].sort( ( a, b ) => b[1] - a[1] ).slice( 0, 6 ) ) console.log( v.toFixed( 2 ), k );
