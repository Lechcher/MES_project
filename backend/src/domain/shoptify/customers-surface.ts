/**
 * Customer management surfaces beyond the aggregated profiles: segments and
 * B2B companies. Reads are live through the admin cache; writes go through
 * `adminWrite` (group assertion, invalidation, audit).
 */

import type { ViewerContext } from "../../graphql/context";
import { DomainError } from "../../graphql/errors";
import {
	type AdminDeps,
	adminRead,
	adminWrite,
	clampShopifyPage,
	rejectUserErrors,
	type ShopifyUserError,
	type WriteDeps,
} from "./admin";
import { toMinorUnits } from "./shapes";

interface PageInfo {
	hasNextPage?: boolean;
	endCursor?: string | null;
}

export interface ShopifyPage<T> {
	nodes: T[];
	hasNextPage: boolean;
	endCursor: string | null;
}

function pageOf<T>(
	nodes: T[] | undefined,
	pageInfo: PageInfo | undefined,
): ShopifyPage<T> {
	return {
		nodes: nodes ?? [],
		hasNextPage: pageInfo?.hasNextPage ?? false,
		endCursor: pageInfo?.endCursor ?? null,
	};
}

/* ------------------------------------------------------------------ */
/* Segments                                                            */
/* ------------------------------------------------------------------ */

export interface SegmentShape {
	id: string;
	name: string;
	query: string;
	createdAt: string | null;
	lastEditDate: string | null;
}

const SEGMENT_FIELDS = /* GraphQL */ `
	id
	name
	query
	createdAt
	lastEditDate
`;

const SEGMENT_LIST = /* GraphQL */ `
	query Segments($first: Int!, $after: String) {
		segments(first: $first, after: $after) {
			nodes { ${SEGMENT_FIELDS} }
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const SEGMENT_MEMBERS = /* GraphQL */ `
	query SegmentMembers($segmentId: ID!, $first: Int!, $after: String) {
		customerSegmentMembers(segmentId: $segmentId, first: $first, after: $after) {
			nodes {
				id
				displayName
				defaultEmailAddress { emailAddress }
				amountSpent { amount currencyCode }
			}
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const SEGMENT_CREATE = /* GraphQL */ `
	mutation SegmentCreate($name: String!, $query: String!) {
		segmentCreate(name: $name, query: $query) {
			segment { ${SEGMENT_FIELDS} }
			userErrors { field message }
		}
	}
`;

const SEGMENT_UPDATE = /* GraphQL */ `
	mutation SegmentUpdate($id: ID!, $name: String, $query: String) {
		segmentUpdate(id: $id, name: $name, query: $query) {
			segment { ${SEGMENT_FIELDS} }
			userErrors { field message }
		}
	}
`;

const SEGMENT_DELETE = /* GraphQL */ `
	mutation SegmentDelete($id: ID!) {
		segmentDelete(id: $id) {
			deletedSegmentId
			userErrors { field message }
		}
	}
`;

interface RawSegment {
	id: string;
	name?: string;
	query?: string;
	createdAt?: string | null;
	lastEditDate?: string | null;
}

function toSegment(raw: RawSegment): SegmentShape {
	return {
		id: raw.id,
		name: raw.name ?? "",
		query: raw.query ?? "",
		createdAt: raw.createdAt ?? null,
		lastEditDate: raw.lastEditDate ?? null,
	};
}

export async function listSegments(
	deps: AdminDeps,
	input: { storeId: string; first?: number | null; after?: string | null },
): Promise<ShopifyPage<SegmentShape>> {
	const data = await adminRead<{
		segments?: { nodes?: RawSegment[]; pageInfo?: PageInfo };
	}>(deps, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		key: "segments",
		document: SEGMENT_LIST,
		variables: {
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
		},
	});
	const connection = data.segments;
	return pageOf((connection?.nodes ?? []).map(toSegment), connection?.pageInfo);
}

export interface SegmentMemberShape {
	id: string;
	displayName: string;
	email: string | null;
	amountSpent: number;
	currency: string;
}

export async function listSegmentMembers(
	deps: AdminDeps,
	input: {
		storeId: string;
		segmentId: string;
		first?: number | null;
		after?: string | null;
	},
): Promise<ShopifyPage<SegmentMemberShape>> {
	const data = await adminRead<{
		customerSegmentMembers?: {
			nodes?: {
				id: string;
				displayName?: string;
				defaultEmailAddress?: { emailAddress?: string } | null;
				amountSpent?: { amount?: string; currencyCode?: string } | null;
			}[];
			pageInfo?: PageInfo;
		};
	}>(deps, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		key: "segment-members",
		document: SEGMENT_MEMBERS,
		variables: {
			segmentId: input.segmentId,
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
		},
	});
	const connection = data.customerSegmentMembers;
	return pageOf(
		(connection?.nodes ?? []).map((node) => ({
			id: node.id,
			displayName: node.displayName ?? "",
			email: node.defaultEmailAddress?.emailAddress ?? null,
			amountSpent: toMinorUnits(node.amountSpent?.amount ?? "0"),
			currency: node.amountSpent?.currencyCode ?? "USD",
		})),
		connection?.pageInfo,
	);
}

function segmentPayload(
	payload:
		| { segment?: RawSegment | null; userErrors?: ShopifyUserError[] }
		| null
		| undefined,
	action: string,
): SegmentShape {
	rejectUserErrors(payload?.userErrors, action);
	if (!payload?.segment) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`${action}: Shopify returned no segment.`,
		);
	}
	return toSegment(payload.segment);
}

