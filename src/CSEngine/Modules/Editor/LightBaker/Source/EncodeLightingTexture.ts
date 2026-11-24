import {
	createDefaultContainer, write, VK_FORMAT_R8G8B8A8_UNORM,
	KHR_DF_MODEL_RGBSDA, KHR_DF_TRANSFER_LINEAR,
	KHR_DF_CHANNEL_RGBSDA_RED, KHR_DF_CHANNEL_RGBSDA_GREEN,
	KHR_DF_CHANNEL_RGBSDA_BLUE, KHR_DF_CHANNEL_RGBSDA_ALPHA,
} from "../../../Engine/CSRender/Vendor/three/examples/jsm/libs/ktx-parse.module.js";

const Channels = [
	KHR_DF_CHANNEL_RGBSDA_RED, KHR_DF_CHANNEL_RGBSDA_GREEN,
	KHR_DF_CHANNEL_RGBSDA_BLUE, KHR_DF_CHANNEL_RGBSDA_ALPHA,
];

/** Encodes tightly packed linear RGBA8 readback as a single-level 2D KTX2 texture. */
export function EncodeLightingTexture(
	width: number, height: number, rgba: Uint8Array,
): Uint8Array {
	const byteLength = width * height * Channels.length;
	if ( !Number.isInteger( width ) || !Number.isInteger( height )
		|| width < 1 || height < 1 || width > 0xffffffff || height > 0xffffffff
		|| !Number.isSafeInteger( byteLength ) || rgba.byteLength !== byteLength ) {
		throw new RangeError( "Lighting texture dimensions do not match its RGBA8 pixels" );
	}

	const container = createDefaultContainer();
	const descriptor = container.dataFormatDescriptor[0]!;
	return write( {
		...container,
		vkFormat: VK_FORMAT_R8G8B8A8_UNORM,
		pixelWidth: width,
		pixelHeight: height,
		levelCount: 1,
		levels: [{ levelData: rgba, uncompressedByteLength: byteLength }],
		dataFormatDescriptor: [{
			...descriptor,
			colorModel: KHR_DF_MODEL_RGBSDA,
			transferFunction: KHR_DF_TRANSFER_LINEAR,
			bytesPlane: [4, 0, 0, 0, 0, 0, 0, 0],
			samples: Channels.map( ( channelType, index ) => ( {
				bitOffset: index * 8,
				bitLength: 7,
				channelType,
				samplePosition: [0, 0, 0, 0],
				sampleLower: 0,
				sampleUpper: 255,
			} ) ),
		}],
	} );
}
