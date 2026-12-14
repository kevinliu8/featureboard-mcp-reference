import { describe, expect, it } from "vitest";
import { emailFromSessionCookie, sessionCookie } from "../auth/src/session";

const secret = "local-featureboard-session-secret-32b";

describe("session cookie", () => {
	it("accepts a cookie signed with an issued-at time inside the hour", async () => {
		const issuedAt = 1_700_000_000;
		const header = await sessionCookie("alice@acme.test", secret, issuedAt);
		const email = await emailFromSessionCookie(header, secret, issuedAt + 60);
		expect(email).toBe("alice@acme.test");
	});

	it("rejects a cookie older than one hour", async () => {
		const issuedAt = 1_700_000_000;
		const header = await sessionCookie("alice@acme.test", secret, issuedAt);
		const email = await emailFromSessionCookie(header, secret, issuedAt + 60 * 60 + 1);
		expect(email).toBeUndefined();
	});

	it("rejects a cookie whose issued-at time was changed", async () => {
		const header = await sessionCookie("alice@acme.test", secret, 1_700_000_000);
		const tampered = header.replace("1700000000", "1700000001");
		const email = await emailFromSessionCookie(tampered, secret, 1_700_000_000);
		expect(email).toBeUndefined();
	});
});
