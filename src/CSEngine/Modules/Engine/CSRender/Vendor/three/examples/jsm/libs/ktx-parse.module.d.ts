// Type declarations for the KTX2 writer used by LightBaker.
export const VK_FORMAT_R8G8B8A8_UNORM: number;
export const KHR_DF_MODEL_RGBSDA: number;
export const KHR_DF_TRANSFER_LINEAR: number;
export const KHR_DF_CHANNEL_RGBSDA_RED: number;
export const KHR_DF_CHANNEL_RGBSDA_GREEN: number;
export const KHR_DF_CHANNEL_RGBSDA_BLUE: number;
export const KHR_DF_CHANNEL_RGBSDA_ALPHA: number;

interface KtxSample {
	bitOffset: number;
	bitLength: number;
	channelType: number;
	samplePosition: number[];
	sampleLower: number;
	sampleUpper: number;
}

interface KtxBasicDescriptor {
	vendorId: number;
	descriptorType: number;
	versionNumber: number;
	colorModel: number;
	colorPrimaries: number;
	transferFunction: number;
	flags: number;
	texelBlockDimension: number[];
	bytesPlane: number[];
	samples: KtxSample[];
}

interface KtxContainer {
	vkFormat: number;
	typeSize: number;
	pixelWidth: number;
	pixelHeight: number;
	pixelDepth: number;
	layerCount: number;
	faceCount: number;
	levelCount: number;
	supercompressionScheme: number;
	levels: Array<{ levelData: Uint8Array; uncompressedByteLength: number }>;
	dataFormatDescriptor: KtxBasicDescriptor[];
	keyValue: Record<string, string | Uint8Array>;
	globalData: null;
}

export function createDefaultContainer(): KtxContainer;
export function write(container: KtxContainer): Uint8Array;
