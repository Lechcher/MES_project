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
			totalCount
			edges {
				cursor
				node {
					id
					displayName
					numberOfOrders
					defaultEmailAddress { emailAddress }
					amountSpent { amount currencyCode }
				}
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
	numberOfOrders: number;
}

export async function listSegmentMembers(
	deps: AdminDeps,
	input: {
		storeId: string;
		segmentId: string;
		first?: number | null;
		after?: string | null;
	},
): Promise<ShopifyPage<SegmentMemberShape> & { totalCount: number | null }> {
	const data = await adminRead<{
		customerSegmentMembers?: {
			totalCount?: number | null;
			edges?: {
				node?: {
					id: string;
					displayName?: string;
					numberOfOrders?: string | number | null;
					defaultEmailAddress?: { emailAddress?: string } | null;
					amountSpent?: { amount?: string; currencyCode?: string } | null;
				} | null;
			}[];
			pageInfo?: PageInfo;
		};
	}>(deps, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		key: `segment-members:${input.segmentId}:${input.after ?? ""}`,
		document: SEGMENT_MEMBERS,
		variables: {
			segmentId: input.segmentId,
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
		},
	});
	const connection = data.customerSegmentMembers;
	const page = pageOf(
		(connection?.edges ?? [])
			.map((edge) => edge.node)
			.filter((node): node is NonNullable<typeof node> => Boolean(node))
			.map((node) => ({
				id: node.id,
				displayName: node.displayName ?? "",
				email: node.defaultEmailAddress?.emailAddress ?? null,
				amountSpent: toMinorUnits(node.amountSpent?.amount ?? "0"),
				currency: node.amountSpent?.currencyCode ?? "USD",
				numberOfOrders: Number(node.numberOfOrders ?? 0),
			})),
		connection?.pageInfo,
	);
	return {
		...page,
		totalCount:
			connection?.totalCount === undefined || connection?.totalCount === null
				? null
				: Number(connection.totalCount),
	};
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

/** Create a second segment with the same query and a distinct name. */
export async function duplicateSegment(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<SegmentShape> {
	let after: string | null = null;
	let source: SegmentShape | null = null;
	for (let page = 0; page < 10; page += 1) {
		const listing = await listSegments(
			{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
			{ storeId: input.storeId, first: 50, after },
		);
		source = listing.nodes.find((node) => node.id === input.id) ?? null;
		if (source || !listing.hasNextPage) break;
		after = listing.endCursor;
	}
	if (!source) {
		throw new DomainError("NOT_FOUND", "Segment not found.");
	}
	return createSegment(
		ctx,
		{
			storeId: input.storeId,
			name: `${source.name} (copy)`,
			query: source.query,
		},
		deps,
	);
}

/* ------------------------------------------------------------------ */
/* Companies (B2B)                                                     */
/* ------------------------------------------------------------------ */

export interface CompanyLocationShape {
	id: string;
	name: string;
	phone: string | null;
	address1: string | null;
	city: string | null;
	province: string | null;
	country: string | null;
	zip: string | null;
	taxExempt: boolean;
}

export interface CompanyContactShape {
	id: string;
	firstName: string | null;
	lastName: string | null;
	displayName: string;
	email: string | null;
	title: string | null;
	isMainContact: boolean;
	phone: string | null;
}

export interface CompanyShape {
	id: string;
	name: string;
	note: string | null;
	customerSince: string | null;
	locations: CompanyLocationShape[];
	contacts: CompanyContactShape[];
	contactsCount: number;
	locationsCount: number;
	ordersCount: number;
	totalSpent: number;
	currency: string | null;
}

const COMPANY_FIELDS = /* GraphQL */ `
	id
	name
	note
	customerSince
	contactsCount { count }
	locationsCount { count }
	ordersCount { count }
	totalSpent { amount currencyCode }
	contacts(first: 50) {
		nodes {
			id
			title
			isMainContact
			customer {
				id
				firstName
				lastName
				displayName
				email
				phone
			}
		}
	}
	locations(first: 50) {
		nodes {
			id
			name
			phone
			billingAddress {
				address1
				city
				province
				country
				zip
			}
			taxSettings { taxExempt }
		}
	}
`;

const COMPANY_LIST = /* GraphQL */ `
	query Companies($first: Int!, $after: String, $query: String) {
		companies(first: $first, after: $after, query: $query) {
			nodes { ${COMPANY_FIELDS} }
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const COMPANY_ONE = /* GraphQL */ `
	query Company($id: ID!) {
		company(id: $id) { ${COMPANY_FIELDS} }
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
	contactsCount?: { count?: number } | null;
	locationsCount?: { count?: number } | null;
	ordersCount?: { count?: number } | null;
	totalSpent?: { amount?: string; currencyCode?: string } | null;
	contacts?: {
		nodes?: {
			id: string;
			title?: string | null;
			isMainContact?: boolean;
			customer?: {
				id?: string;
				firstName?: string | null;
				lastName?: string | null;
				displayName?: string | null;
				email?: string | null;
				phone?: string | null;
			} | null;
		}[];
	};
	locations?: {
		nodes?: {
			id: string;
			name?: string | null;
			phone?: string | null;
			billingAddress?: {
				address1?: string | null;
				city?: string | null;
				province?: string | null;
				country?: string | null;
				zip?: string | null;
			} | null;
			taxSettings?: { taxExempt?: boolean } | null;
		}[];
	};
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
			phone: node.phone ?? null,
			address1: node.billingAddress?.address1 ?? null,
			city: node.billingAddress?.city ?? null,
			province: node.billingAddress?.province ?? null,
			country: node.billingAddress?.country ?? null,
			zip: node.billingAddress?.zip ?? null,
			taxExempt: Boolean(node.taxSettings?.taxExempt),
		})),
		contacts: (raw.contacts?.nodes ?? []).map((node) => ({
			id: node.id,
			firstName: node.customer?.firstName ?? null,
			lastName: node.customer?.lastName ?? null,
			displayName:
				node.customer?.displayName ??
				node.customer?.email ??
				node.customer?.phone ??
				"",
			email: node.customer?.email ?? null,
			title: node.title ?? null,
			isMainContact: Boolean(node.isMainContact),
			phone: node.customer?.phone ?? null,
		})),
		contactsCount: Number(raw.contactsCount?.count ?? 0),
		locationsCount: Number(raw.locationsCount?.count ?? 0),
		ordersCount: Number(raw.ordersCount?.count ?? 0),
		totalSpent: toMinorUnits(raw.totalSpent?.amount ?? "0"),
		currency: raw.totalSpent?.currencyCode ?? null,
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
		key: `companies:${input.search ?? ""}:${input.after ?? ""}`,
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

