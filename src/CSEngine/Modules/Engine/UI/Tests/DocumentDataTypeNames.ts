// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FRect, Rect } from "../Source/Documents/Anchors";
import type { ActionInfo, FActionInfo, FGraphParam, FGraphValue, GraphParam, GraphValue } from "../Source/Documents/Graph";
import type { FJsonValue, JsonValue } from "../Source/Documents/Json";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
	(<T>() => T extends B ? 1 : 2) ? true : false;
type Check<T extends true> = T;

type Value = Check<Equal<JsonValue, FJsonValue>>;
type Box = Check<Equal<Rect, FRect>>;
type Graph = Check<Equal<GraphValue, FGraphValue>>;
type Param = Check<Equal<GraphParam, FGraphParam>>;
type Action = Check<Equal<ActionInfo, FActionInfo>>;

export type DocumentDataTypeNameParity = [Value, Box, Graph, Param, Action];
