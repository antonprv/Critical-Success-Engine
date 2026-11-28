// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BufferGeometry, CanvasTexture, Float32BufferAttribute, Group, LineBasicNodeMaterial, LineSegments, SRGBColorSpace, type Scene } from "three/webgpu";
import { cameraPosition, materialOpacity, positionWorld, smoothstep, uniform } from "three/tsl";
import type { CsPose } from "../../../../CSEngine/Modules/Engine/CSRender/Source/CsScene";

const Spacing = [0.01, 0.1, 1, 10, 100, 1000];
const Radius = 32;

/** Editor-only background and ground-plane grid. All sizes are in meters. */
export class CSPreviewEnvironment {
	private readonly _original: Scene["background"];
	private readonly _lines = new Group();
	private readonly _fadeDistance = uniform(1);
	private readonly _layers: ReturnType<CSPreviewEnvironment["MakeLinesInternal"]>[];
	private readonly _axes: ReturnType<CSPreviewEnvironment["MakeLinesInternal"]>;
	private _texture?: CanvasTexture;
	private _colors = "";

	public constructor(private readonly _scene: Scene) {
		this._original = _scene.background;
		this._layers = Spacing.map((step) => this.LayerInternal(step));
		this._axes = this.MakeLinesInternal(
			[-1, 0, 0, 1, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, -1, 0, 0, 1],
			[1, .12, .15, .62, 1, .12, .15, .62, .14, .46, 1, .62, .14, .46, 1, .62, .25, .8, .18, .62, .25, .8, .18, .62],
		);
		this._lines.add(...this._layers, this._axes);
		this._lines.position.y = -0.001;
		this._axes.material.opacity = 0.55;
		this._lines.visible = false;
		_scene.add(this._lines);
	}

	public Configure(colors?: readonly [string, string, string]): void {
		this._lines.visible = colors !== undefined;
		if (!colors) { this._scene.background = this._original; return; }
		if (this._colors !== colors.join(";")) {
			const surface = document.createElement("canvas");
			surface.width = 2;
			surface.height = 256;
			const context = surface.getContext("2d");
			if (!context) return;
			const gradient = context.createLinearGradient(0, 0, 0, 256);
			gradient.addColorStop(0, colors[0]);
			gradient.addColorStop(1, colors[1]);
			context.fillStyle = gradient;
			context.fillRect(0, 0, 2, 256);
			this._texture?.dispose();
			this._texture = new CanvasTexture(surface);
			this._texture.colorSpace = SRGBColorSpace;
			this._colors = colors.join(";");
			for (const layer of this._layers) layer.material.color.set(colors[2]);
		}
		this._scene.background = this._texture ?? this._original;
	}

	public Update(pose: CsPose): void {
		if (!this._lines.visible) return;
		const [x, y, z] = pose;
		const height = Math.max(0.002, Math.abs(y));
		this._fadeDistance.value = Math.max(8, height * 24);
		for (const [index, layer] of this._layers.entries()) {
			const step = Spacing[index]!;
			const density = step / height;
			layer.visible = density > 0.014 && density < 20;
			if (!layer.visible) continue;
			const coarse = step * 10;
			layer.position.set(Math.round(x / coarse) * coarse, 0, Math.round(z / coarse) * coarse);
			layer.material.opacity = Math.min(0.24, (density - 0.014) * 2) * Math.min(1, (20 - density) / 5);
		}
		this._axes.scale.setScalar(Math.min(480, Math.max(8, height * 16, Math.hypot(x, z) * 1.5)));
	}

	public Dispose(): void {
		this._scene.background = this._original;
		this._texture?.dispose();
		this._scene.remove(this._lines);
		for (const line of [...this._layers, this._axes]) {
			line.geometry.dispose();
			line.material.dispose();
		}
	}

	private LayerInternal(step: number): ReturnType<CSPreviewEnvironment["MakeLinesInternal"]> {
		const position: number[] = [], colors: number[] = [];
		for (let i = -Radius; i <= Radius; i++) {
			if (i % 10 === 0 && step !== Spacing.at(-1)) continue;
			const at = i * step, end = Radius * step;
			position.push(at, 0, -end, at, 0, end, -end, 0, at, end, 0, at);
			for (let vertex = 0; vertex < 4; vertex++) colors.push(1, 1, 1, step >= 1 ? .5 : .30);
		}
		const lines = this.MakeLinesInternal(position, colors);
		const distance = positionWorld.distance(cameraPosition);
		const fade = smoothstep(step * 6, step * 26, distance).oneMinus();
		const horizon = smoothstep(this._fadeDistance.mul(0.25), this._fadeDistance, distance).oneMinus();
		// The grid is camera-centered, with enough overlap for the fade to reach zero before any edge.
		lines.material.opacityNode = materialOpacity.mul(fade).mul(horizon);
		return lines;
	}

	private MakeLinesInternal(position: number[], colors: number[]): LineSegments<BufferGeometry, LineBasicNodeMaterial> {
		const geometry = new BufferGeometry();
		geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
		geometry.setAttribute("color", new Float32BufferAttribute(colors, 4));
		return new LineSegments(geometry, new LineBasicNodeMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }));
	}
}

/** @deprecated Use CSPreviewEnvironment. */
export { CSPreviewEnvironment as PreviewEnvironment };
