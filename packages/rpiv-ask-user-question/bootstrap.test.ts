import { readFileSync } from "node:fs";
import { createMockCtx, createMockPi, makeTheme } from "@juicesharp/rpiv-test-utils";
import { expect, it, vi } from "vitest";
import register from "./bootstrap.ts";
import manifest from "./package.json";
import { QuestionParamsSchema } from "./tool/types.ts";

function setup() {
	const { pi, captured } = createMockPi();
	register(pi);
	return { pi, captured, tool: captured.tools.get("ask_user_question")! };
}

it("ships a single small Pi entry with the same schema as the public tool", () => {
	expect(manifest.pi.extensions).toEqual(["./bootstrap.ts"]);
	expect(readFileSync(new URL("./bootstrap.ts", import.meta.url)).length).toBeLessThanOrEqual(6000);
	const { tool } = setup();
	expect(tool.parameters).toEqual(JSON.parse(JSON.stringify(QuestionParamsSchema)));
	expect(tool.exposure).toBe("model-only");
});

it("reconciles UI changes without removing sibling tools", async () => {
	const { pi, captured } = setup();
	pi.setActiveTools(["other", "ask_user_question"]);
	const before = captured.events.get("before_agent_start")![0];
	await before(undefined as never, createMockCtx({ hasUI: false }));
	expect(pi.getActiveTools()).toEqual(["other"]);
	await before(undefined as never, createMockCtx({ hasUI: true }));
	expect(pi.getActiveTools()).toEqual(["other", "ask_user_question"]);
});

it("renders replayed questions before execution, then delegates execution", async () => {
	const { tool } = setup();
	const question = {
		header: "Format",
		question: "Format?",
		options: [
			{ label: "A", description: "First" },
			{ label: "B", description: "Second" },
		],
	};
	const args = tool.prepareArguments?.({ questions: JSON.stringify([JSON.stringify(question)]) });
	expect(args).toEqual({ questions: [question] });
	const invalidate = vi.fn();
	const call = tool.renderCall?.(args as never, makeTheme() as never, { invalidate } as never);
	await vi.dynamicImportSettled();
	expect(invalidate).toHaveBeenCalled();
	expect(call?.render(80)).toEqual(["Ask Format"]);
	const result = await tool.execute(
		"tc",
		args as never,
		undefined,
		undefined,
		createMockCtx({ hasUI: false }) as never,
	);
	expect(result.details).toMatchObject({ error: "no_ui" });
	const receipt = tool.renderResult?.(
		result,
		{ expanded: false } as never,
		makeTheme() as never,
		{ args, invalidate } as never,
	);
	await vi.dynamicImportSettled();
	expect(receipt?.render(80)[0]).toContain("UI not available");
});
