// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FUiDocumentEvents, FUiWidget, FValidator, UiDocumentEvents, UiWidget, Validator } from "../Source/Documents/UiDocument";
import type { FUiManagerEvents, UiManagerEvents } from "../Source/Documents/UiManager";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;

type Widget = Check<Equal<UiWidget, FUiWidget>>;
type CheckValidator = Check<Equal<Validator, FValidator>>;
type DocumentEvents = Check<Equal<UiDocumentEvents, FUiDocumentEvents>>;
type ManagerEvents = Check<Equal<UiManagerEvents, FUiManagerEvents>>;

export type WidgetEventTypeNameParity = [Widget, CheckValidator, DocumentEvents, ManagerEvents];
