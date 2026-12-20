import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { registerAnswerChannel } from "./answer-channel.ts";
import { loadConfig, validateGuidanceFields } from "./config.ts";
import { prepareQuestionArguments } from "./tool/normalize-params.ts";
import { MAX_OPTIONS, MAX_QUESTIONS, MIN_OPTIONS, QuestionParamsSchema } from "./tool/types.ts";

/** Canonical tool name — single source of truth shared with the reconcile module. */
export const ASK_USER_QUESTION_TOOL_NAME = "ask_user_question";

/**
 * Attach the reconciler to `before_agent_start` so the active set is fixed up
 * before each turn's tool-list snapshot is read. Safe to call once at load.
 */
export function registerAskUserQuestionReconciler(pi: ExtensionAPI): void {
	pi.on("before_agent_start", async (_event, ctx) => {
		if (pi.getActiveTools().includes(ASK_USER_QUESTION_TOOL_NAME) === ctx.hasUI) return;
		const { reconcileAskUserQuestionTool } = await import("./reconcile.ts");
		reconcileAskUserQuestionTool(pi, ctx);
	});
}

type Transcript = typeof import("./view/transcript.ts");
let transcript: Transcript | undefined;

function renderTranscript(draw: (renderer: Transcript) => Component, invalidate?: () => void): Component {
	if (transcript) return draw(transcript);
	let component: Component | undefined;
	let failed = false;
	void import("./view/transcript.ts")
		.then((renderer) => {
			transcript = renderer;
			component = draw(renderer);
			invalidate?.();
		})
		.catch(() => {
			failed = true;
			invalidate?.();
		});
	return {
		render: (width) => (failed ? ["Ask (transcript unavailable)".slice(0, width)] : (component?.render(width) ?? [])),
		invalidate: () => component?.invalidate(),
	};
}

export const DEFAULT_PROMPT_SNIPPET = `Ask the user up to ${MAX_QUESTIONS} structured questions (${MIN_OPTIONS}-${MAX_OPTIONS} options each) when requirements are ambiguous`;
export const DEFAULT_PROMPT_GUIDELINES: string[] = [
	`Use ask_user_question whenever the user's request is underspecified and you cannot proceed without concrete decisions — you can ask up to ${MAX_QUESTIONS} questions per invocation.`,
	`Each question MUST have ${MIN_OPTIONS}-${MAX_OPTIONS} options. Every option requires a concise label (1-5 words) and a description explaining what the choice means or its trade-offs. The user can additionally type a custom answer via the automatically appended "Type something." row on every question, or press Esc to abandon the questionnaire. Do NOT author "Other" or "Type something." labels yourself — reserved labels are rejected at runtime.`,
	`Set multiSelect: true when multiple answers are valid. Provide an options[].preview markdown string when an option benefits from richer side-by-side context (mockups, code snippets, diagrams, configs) — single-select only. The "Type something." row is appended to every question; in preview mode it expands to the full pane width while typing so the custom answer is not cramped into the narrow options column. If you recommend a specific option, make that the first option and append "(Recommended)" to its label.`,
	"Do not stack multiple ask_user_question calls back-to-back — group all clarifying questions into one invocation.",
];

export const DEFAULT_TOOL_DESCRIPTION = `Ask the user one or more structured questions during execution. Use when you need to:
1. Gather user preferences or requirements
2. Clarify ambiguous instructions
3. Get decisions on implementation choices as you work
4. Offer choices to the user about what direction to take

Usage notes:
- Users can type a custom answer via the automatically appended "Type something." row on every question or press Esc to abandon the questionnaire. Do NOT author "Other" or "Type something." labels yourself — reserved labels are rejected at runtime.
- Use multiSelect: true when multiple answers are valid. The "Type something." row is available on every question, including when options carry a \`preview\`; in preview mode it expands to the full pane width while typing so the custom answer is not cramped into the narrow options column.
- If you recommend a specific option, make that the first option in the list and add "(Recommended)" at the end of the label.

Preview feature:
Use the optional \`preview\` field on options when presenting concrete artifacts that users need to visually compare:
- ASCII mockups of UI layouts or components
- Code snippets showing different implementations
- Diagram variations
- Configuration examples

Preview content is rendered as markdown in a monospace box. Multi-line text with newlines is supported. When any option has a preview, the UI switches to a side-by-side layout with a vertical option list on the left and preview on the right. Do not use previews for simple preference questions where labels and descriptions suffice. Note: previews are only supported for single-select questions (not multiSelect).`;

export function registerAskUserQuestionTool(pi: ExtensionAPI): void {
	const guidance = validateGuidanceFields(loadConfig().guidance);
	const answers = registerAnswerChannel(pi);
	pi.registerTool({
		name: ASK_USER_QUESTION_TOOL_NAME,
		label: "Ask User Question",
		// Interactive: always a top-level call, never from a codemode script, so
		// codemode "only" keeps declaring it to the model (#310).
		exposure: "model-only",
		description: guidance.description ?? DEFAULT_TOOL_DESCRIPTION,
		promptSnippet: guidance.promptSnippet ?? DEFAULT_PROMPT_SNIPPET,
		promptGuidelines: guidance.promptGuidelines ?? DEFAULT_PROMPT_GUIDELINES,
		parameters: QuestionParamsSchema,
		// Undo double-encoded nested arguments before Pi validates them (#244).
		prepareArguments: prepareQuestionArguments,
		renderCall: (args, theme, context) =>
			renderTranscript((renderer) => renderer.renderAskCall(args, theme), context?.invalidate),
		renderResult: (result, { expanded }, theme, context) =>
			renderTranscript(
				(renderer) =>
					renderer.renderAskResult(result, context?.args, theme, { expanded, isError: context?.isError ?? false }),
				context?.invalidate,
			),

		async execute(toolCallId, params, _signal, _onUpdate, ctx) {
			const { executeQuestionnaire } = await import("./ask-user-question.ts");
			return executeQuestionnaire(pi, answers, toolCallId, params, ctx);
		},
	});
}
