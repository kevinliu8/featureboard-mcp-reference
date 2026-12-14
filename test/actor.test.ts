import { describe, expect, it } from "vitest";
import { requireActor, requireWriteScope } from "../src/actor";

describe("write auth", () => {
	it("throws when the caller has no user or org", () => {
		expect(() => requireActor()).toThrow(/Authenticated user is required/);
	});

	it("throws when the write scope is missing", () => {
		expect(() => requireWriteScope()).toThrow(/insufficient_scope/);
	});
});
