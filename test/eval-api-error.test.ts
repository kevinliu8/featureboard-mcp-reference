import { expect, it } from "vitest";
import { apiError } from "../evals/api-error";
it("identifies an unavailable model and stops repeated configuration failures", async () => {
	const error = await apiError(
		Response.json(
			{
				error: {
					code: "model_not_found",
					message: "The model gpt4.1 does not exist or you do not have access to it.",
				},
			},
			{ status: 404 },
		),
		"gpt4.1",
		"test-secret",
	);
	expect(error.stopSuite).toBe(true);
	expect(error.message).toContain('EVAL_MODEL="gpt4.1"');
	expect(error.message).toContain("model_not_found");
});
it("redacts API credentials from provider diagnostics", async () => {
	const error = await apiError(
		Response.json(
			{ error: { message: "Incorrect API key provided: test-secret" } },
			{ status: 401 },
		),
		"gpt-4.1",
		"test-secret",
	);
	expect(error.message).not.toContain("test-secret");
	expect(error.message).toContain("[redacted]");
	expect(error.stopSuite).toBe(true);
});
it("handles non-JSON provider failures without dumping their contents", async () => {
	const error = await apiError(
		new Response("private upstream body", { status: 503 }),
		"gpt-4.1",
		"test-secret",
	);
	expect(error.message).toContain("503");
	expect(error.message).not.toContain("private upstream body");
	expect(error.stopSuite).toBe(false);
});
