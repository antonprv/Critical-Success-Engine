// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, SRGBColorSpace, type Scene } from "three/webgpu";
import type { CsPose } from "../../../../CSEngine/Modules/Engine/CSRender/Source/CsScene";

const Spacing = [0.01, 0.1, 1, 10, 100, 1000];
const Radius = 32;

/** Editor-only background and ground-plane grid. All sizes are in meters. */
export class PreviewEnvironment {
	private readonly _original: Scene["background"];
	private readonly _lines = new Group();
	private readonly _layers: LineSegments[];
	private readonly _axes: LineSegments;
	private _texture?: CanvasTexture;
	private _colors = "";

	public constructor(private readonly _scene: Scene) {
		this._original = _scene.background;
		this._layers = Spacing.map((step) => this.Layer(step));
		this._axes = this.MakeLines(
			[-1, 0, 0, 1, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, -1, 0, 0, 1],
			[1, .12, .15, .62, 1, .12, .15, .62, .25, .8, .18, .62, .25, .8, .18, .62, .14, .46, 1, .62, .14, .46, 1, .62],
		);
		this._lines.add(...this._layers, this._axes);
		this._lines.position.y = -0.001;
		(this._axes.material as LineBasicMaterial).opacity = 0.55;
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
			this._lines.traverse((object) => {
				if (object instanceof LineSegments && object !== this._axes) (object.material as LineBasicMaterial).color.copy(new Color(colors[2]));
			});
		}
		this._scene.background = this._texture ?? this._original;
	}

	public Update(pose: CsPose): void {
		if (!this._lines.visible) return;
		const [x, y, z] = pose;
		const height = Math.max(0.002, Math.abs(y));
		for (const [index, layer] of this._layers.entries()) {
			const step = Spacing[index]!;
			const density = step / height;
			layer.visible = density > 0.014 && density < 20;
			if (!layer.visible) continue;
			const coarse = step * 10;
			layer.position.set(Math.round(x / coarse) * coarse, 0, Math.round(z / coarse) * coarse);
			(layer.material as LineBasicMaterial).opacity = Math.min(0.24, (density - 0.014) * 2);
		}
		this._axes.scale.setScalar(Math.min(480, Math.max(8, height * 16, Math.hypot(x, z) * 1.5)));
	}

	public Dispose(): void {
		this._scene.background = this._original;
		this._texture?.dispose();
		this._scene.remove(this._lines);
		for (const line of [...this._layers, this._axes]) {
			line.geometry.dispose();
			(line.material as LineBasicMaterial).dispose();
		}
	}

	private Layer(step: number): LineSegments {
		const position: number[] = [], colors: number[] = [];
		for (let i = -Radius; i <= Radius; i++) {
			if (i % 10 === 0 && step !== Spacing.at(-1)) continue;
			for (let j = -Radius; j < Radius; j += 4) {
				const a = j, b = j + 4;
				position.push(i * step, 0, a * step, i * step, 0, b * step, a * step, 0, i * step, b * step, 0, i * step);
				for (const end of [a, b, a, b]) {
					const alpha = Math.max(0, 1 - Math.hypot(i, end) / Radius);
					colors.push(1, 1, 1, alpha * alpha * (step >= 1 ? .5 : .30));
				}
			}
		}
		return this.MakeLines(position, colors);
	}

	private MakeLines(position: number[], colors: number[]): LineSegments {
		const geometry = new BufferGeometry();
		geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
		geometry.setAttribute("color", new Float32BufferAttribute(colors, 4));
		return new LineSegments(geometry, new LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }));
	}
}
