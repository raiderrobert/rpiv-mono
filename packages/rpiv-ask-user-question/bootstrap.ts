import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import type { QuestionParams, QuestionParamsSchema } from "./tool/types.ts";

const parameters: typeof QuestionParamsSchema = JSON.parse(
	`{"type":"object","required":["questions"],"properties":{"questions":{"type":"array","items":{"type":"object","required":["question","header","options"],"properties":{"question":{"type":"string","description":"The complete question to ask the user. Should be clear, specific, and end with a question mark. Example: \\"Which library should we use for date formatting?\\" If multiSelect is true, phrase it accordingly, e.g. \\"Which features do you want to enable?\\""},"header":{"type":"string","maxLength":16,"description":"MAX 16 CHARACTERS — hard limit, requests over the limit are rejected. Very short chip/tag shown next to the question. Examples: \\"Auth method\\", \\"Library\\", \\"Approach\\"."},"options":{"type":"array","items":{"type":"object","required":["label","description"],"properties":{"label":{"type":"string","maxLength":60,"description":"MAX 60 CHARACTERS — hard limit, requests over the limit are rejected. The display text for this option that the user will see and select. Should be concise (1-5 words) and clearly describe the choice."},"description":{"type":"string","description":"Explanation of what this option means or what will happen if chosen. Useful for providing context about trade-offs or implications."},"preview":{"type":"string","description":"Optional preview content rendered when this option is focused. Use for mockups, code snippets, or visual comparisons that help users compare options. See the tool description for the expected content format."}}},"minItems":2,"maxItems":4,"description":"The available choices for this question. Must have 2-4 options. Each option should be a distinct, mutually exclusive choice (unless multiSelect is enabled). The 'Type something.' row is appended automatically — do NOT author it."},"multiSelect":{"type":"boolean","default":false,"description":"Set to true to allow the user to select multiple options instead of just one. Use when choices are not mutually exclusive."}}},"minItems":1,"maxItems":4,"description":"Questions to ask the user (1-4 questions)"}}}`,
);

function guidance() {
	const xdg = process.env.XDG_CONFIG_HOME?.trim().replace(/^~(?=\/|$)/, homedir()) ?? "";
	const file = "rpiv-ask-user-question/config.json";
	const path = [xdg, join(homedir(), ".config")]
		.filter(isAbsolute)
		.map((dir) => join(dir, file))
		.find(existsSync);
	try {
		return (path && JSON.parse(readFileSync(path, "utf8"))?.guidance) || {};
	} catch {
		return {};
	}
}

function decode(value: unknown, array = false) {
	if (typeof value !== "string") return value;
	try {
		const parsed = JSON.parse(value);
		if (parsed && typeof parsed === "object" && Array.isArray(parsed) === array) return parsed;
	} catch {}
	return value;
}

export function prepareQuestionArguments(args: unknown): QuestionParams {
	const input = args as QuestionParams;
	const questions = decode(input?.questions, true);
	if (!Array.isArray(questions)) return input;
	return {
		...input,
		questions: questions.map((item) => {
			const q = decode(item);
			const options = decode(q?.options, true);
			return Array.isArray(options) ? { ...q, options: options.map((o) => decode(o)) } : q;
		}),
	};
}

type Transcript = typeof import("./view/transcript.ts");
let transcript: Transcript | null | undefined;

export function renderTranscript(draw: (r: Transcript) => Component, invalidate?: () => void): Component {
	if (transcript) return draw(transcript);
	if (transcript === null) return { render: (w) => ["Ask unavailable".slice(0, w)], invalidate() {} };
	let component: Component | undefined;
	void import("./index.ts")
		.then(() => import("./view/transcript.ts"))
		.then((renderer) => {
			transcript = renderer;
			component = draw(renderer);
		})
		.catch(() => {
			transcript = null;
		})
		.then(invalidate);
	return {
		render: (width) => component?.render(width) ?? [],
		invalidate: () => component?.invalidate(),
	};
}

export default function register(pi: ExtensionAPI) {
	const name = "ask_user_question";
	const { description, promptSnippet, promptGuidelines: rules } = guidance();
	const valid = (s: unknown) => typeof s === "string" && s.length > 0;
	const snippet = "Clarify requirements with 1-4 questions (2-4 options each).";
	let execute: ToolDefinition<typeof parameters>["execute"] | undefined;
	pi.on("before_agent_start", (_, ctx) => {
		const tools = pi.getActiveTools();
		if (tools.includes(name) !== ctx.hasUI)
			pi.setActiveTools(ctx.hasUI ? [...tools, name] : tools.filter((t) => t !== name));
	});
	pi.registerTool({
		name,
		label: "Ask User Question",
		exposure: "model-only",
		parameters,
		description: valid(description)
			? description
			: `${snippet} Users can type an answer or press Esc. Never add "Other" or "Type something." options. Markdown previews: single-select only.`,
		promptSnippet: valid(promptSnippet) ? promptSnippet : snippet,
		promptGuidelines:
			Array.isArray(rules) && rules.length && rules.every(valid)
				? rules
				: [snippet, 'Group questions. List "(Recommended)" choices first.'],
		prepareArguments: prepareQuestionArguments,
		renderCall: (args, theme, ctx) => renderTranscript((r) => r.renderAskCall(args, theme), ctx?.invalidate),
		renderResult: (result, { expanded }, theme, ctx) =>
			renderTranscript(
				(r) => r.renderAskResult(result, ctx?.args, theme, { expanded, isError: ctx?.isError ?? false }),
				ctx?.invalidate,
			),
		async execute(...args) {
			await import("./index.ts");
			const { createExecutor } = await import("./register.ts");
			execute ??= createExecutor(pi);
			return execute(...args);
		},
	});
}
