// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { PlayDeferredNotice, PlayMethodNotice } from "../Source/PlayMethodNotice";

describe("Play method notices", () => {
	it("names the applied revision and keeps it when the edit is deferred", () => {
		expect(PlayMethodNotice({
			applied: true,
			revision: 1,
			label: "Counter.Read",
		})).toEqual({
			message: "Updated the running method.",
			caption: "Play r1 · Counter.Read",
			type: "positive",
			timeout: 3000,
			position: "bottom-right",
			group: false,
			html: false,
		});
		expect(PlayMethodNotice({
			applied: false,
			revision: 1,
			label: "Counter.Read",
		})).toMatchObject({
			message: "Kept the running method.",
			caption: "Play r1 · Counter.Read",
			type: "warning",
		});
		expect(PlayMethodNotice({
			applied: false,
			revision: 0,
			label: "Counter.Read",
		}).caption).toBe("No Play revision · Counter.Read");
		expect(PlayDeferredNotice(0)).toEqual({
			message: "Deferred the edit until Stop.",
			caption: "No Play revision",
			type: "warning",
			timeout: 3000,
			position: "bottom-right",
			group: false,
			html: false,
		});
		expect(PlayDeferredNotice(2).caption).toBe("Play r2");
	});
});
