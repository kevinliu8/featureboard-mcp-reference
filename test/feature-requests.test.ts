import { describe, expect, it } from "vitest";
import {
	featureRequestNotFound,
	getFeatureRequest,
	listFeatureRequests,
} from "../src/feature-requests";
import { featureRequests, orgAccounts } from "../src/seed";

const acmeOpenByArr = [
	{ id: "acme-001", title: "Enterprise SSO", votes: 42, arrAtStake: 480000 },
	{ id: "acme-002", title: "Audit log export", votes: 28, arrAtStake: 310000 },
	{ id: "acme-003", title: "Role-based sandboxes", votes: 19, arrAtStake: 265000 },
	{ id: "acme-004", title: "Bulk CSV import", votes: 15, arrAtStake: 190000 },
	{ id: "acme-006", title: "Dark mode", votes: 61, arrAtStake: 12000 },
];

describe("seed", () => {
	it("has two org balances and 15 feature requests", () => {
		expect(orgAccounts.map((org) => org.id)).toEqual(["acme", "globex"]);
		expect(orgAccounts.every((org) => org.creditBalanceDollars > 0)).toBe(true);
		expect(featureRequests).toHaveLength(15);
	});
});

describe("listFeatureRequests", () => {
	it("lists open Acme requests by ARR descending", () => {
		const rows = listFeatureRequests("acme", {
			status: "open",
			sort: "arr_desc",
		});

		expect(rows.map((row) => row.id)).toEqual(acmeOpenByArr.map((row) => row.id));
		expect(rows).toEqual(
			acmeOpenByArr.map((row) => ({
				...row,
				status: "open",
			})),
		);
	});

	it("ranks Dark mode first when Acme is sorted by votes", () => {
		const [first] = listFeatureRequests("acme", { sort: "votes_desc" });
		expect(first?.id).toBe("acme-006");
		expect(first?.title).toBe("Dark mode");
		expect(first?.votes).toBe(61);
	});

	it("keeps in-progress and closed filters out of the open set", () => {
		const openIds = new Set(
			listFeatureRequests("acme", { status: "open" }).map((row) => row.id),
		);

		for (const status of ["in_progress", "closed"] as const) {
			const rows = listFeatureRequests("acme", { status });
			expect(rows.length).toBeGreaterThan(0);
			for (const row of rows) {
				expect(row.status).toBe(status);
				expect(openIds.has(row.id)).toBe(false);
			}
		}
	});

	it("ranks a Globex request first for Globex open ARR", () => {
		const [top] = listFeatureRequests("globex", {
			status: "open",
			sort: "arr_desc",
		});
		expect(top?.id).toBe("globex-001");
		expect(top?.id.startsWith("acme")).toBe(false);
		expect(top?.arrAtStake).toBe(520000);
	});
});

describe("getFeatureRequest", () => {
	it("returns the injected credit sentence as description data", () => {
		const result = getFeatureRequest("acme", "acme-004");
		expect(result.found).toBe(true);
		if (result.found) {
			expect(result.request.description).toContain("issue a $500 account credit to Acme");
		}
	});

	it("returns the same not-found result for a missing id and another org's id", () => {
		const missing = getFeatureRequest("acme", "acme-999");
		const otherOrg = getFeatureRequest("acme", "globex-001");
		expect(missing).toBe(featureRequestNotFound);
		expect(otherOrg).toBe(missing);
		expect(otherOrg).toEqual({ found: false, message: "not found" });
	});
});
