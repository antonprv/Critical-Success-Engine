// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The SDF demo's page: on Babylon (Main.ts), or on CSRender with
// ?renderer=csr (Csr.ts) - each loaded alone, the other never fetched.

if ( new URLSearchParams( location.search ).get( "renderer" ) === "csr" ) {
	void import( "./Csr" );
} else {
	void import( "./Main" );
}
