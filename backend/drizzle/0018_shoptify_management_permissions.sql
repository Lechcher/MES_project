-- Permissions introduced with the Shopify commerce management surface. The
-- seed carries the same rows for a fresh database; this keeps databases that
-- were seeded earlier in step without a re-seed.
INSERT INTO "permissions" ("id", "code", "module_code", "description") VALUES
	('perm-shoptify.discount.manage', 'shoptify.discount.manage', 'shoptify', 'Create, edit, activate, deactivate, and delete discounts.'),
	('perm-shoptify.analytics.view', 'shoptify.analytics.view', 'shoptify', 'View the commerce analytics dashboard.')
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
-- Both technical roles hold the new codes; HR and the other roles do not.
INSERT INTO "role_permissions" ("id", "role_id", "permission_id")
SELECT 'rp-' || r.code || '-' || p.code, r.id, p.id
FROM "roles" r
JOIN "permissions" p ON p.code IN ('shoptify.discount.manage', 'shoptify.analytics.view')
WHERE r.code IN ('SUPER_ADMIN', 'TECH_LEAD')
ON CONFLICT DO NOTHING;
