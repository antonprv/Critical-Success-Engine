// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { Box4, FBox4, FPartStyle, FSkin, FSkinParts, FSkinSprite, PartStyle, Skin, SkinParts, SkinSprite } from "../Source/Skins/Skin";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;

type Box = Check<Equal<Box4, FBox4>>;
type Sprite = Check<Equal<SkinSprite, FSkinSprite>>;
type Style = Check<Equal<PartStyle, FPartStyle>>;
type Parts = Check<Equal<SkinParts, FSkinParts>>;
type Look = Check<Equal<Skin, FSkin>>;

export type SkinTypeNameParity = [Box, Sprite, Style, Parts, Look];