export async function getCompany(
	deps: AdminDeps,
	input: { storeId: string; id: string },
): Promise<CompanyShape> {
	const data = await adminRead<{ company?: RawCompany | null }>(deps, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		key: `company:${input.id}`,
		document: COMPANY_ONE,
		variables: { id: input.id },
	});
	if (!data.company) {
		throw new DomainError("NOT_FOUND", "Company not found.");
	}
	return toCompany(data.company);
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

export async function deleteCompany(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<boolean> {
	const data = await adminWrite<{
		companyDelete?: {
			deletedCompanyId?: string | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation CompanyDelete($id: ID!) {
				companyDelete(id: $id) {
					deletedCompanyId
					userErrors { field message }
				}
			}
		`,
		variables: { id: input.id },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.company.delete",
			resourceType: "shoptify_company",
			resourceId: input.id,
		},
	});
	rejectUserErrors(data.companyDelete?.userErrors, "Could not delete the company");
	return Boolean(data.companyDelete?.deletedCompanyId);
}

export interface CompanyLocationInput {
	storeId: string;
	companyId: string;
	locationId?: string | null;
	name?: string | null;
	phone?: string | null;
	address1?: string | null;
	city?: string | null;
	provinceCode?: string | null;
	countryCode?: string | null;
	zip?: string | null;
	taxExempt?: boolean | null;
}

const COMPANY_LOCATION_FIELDS = /* GraphQL */ `
	id
	name
	phone
	billingAddress { address1 city province country zip }
	taxSettings { taxExempt }
`;

function companyLocationVariables(input: CompanyLocationInput): Record<string, unknown> {
	const location: Record<string, unknown> = {};
	if (input.name !== undefined) location.name = input.name;
	if (input.phone !== undefined) location.phone = input.phone;
	if (input.taxExempt !== undefined) location.taxExempt = input.taxExempt;
	if (
		input.address1 !== undefined ||
		input.city !== undefined ||
		input.countryCode !== undefined ||
		input.zip !== undefined
	) {
		location.billingAddress = {
			address1: input.address1 ?? null,
			city: input.city ?? null,
			zoneCode: input.provinceCode ?? null,
			countryCode: input.countryCode ?? null,
			zip: input.zip ?? null,
		};
	}
	return location;
}

export async function createCompanyLocation(
	ctx: ViewerContext,
	input: CompanyLocationInput,
	deps: WriteDeps = {},
): Promise<CompanyShape> {
	const data = await adminWrite<{
		companyLocationCreate?: {
			companyLocation?: { id: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation LocationCreate($companyId: ID!, $input: CompanyLocationInput!) {
				companyLocationCreate(companyId: $companyId, input: $input) {
					companyLocation { ${COMPANY_LOCATION_FIELDS} }
					userErrors { field message }
				}
			}
		`,
		variables: {
			companyId: input.companyId,
			input: companyLocationVariables(input),
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.company.location.create",
			resourceType: "shoptify_company",
			resourceId: input.companyId,
		},
	});
	rejectUserErrors(
		data.companyLocationCreate?.userErrors,
		"Could not add the location",
	);
	return getCompany(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		{ storeId: input.storeId, id: input.companyId },
	);
}

export async function updateCompanyLocation(
	ctx: ViewerContext,
	input: CompanyLocationInput,
	deps: WriteDeps = {},
): Promise<CompanyShape> {
	if (!input.locationId) {
		throw new DomainError("VALIDATION_FAILED", "A location id is required.");
	}
	const data = await adminWrite<{
		companyLocationUpdate?: {
			companyLocation?: { id: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation LocationUpdate(
				$locationId: ID!
				$input: CompanyLocationUpdateInput!
			) {
				companyLocationUpdate(companyLocationId: $locationId, input: $input) {
					companyLocation { id }
					userErrors { field message }
				}
			}
		`,
		variables: {
			locationId: input.locationId,
			input: {
				name: input.name ?? null,
				phone: input.phone ?? null,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.company.location.update",
			resourceType: "shoptify_company",
			resourceId: input.companyId,
		},
	});
	rejectUserErrors(
		data.companyLocationUpdate?.userErrors,
		"Could not update the location",
	);
	return getCompany(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		{ storeId: input.storeId, id: input.companyId },
	);
}

export async function deleteCompanyLocation(
	ctx: ViewerContext,
	input: { storeId: string; companyId: string; locationId: string },
	deps: WriteDeps = {},
): Promise<CompanyShape> {
	const data = await adminWrite<{
		companyLocationDelete?: {
			deletedCompanyLocationId?: string | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation LocationDelete($locationId: ID!) {
				companyLocationDelete(companyLocationId: $locationId) {
					deletedCompanyLocationId
					userErrors { field message }
				}
			}
		`,
		variables: { locationId: input.locationId },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.company.location.delete",
			resourceType: "shoptify_company",
			resourceId: input.companyId,
		},
	});
	rejectUserErrors(
		data.companyLocationDelete?.userErrors,
		"Could not delete the location",
	);
	return getCompany(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		{ storeId: input.storeId, id: input.companyId },
	);
}

export interface CompanyContactInput {
	storeId: string;
	companyId: string;
	contactId?: string | null;
	firstName?: string | null;
	lastName?: string | null;
	email?: string | null;
	title?: string | null;
	phone?: string | null;
}

export async function createCompanyContact(
	ctx: ViewerContext,
	input: CompanyContactInput,
	deps: WriteDeps = {},
): Promise<CompanyShape> {
	const data = await adminWrite<{
		companyContactCreate?: {
			companyContact?: { id: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation ContactCreate($companyId: ID!, $input: CompanyContactInput!) {
				companyContactCreate(companyId: $companyId, input: $input) {
					companyContact { id }
					userErrors { field message }
				}
			}
		`,
		variables: {
			companyId: input.companyId,
			input: {
				firstName: input.firstName ?? null,
				lastName: input.lastName ?? null,
				email: input.email ?? null,
				title: input.title ?? null,
				phone: input.phone ?? null,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.company.contact.create",
			resourceType: "shoptify_company",
			resourceId: input.companyId,
		},
	});
	rejectUserErrors(
		data.companyContactCreate?.userErrors,
		"Could not add the contact",
	);
	return getCompany(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		{ storeId: input.storeId, id: input.companyId },
	);
}

export async function updateCompanyContact(
	ctx: ViewerContext,
	input: CompanyContactInput,
	deps: WriteDeps = {},
): Promise<CompanyShape> {
	if (!input.contactId) {
		throw new DomainError("VALIDATION_FAILED", "A contact id is required.");
	}
	const data = await adminWrite<{
		companyContactUpdate?: {
			companyContact?: { id: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation ContactUpdate(
				$companyContactId: ID!
				$input: CompanyContactInput!
			) {
				companyContactUpdate(companyContactId: $companyContactId, input: $input) {
					companyContact { id }
					userErrors { field message }
				}
			}
		`,
		variables: {
			companyContactId: input.contactId,
			input: {
				firstName: input.firstName ?? null,
				lastName: input.lastName ?? null,
				email: input.email ?? null,
				title: input.title ?? null,
				phone: input.phone ?? null,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.company.contact.update",
			resourceType: "shoptify_company",
			resourceId: input.companyId,
		},
	});
	rejectUserErrors(
		data.companyContactUpdate?.userErrors,
		"Could not update the contact",
	);
	return getCompany(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		{ storeId: input.storeId, id: input.companyId },
	);
}

export async function deleteCompanyContact(
	ctx: ViewerContext,
	input: { storeId: string; companyId: string; contactId: string },
	deps: WriteDeps = {},
): Promise<CompanyShape> {
	const data = await adminWrite<{
		companyContactDelete?: {
			deletedCompanyContactId?: string | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation ContactDelete($companyContactId: ID!) {
				companyContactDelete(companyContactId: $companyContactId) {
					deletedCompanyContactId
					userErrors { field message }
				}
			}
		`,
		variables: { companyContactId: input.contactId },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.company.contact.delete",
			resourceType: "shoptify_company",
			resourceId: input.companyId,
		},
	});
	rejectUserErrors(
		data.companyContactDelete?.userErrors,
		"Could not delete the contact",
	);
	return getCompany(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		{ storeId: input.storeId, id: input.companyId },
	);
}
