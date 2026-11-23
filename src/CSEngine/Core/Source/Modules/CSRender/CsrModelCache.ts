// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CsModel, CsModels } from "@cse/render";

export class CsrModelCache {
	public constructor( private readonly _makeModels: () => Promise<CsModels> ) {
	}

	private readonly _models = new Map<string, Promise<CsModel>>();

	private _loaders: Promise<CsModels> | null = null;

	/** Shares pending and successful loads. Failed loads may be retried. */
	public Load( url: string ): Promise<CsModel> {
		const existing = this._models.get( url );

		if ( existing ) {
			return existing;
		}
		this._loaders ??= this._makeModels().catch( ( error: unknown ) => {
			this._loaders = null;
			throw error;
		} );
		const model = this._loaders.then( ( loaders ) => loaders.Load( url ) )
			.catch( ( error: unknown ) => {
				this._models.delete( url );
				throw error;
			} );

		this._models.set( url, model );
		return model;
	}
}
