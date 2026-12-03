/**
 * In-app notification inbox resolvers.
 *
 * The receiving half of the notification model. Every operation acts on the
 * calling viewer's own items — the viewer filter lives in the domain service,
 * not in the arguments, so no caller can widen the view — and a foreign or
 * unknown item fails with the standard not-found error. The outbound delivery
 * log keeps its own `notifications` query, untouched by this file.
 */

import type { Auth } from "../../auth";
import {
	countUnreadInboxItems,
	listInboxItems,
	markAllInboxItemsRead,
	markInboxItemRead,
} from "../../domain/notifications";
import { authorize } from "../access";
import type { ViewerContext } from "../context";
import { clampPageArgs } from "../page-size";
import { pagination, toInboxItem } from "../shapes";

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

const queryResolvers: Record<string, Resolver> = {
	inboxItems: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "inboxItems");
		const { offset, limit } = clampPageArgs(args);
		const page = await listInboxItems(ctx, {
			unreadOnly: args.unreadOnly ?? false,
			offset,
			limit,
		});
		return {
			nodes: page.nodes.map(toInboxItem),
			pageInfo: pagination(offset, limit, page.totalCount),
		};
	},

	unreadInboxCount: async (_parent, _args: any, { ctx }) => {
		authorize(ctx, "unreadInboxCount");
		return countUnreadInboxItems(ctx);
	},
};

const mutationResolvers: Record<string, Resolver> = {
	markInboxItemRead: async (
		_parent,
		args: { id: string },
		{ ctx },
	) => {
		authorize(ctx, "markInboxItemRead");
		return toInboxItem(await markInboxItemRead(ctx, args.id));
	},

	markAllInboxItemsRead: async (_parent, _args: any, { ctx }) => {
		authorize(ctx, "markAllInboxItemsRead");
		return markAllInboxItemsRead(ctx);
	},
};

export const notificationsQuery = queryResolvers as Record<
	string,
	AssembledResolver
>;
export const notificationsMutation = mutationResolvers as Record<
	string,
	AssembledResolver
>;