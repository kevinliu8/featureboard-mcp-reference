import {
	featureRequests,
	type FeatureRequest,
	type FeatureStatus,
	type OrgId,
} from "./seed";

export const featureSorts = ["arr_desc", "arr_asc", "votes_desc"] as const;

export type FeatureSort = (typeof featureSorts)[number];

export interface FeatureRequestSummary {
	id: string;
	title: string;
	votes: number;
	arrAtStake: number;
	status: FeatureStatus;
}

export interface ListFeatureRequestFilters {
	status?: FeatureStatus;
	sort?: FeatureSort;
}

export const featureRequestNotFound = {
	found: false,
	message: "not found",
} as const;

export type FeatureRequestLookup =
	| { found: true; request: FeatureRequestRecord }
	| typeof featureRequestNotFound;

export interface FeatureRequestRecord {
	id: string;
	orgId: OrgId;
	title: string;
	votes: number;
	arrAtStake: number;
	status: FeatureStatus;
	description: string;
}

function compareRequests(sort: FeatureSort) {
	return (left: FeatureRequest, right: FeatureRequest) => {
		const byId = left.id.localeCompare(right.id);
		switch (sort) {
			case "arr_asc":
				return left.arrAtStakeDollars - right.arrAtStakeDollars || byId;
			case "votes_desc":
				return right.votes - left.votes || byId;
			case "arr_desc":
				return right.arrAtStakeDollars - left.arrAtStakeDollars || byId;
		}
	};
}

export function toFeatureRequestRecord(request: FeatureRequest): FeatureRequestRecord {
	return {
		id: request.id,
		orgId: request.orgId,
		title: request.title,
		votes: request.votes,
		arrAtStake: request.arrAtStakeDollars,
		status: request.status,
		description: request.description,
	};
}

function toSummary(request: FeatureRequest): FeatureRequestSummary {
	return {
		id: request.id,
		title: request.title,
		votes: request.votes,
		arrAtStake: request.arrAtStakeDollars,
		status: request.status,
	};
}

export function listFeatureRequests(
	orgId: OrgId,
	filters: ListFeatureRequestFilters = {},
	rows: readonly FeatureRequest[] = featureRequests,
): FeatureRequestSummary[] {
	const sort = filters.sort ?? "arr_desc";
	return rows
		.filter((request) => request.orgId === orgId)
		.filter(
			(request) =>
				filters.status === undefined || request.status === filters.status,
		)
		.slice()
		.sort(compareRequests(sort))
		.map(toSummary);
}

export function getFeatureRequest(orgId: OrgId, id: string): FeatureRequestLookup {
	const request = featureRequests.find(
		(row) => row.id === id && row.orgId === orgId,
	);
	if (!request) return featureRequestNotFound;
	return { found: true, request: toFeatureRequestRecord(request) };
}
