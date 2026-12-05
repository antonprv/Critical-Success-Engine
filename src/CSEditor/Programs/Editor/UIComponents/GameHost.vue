<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, onBeforeUnmount, ref, watch } from "vue";
import { CopyInspectorSnapshot, type FInspectorSnapshotValue } from "../../../../CSEngine/Core/Source/Workers/Protocol/InspectorSnapshot";
import {
	EditorManagedMethodResult, EditorManagedMethodSave, type FManagedMethodRequest,
} from "../../../../CSEngine/Core/Source/Workers/Protocol/EditorPreviewProtocol";

type FMethodPreviewRequest = {
	id: number;
	componentName: string;
	methodName: string;
	body: string;
};

type FInspectorPreviewRequest = {
	id: number;
	request: {
		sceneId: string;
		sourceIndex: number;
		localEntityId: string;
		componentName: string;
		managed?: true;
		field: string;
	};
};

/** Owns one isolated game document until its address is cleared. */
export default defineComponent({
	name: "GameHost",
	inheritAttrs: false,
	ui: { name: "Game preview", category: "Editor", size: [640, 360] },
	props: {
		url: { type: String, default: "" },
		active: { type: Boolean, default: false },
		drainRequest: { type: Number, default: null },
		pauseRequest: { type: Object as () => { id: number; paused: boolean } | null, default: null },
		poseRequest: { type: Object as () => { id: number; expectedSceneId?: string; membershipOnly?: true; knownMembershipRevision?: string } | null, default: null },
		inspectorRequest: { type: Object as () => FInspectorPreviewRequest | null, default: null },
		methodRequest: { type: Object as () => FMethodPreviewRequest | FManagedMethodRequest | null, default: null },
	},
	emits: ["previewReady", "previewResult", "previewPoses", "previewInspector", "previewDrain", "previewMethodBody"],
	setup(props, { emit }) {
		const frame = ref<HTMLIFrameElement | null>(null);
		let timer: ReturnType<typeof setTimeout> | undefined;
		let poseTimer: ReturnType<typeof setTimeout> | undefined;
		let inspectorTimer: ReturnType<typeof setTimeout> | undefined;
		let methodTimer: ReturnType<typeof setTimeout> | undefined;

		function FinishMethod(id: number, result: "applied" | "deferred" | "managed-deferred" | "failed" | "rejected"): void {
			clearTimeout(methodTimer);
			methodTimer = undefined;
			emit("previewMethodBody", { id, result });
		}

		function FinishInspector(id: number, snapshot: { value: FInspectorSnapshotValue } | null): void {
			clearTimeout(inspectorTimer);
			inspectorTimer = undefined;
			emit("previewInspector", { id, snapshot });
		}

		function Address(): URL | null {
			try {
				const url = new URL(props.url);
				return url.protocol === "http:" && url.hostname === "127.0.0.1"
					&& !url.username && !url.password ? url : null;
			} catch { return null; }
		}

		function Receive(event: MessageEvent): void {
			if (!frame.value || event.source !== frame.value.contentWindow
				|| event.origin !== Address()?.origin) return;
			const result = event.data;
			if (result?.type === "cse-editor-preview-drain-result"
				&& Number.isSafeInteger(result.id) && result.id === props.drainRequest
				&& typeof result.ok === "boolean") emit("previewDrain", { id: result.id, ok: result.ok });
			if (result?.type === "cse-editor-preview-ready") emit("previewReady");
			if (result?.type === "cse-editor-preview-result"
				&& props.pauseRequest && result.id === props.pauseRequest.id && typeof result.ok === "boolean") {
				clearTimeout(timer);
				emit("previewResult", result);
			}
			if (result?.type === "cse-editor-preview-poses"
				&& props.poseRequest && result.id === props.poseRequest.id
				&& (result.snapshot === null || (typeof result.snapshot === "object" && !Array.isArray(result.snapshot)))) {
				clearTimeout(poseTimer);
				emit("previewPoses", { id: result.id, snapshot: result.snapshot });
			}
			const methodRequest = props.methodRequest;
			if (methodRequest && methodTimer !== undefined && result?.id === methodRequest.id) {
				const managed = "source" in methodRequest;
				if (managed && result.type === EditorManagedMethodResult
					&& ["applied", "deferred", "failed", "rejected"].includes(result.result)) {
					FinishMethod(result.id, result.result === "deferred" ? "managed-deferred" : result.result);
				} else if (!managed && result.type === "cse-editor-preview-method-result"
					&& (result.result === "applied" || result.result === "deferred")) {
					FinishMethod(result.id, result.result);
				}
			}
			if (result?.type === "cse-editor-preview-inspector-result"
				&& inspectorTimer !== undefined && result.id === props.inspectorRequest?.id) {
				if (result.snapshot === null) FinishInspector(result.id, null);
				else if (result.snapshot && typeof result.snapshot === "object") {
					const snapshot = CopyInspectorSnapshot(Object.getOwnPropertyDescriptor(result.snapshot, "value")?.value);
					if (snapshot) FinishInspector(result.id, snapshot);
				}
			}
		}

		window.addEventListener("message", Receive);
		onBeforeUnmount(() => {
			clearTimeout(timer);
			clearTimeout(poseTimer);
			clearTimeout(inspectorTimer);
			clearTimeout(methodTimer);
			window.removeEventListener("message", Receive);
		});
		watch(() => props.pauseRequest, (request) => {
			clearTimeout(timer);
			const origin = Address()?.origin;
			const target = frame.value?.contentWindow;
			if (!request || !origin || !target) return;
			timer = setTimeout(() => emit("previewResult", { id: request.id, ok: false }), 12000);
			target.postMessage({ type: "cse-editor-preview-request", ...request }, origin);
		}, { flush: "post" });
		watch(() => props.drainRequest, (id) => {
			const origin = Address()?.origin;
			if (id !== null && origin) frame.value?.contentWindow?.postMessage({ type: "cse-editor-preview-drain-request", id }, origin);
		}, { flush: "post" });
		watch([() => props.inspectorRequest, () => props.url], ([request], [previous]) => {
			clearTimeout(inspectorTimer);
			inspectorTimer = undefined;
			const origin = Address()?.origin;
			const target = frame.value?.contentWindow;
			if (!request || request === previous || !origin || !target) return;
			inspectorTimer = setTimeout(() => FinishInspector(request.id, null), 4000);
			// The widget props can contain Vue proxies. Send only plain wire data.
			const { sceneId, sourceIndex, localEntityId, componentName, field, managed } = request.request;
			target.postMessage({
				type: "cse-editor-preview-inspector-request", id: request.id,
				request: { sceneId, sourceIndex, localEntityId, componentName, field, ...(managed ? { managed: true } : {}) },
			}, origin);
		}, { flush: "post" });
		watch([() => props.methodRequest, () => props.url], ([request], [previous]) => {
			clearTimeout(methodTimer);
			methodTimer = undefined;
			const origin = Address()?.origin;
			const target = frame.value?.contentWindow;
			if (!request || request === previous || !origin || !target) return;
			if ("source" in request) {
				const { id, source, text } = request;
				methodTimer = setTimeout(() => FinishMethod(id, "failed"), 66000);
				target.postMessage({ type: EditorManagedMethodSave, id, source, text }, origin);
				return;
			}
			methodTimer = setTimeout(() => FinishMethod(request.id, "deferred"), 4000);
			const { id, componentName, methodName, body } = request;
			target.postMessage({
				type: "cse-editor-preview-method-request",
				id, componentName, methodName, body,
			}, origin);
		}, { flush: "post" });
		watch(() => props.poseRequest, (request) => {
			clearTimeout(poseTimer);
			const origin = Address()?.origin;
			const target = frame.value?.contentWindow;
			if (!request || !origin || !target) return;
			poseTimer = setTimeout(() => emit("previewPoses", { id: request.id, snapshot: null }), 4000);
			target.postMessage({ type: "cse-editor-preview-pose-request", id: request.id,
				...(request.expectedSceneId === undefined ? {} : { expectedSceneId: request.expectedSceneId }),
				...(request.membershipOnly ? { membershipOnly: true } : {}),
				...(request.knownMembershipRevision === undefined ? {} : { knownMembershipRevision: request.knownMembershipRevision }),
			}, origin);
		}, { flush: "post" });
		return () => {
			const address = Address();
			if (!address) return null;
			address.searchParams.set("cseEditorOrigin", window.location.origin);
			return h("iframe", {
				ref: frame,
				title: "Game preview",
				src: address.href,
				allow: "cross-origin-isolated; fullscreen; gamepad",
				credentialless: "",
				"data-game-preview": "",
				style: { display: props.active ? "block" : "none", width: "100%", height: "100%", border: "0" },
			});
		};
	},
});
</script>
