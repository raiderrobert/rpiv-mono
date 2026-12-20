import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { expect, it, vi } from "vitest";

it("registers and reconciles an idle session without loading Pi or the questionnaire UI", async () => {
	const loaded: string[] = [];
	const modules = [
		"@earendil-works/pi-tui",
		"@earendil-works/pi-coding-agent",
		"@earendil-works/pi-ai",
		"./index.ts",
		"./register.ts",
		"@juicesharp/rpiv-config",
		"typebox",
		"./ask-user-question.ts",
		"./reconcile.ts",
		"./view/transcript.ts",
		"./state/questionnaire-session.ts",
		"./view/dialog-builder.ts",
		"./state/key-router.ts",
	];
	vi.resetModules();
	vi.useFakeTimers();
	try {
		for (const id of modules)
			vi.doMock(id, () => {
				loaded.push(id);
				return {};
			});
		const { default: register } = await import("./bootstrap.ts");
		const registerTool = vi.fn();
		const on = vi.fn();
		register({
			registerTool,
			on,
			events: { on: vi.fn() },
			getActiveTools: () => ["ask_user_question"],
		} as unknown as ExtensionAPI);
		expect(registerTool).toHaveBeenCalledWith(expect.objectContaining({ name: "ask_user_question" }));
		const handler = on.mock.calls.find(([name]) => name === "before_agent_start")?.[1];
		await handler({}, { hasUI: true });
		await vi.advanceTimersByTimeAsync(60_000);
		await vi.dynamicImportSettled();
		expect(loaded).toEqual([]);
	} finally {
		vi.useRealTimers();
		for (const id of modules) vi.doUnmock(id);
	}
});
