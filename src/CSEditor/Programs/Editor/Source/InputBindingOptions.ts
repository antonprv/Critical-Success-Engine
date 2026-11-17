// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { MouseAxes, PadAxes, PadButtons } from "../../../../CSEngine/Core/Source/Engine/Input/InputActions";

export const Devices = ["Keyboard", "Mouse", "Joystick"].map((value) => ({ Value: value, Label: value }));
export function BindingDevice(code: string): string { return code.startsWith("Pad:") ? "Joystick" : code.startsWith("Mouse") ? "Mouse" : "Keyboard"; }
export function BindingOptions(device: string): { Value: string; Label: string; }[] {
	const mouseLabels = ["X axis · left (−)", "X axis · right (+)", "Y axis · up (−)", "Y axis · down (+)", "Wheel · up (−)", "Wheel · down (+)"];
	if (device === "Mouse") return [
		...["Left button", "Middle button", "Right button", "Back button", "Forward button"].map((Label, i) => ({ Value: `Mouse${i}`, Label })),
		...MouseAxes.map((Value, i) => ({ Value, Label: mouseLabels[i]! })),
	];
	return [...PadButtons, ...PadAxes].map((Value) => ({ Value, Label: Value.slice(4).replace(/([a-z])([A-Z])/g, "$1 $2") }));
}