export async function createSegment(
	ctx: ViewerContext,
	input: { storeId: string; name: string; query: string },
	deps: WriteDeps = {},
): Promise<SegmentShape> {
	const data = await adminWrite<{
		segmentCreate?: {
			segment?: RawSegment | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: SEGMENT_CREATE,
		variables: { name: input.name, query: input.query },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.segment.create",
			resourceType: "shoptify_segment",
			newData: { name: input.name },
		},
	});
	return segmentPayload(data.segmentCreate, "Could not create the segment");
}

export async function updateSegment(
	ctx: ViewerContext,
	input: {
		storeId: string;
		id: string;
		name?: string | null;
		query?: string | null;
	},
	deps: WriteDeps = {},
): Promise<SegmentShape> {
	const data = await adminWrite<{
		segmentUpdate?: {
			segment?: RawSegment | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: SEGMENT_UPDATE,
		variables: {
			id: input.id,
			name: input.name ?? null,
			query: input.query ?? null,
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.segment.update",
			resourceType: "shoptify_segment",
			resourceId: input.id,
			newData: { name: input.name ?? null },
		},
	});
	return segmentPayload(data.segmentUpdate, "Could not update the segment");
}

export async function deleteSegment(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<boolean> {
	const data = await adminWrite<{
		segmentDelete?: {
			deletedSegmentId?: string | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: SEGMENT_DELETE,
		variables: { id: input.id },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.segment.delete",
			resourceType: "shoptify_segment",
			resourceId: input.id,
		},
	});
	rejectUserErrors(
		data.segmentDelete?.userErrors,
		"Could not delete the segment",
	);
	return Boolean(data.segmentDelete?.deletedSegmentId);
}

/* ------------------------------------------------------------------ */
/* Companies (B2B)                                                     */
/* ------------------------------------------------------------------ */

export interface CompanyShape {
	id: string;
	name: string;
	note: string | null;
	customerSince: string | null;
	locations: { id: string; name: string }[];
}

const COMPANY_FIELDS = /* GraphQL */ `
	id
	name
	note
	customerSince
	locations(first: 50) { nodes { id name } }
`;

const COMPANY_LIST = /* GraphQL */ `
	query Companies($first: Int!, $after: String, $query: String) {
		companies(first: $first, after: $after, query: $query) {
			nodes { ${COMPANY_FIELDS} }
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const COMPANY_CREATE = /* GraphQL */ `
	mutation CompanyCreate($input: CompanyCreateInput!) {
		companyCreate(input: $input) {
			company { ${COMPANY_FIELDS} }
			userErrors { field message }
		}
	}
`;

const COMPANY_UPDATE = /* GraphQL */ `
	mutation CompanyUpdate($companyId: ID!, $input: CompanyInput!) {
		companyUpdate(companyId: $companyId, input: $input) {
			company { ${COMPANY_FIELDS} }
			userErrors { field message }
		}
	}
`;

interface RawCompany {
	id: string;
	name?: string;
	note?: string | null;
	customerSince?: string | null;
	locations?: { nodes?: { id: string; name?: string }[] };
}

function toCompany(raw: RawCompany): CompanyShape {
	return {
		id: raw.id,
		name: raw.name ?? "",
		note: raw.note ?? null,
		customerSince: raw.customerSince ?? null,
		locations: (raw.locations?.nodes ?? []).map((node) => ({
			id: node.id,
			name: node.name ?? "",
		})),
	};
}

export async function listCompanies(
	deps: AdminDeps,
	input: {
		storeId: string;
		first?: number | null;
		after?: string | null;
		search?: string | null;
	},
): Promise<ShopifyPage<CompanyShape>> {
	const data = await adminRead<{
		companies?: { nodes?: RawCompany[]; pageInfo?: PageInfo };
	}>(deps, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		key: "companies",
		document: COMPANY_LIST,
		variables: {
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
			query: input.search ?? null,
		},
	});
	const connection = data.companies;
	return pageOf((connection?.nodes ?? []).map(toCompany), connection?.pageInfo);
}

function companyPayload(
	payload:
		| { company?: RawCompany | null; userErrors?: ShopifyUserError[] }
		| null
		| undefined,
	action: string,
): CompanyShape {
	rejectUserErrors(payload?.userErrors, action);
	if (!payload?.company) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`${action}: Shopify returned no company.`,
		);
	}
	return toCompany(payload.company);
}

export async function createCompany(
	ctx: ViewerContext,
	input: {
		storeId: string;
		name: string;
		note?: string | null;
		locationName?: string | null;
	},
	deps: WriteDeps = {},
): Promise<CompanyShape> {
	const data = await adminWrite<{
		companyCreate?: {
			company?: RawCompany | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: COMPANY_CREATE,
		variables: {
			input: {
				company: { name: input.name, note: input.note ?? null },
				...(input.locationName
					? { companyLocation: { name: input.locationName } }
					: {}),
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.company.create",
			resourceType: "shoptify_company",
			newData: {
				name: input.name,
				locationName: input.locationName ?? null,
			},
		},
	});
	return companyPayload(data.companyCreate, "Could not create the company");
}

export async function updateCompany(
	ctx: ViewerContext,
	input: {
		storeId: string;
		id: string;
		name?: string | null;
		note?: string | null;
	},
	deps: WriteDeps = {},
): Promise<CompanyShape> {
	const data = await adminWrite<{
		companyUpdate?: {
			company?: RawCompany | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: COMPANY_UPDATE,
		variables: {
			companyId: input.id,
			input: { name: input.name ?? null, note: input.note ?? null },
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.company.update",
			resourceType: "shoptify_company",
			resourceId: input.id,
			newData: { name: input.name ?? null },
		},
	});
	return companyPayload(data.companyUpdate, "Could not update the company");
}
