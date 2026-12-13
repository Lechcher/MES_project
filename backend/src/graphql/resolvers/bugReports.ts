/**
 * Bug report resolvers.
 *
 * Thin boundary: authorize the operation first, delegate to the domain service
 * (which enforces the same rules against a direct API call), then map the
 * returned views onto the contract's shapes. The viewer filter lives in the
 * domain service — never in the arguments — so no caller can widen the view,
 * and every review operation is refused with `FORBIDDEN` for a caller without
 * review permissions.
 */

import type { Auth } from "../../auth";
import {
	type BugReportFilter,
	bugReportById,
	claimBugReport,
	fileBugReport,
	listBugReports,
	listMyBugReports,
	resolveBugReport,
} from "../../domain/bugReports";
import { authorize } from "../access";
import type { ViewerContext } from "../context";
import { clampPageArgs } from "../page-size";
import { pagination, toBugReport } from "../shapes";

type Resolver = (
	parent: unknown,
	args: any,
	contextValue: { ctx: ViewerContext; auth: Auth },
	info: unknown,
) => unknown;

/** The assembled schema declares the resolver context as `unknown`. */
type AssembledResolver = (
	parent: unknown,
	args: any,
	contextValue: unknown,
	info: unknown,
) => unknown;

function bugReportFilter(args: any): BugReportFilter {
	return { state: args?.filter?.state ?? null };
}

const queryResolvers: Record<string, Resolver> = {
	myBugReports: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "myBugReports");
		const { offset, limit } = clampPageArgs(args);
		const page = await listMyBugReports(
			ctx,
			bugReportFilter(args),
			offset,
			limit,
		);
		return {
			nodes: page.nodes.map(toBugReport),
			pageInfo: pagination(offset, limit, page.totalCount),
		};
	},

	bugReports: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "bugReports");
		const { offset, limit } = clampPageArgs(args);
		const page = await listBugReports(
			ctx,
			bugReportFilter(args),
			offset,
			limit,
		);
		return {
			nodes: page.nodes.map(toBugReport),
			pageInfo: pagination(offset, limit, page.totalCount),
		};
	},

	bugReport: async (_parent, args: { id: string }, { ctx }) => {
		authorize(ctx, "bugReport");
		return toBugReport(await bugReportById(ctx, args.id));
	},
};

const mutationResolvers: Record<string, Resolver> = {
	fileBugReport: async (
		_parent,
		args: {
			input: {
				title: string;
				location: string;
				evidenceAttachmentIds: string[];
			};
		},
		{ ctx },
	) => {
		authorize(ctx, "fileBugReport");
		return toBugReport(
			await fileBugReport(ctx, {
				title: args.input.title,
				location: args.input.location,
				evidenceAttachmentIds: args.input.evidenceAttachmentIds,
			}),
		);
	},

	claimBugReport: async (_parent, args: { id: string }, { ctx }) => {
		authorize(ctx, "claimBugReport");
		return toBugReport(await claimBugReport(ctx, args.id));
	},

	resolveBugReport: async (
		_parent,
		args: {
			id: string;
			input: {
				fixedTitle: string;
				fixedContent: string;
				afterFixAttachmentIds: string[];
			};
		},
		{ ctx },
	) => {
		authorize(ctx, "resolveBugReport");
		return toBugReport(
			await resolveBugReport(ctx, args.id, {
				fixedTitle: args.input.fixedTitle,
				fixedContent: args.input.fixedContent,
				afterFixAttachmentIds: args.input.afterFixAttachmentIds,
			}),
		);
	},
};

export const bugReportsQuery = queryResolvers as Record<
	string,
	AssembledResolver
>;
export const bugReportsMutation = mutationResolvers as Record<
	string,
	AssembledResolver
>;
