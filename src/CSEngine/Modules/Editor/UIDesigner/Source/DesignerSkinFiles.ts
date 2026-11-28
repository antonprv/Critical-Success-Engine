import { CSTaskCompletionSource } from "@cse/task";
import { ParseSkin, type Skin, type SkinSprite } from "@cse/ui";

export async function ReadDesignerSkin(file: File): Promise<Skin> {
	return ParseSkin(await file.text());
}

export function BuildDesignerSkinDownload(skin: Skin): {
	fileName: string; text: string;
} {
	return { fileName: `${skin.Name}.skin.json`, text: JSON.stringify(skin, null, 2) };
}

export async function ReadDesignerSkinSprite(file: File, current?: SkinSprite): Promise<SkinSprite> {
	const base: SkinSprite = current ?? { Image: "", Slice: [8, 8, 8, 8] };
	const read = new CSTaskCompletionSource<string>();
	const reader = new FileReader();
	reader.onload = () => read.TrySetResult(reader.result as string);
	reader.readAsDataURL(file);
	return { ...base, Image: await read.Task };
}
