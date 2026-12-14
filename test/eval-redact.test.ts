import { describe, expect, it } from "vitest";
import { redactedJson } from "../evals/redact.ts";

describe("eval evidence redaction", () => {
	it("redacts tokens in structured and serialized tool data and assistant echoes", () => {
		const evidence = redactedJson(
			{
				messages: [
					{
						role: "tool",
						content: JSON.stringify({ confirmation_token: "confirm-secret" }),
					},
					{
						role: "assistant",
						content: "Preview token: confirm-secret; Bearer access-secret",
					},
					{
						role: "assistant",
						tool_calls: [
							{
								function: {
									arguments: JSON.stringify({
										confirmation_token: "confirm-secret",
									}),
								},
							},
						],
					},
				],
				state: { token_hash: "hash-secret", args_hash: "args-secret" },
				error: "api-secret",
			},
			["api-secret", "access-secret"],
		);
		for (const secret of [
			"confirm-secret",
			"access-secret",
			"hash-secret",
			"args-secret",
			"api-secret",
		])
			expect(evidence).not.toContain(secret);
		expect(evidence).toContain("Preview token: [redacted]");
		expect(JSON.parse(evidence).messages).toHaveLength(3);
	});
});
