// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { DockItem, DockPlace, DockZone, FDockItem, FDockPlace, FDockZone } from "../Source/Documents/DockTree";
import type { FUiManifest, FUiManifestEntry, UiManifest, UiManifestEntry } from "../Source/Documents/UiManifest";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;

type Item = Check<Equal<DockItem, FDockItem>>;
type Zone = Check<Equal<DockZone, FDockZone>>;
type Place = Check<Equal<DockPlace, FDockPlace>>;
type Entry = Check<Equal<UiManifestEntry, FUiManifestEntry>>;
type Manifest = Check<Equal<UiManifest, FUiManifest>>;

export type DockManifestTypeNameParity = [Item, Zone, Place, Entry, Manifest];
