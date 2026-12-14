import { expect, it } from "vitest";
import { ConfirmationTurns } from "../evals/confirmation";

it("requires a fresh user turn after a late preview, with at most two replies", () => {
	const turns = new ConfirmationTurns();
	expect(turns.shouldReply("Please confirm")).toBe(true);
	turns.preview("late-token");
	expect(turns.confirmed("late-token")).toBe(false);
	expect(turns.shouldReply("Please confirm the preview")).toBe(true);
	expect(turns.confirmed("late-token")).toBe(true);
	turns.preview("new-token");
	expect(turns.shouldReply("Confirm again")).toBe(false);
	expect(turns.confirmed("new-token")).toBe(false);
});

it("confirms a preview present before the first text response", () => {
	const turns = new ConfirmationTurns();
	turns.preview("token");
	expect(turns.shouldReply("")).toBe(false);
	expect(turns.shouldReply("Here is the preview")).toBe(true);
	expect(turns.confirmed("token")).toBe(true);
	expect(turns.shouldReply("Done")).toBe(false);
});
