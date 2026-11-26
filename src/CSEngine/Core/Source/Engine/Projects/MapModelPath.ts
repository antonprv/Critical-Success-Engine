/** A supported authored glTF path relative to the project. */
export function IsMapModelPath( path: unknown ): path is string {
	if ( typeof path !== "string" || !/^Content\/.+\.gltf$/i.test( path )
		|| !path.startsWith( "Content/" )
		|| /[\\%?#:<>|*\x00-\x1f]/.test( path ) ) {
		return false;
	}
	return path.split( "/" ).every(
		( part ) => part && part !== "." && part !== "..",
	);
}
