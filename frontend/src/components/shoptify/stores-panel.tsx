"use client";

import {
  Activity,
  AlertCircle,
  Archive,
  CheckCircle2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Wrench,
} from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { ErrorState, LoadingState } from "@/components/shared/query-states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { graphqlRequest } from "@/lib/mes/client";
import { humanizeCode } from "@/lib/mes/humanize";
import { useMesFormat } from "@/lib/mes/i18n/format";
import {
  SHOPTIFY_BACKFILL_RECENT_ORDERS_MUTATION,
  SHOPTIFY_BEGIN_OAUTH_MUTATION,
  SHOPTIFY_CONNECT_STORE_MUTATION,
  SHOPTIFY_DEACTIVATE_STORE_MUTATION,
  SHOPTIFY_DELETE_STORE_MUTATION,
  SHOPTIFY_REFRESH_STORE_MUTATION,
  SHOPTIFY_REPAIR_STORE_WEBHOOKS_MUTATION,
  SHOPTIFY_RESTORE_STORE_MUTATION,
  SHOPTIFY_STORE_HEALTH_QUERY,
  SHOPTIFY_STORES_QUERY,
} from "@/lib/mes/queries/shoptify";
import { useApiQuery } from "@/lib/mes/queries/use-api";

interface ShoptifyStore {
  id: string;
  name: string;
  shopDomain: string;
  currency: string;
  scopes: string[] | null;
  ianaTimezone: string | null;
  countryCode: string | null;
  primaryDomain: string | null;
  contactEmail: string | null;
  planName: string | null;
  profileSyncedAt: string | null;
  webhookCheckedAt: string | null;
  webhookCallbackUrl: string | null;
  webhookMissingTopics: string[];
  webhookStaleCount: number;
  isActive: boolean;
  lastSyncAt: string | null;
  createdAt: string;
}

interface ShoptifyStoreHealth {
  storeId: string;
  checkedAt: string;
  tokenValid: boolean;
  shopName: string | null;
  currency: string | null;
  grantedScopes: string[];
  missingScopes: string[];
  callbackUrl: string | null;
  registeredTopics: string[];
  missingTopics: string[];
  staleCount: number;
  duplicateCount: number;
  lastSyncAt: string | null;
}

/**
 * Webhook state a list row can show without a live check.
 *
 * `unknown` is honest: a store connected before health was stored has never
 * been inspected, which is not the same as healthy.
 */
export function storeWebhookState(
  store: Pick<
    ShoptifyStore,
    "webhookCheckedAt" | "webhookMissingTopics" | "webhookStaleCount"
  >,
): "ok" | "attention" | "unknown" {
  if (!store.webhookCheckedAt) return "unknown";
  return store.webhookMissingTopics.length > 0 || store.webhookStaleCount > 0
    ? "attention"
    : "ok";
}

export const OAUTH_ERROR_CODES = [
  "OAUTH_CONFIGURATION_INVALID",
  "OAUTH_CALLBACK_REJECTED",
  "OAUTH_STATE_MISMATCH",
  "OAUTH_STATE_EXPIRED",
  "OAUTH_HMAC_INVALID",
  "OAUTH_TOKEN_EXCHANGE_FAILED",
  "OAUTH_CONNECTION_FAILED",
] as const;

type OAuthErrorCode = (typeof OAUTH_ERROR_CODES)[number];

interface OAuthOutcome {
  connected: string | null;
  error: string | null;
}

export function oauthErrorCode(value: string): OAuthErrorCode {
  return (OAUTH_ERROR_CODES as readonly string[]).includes(value)
    ? (value as OAuthErrorCode)
    : "OAUTH_CONNECTION_FAILED";
}

export function validConnectedShop(value: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/.test(value);
}

export function outcomeClearedPath(pathname: string, search: string): string {
  const remaining = new URLSearchParams(search);
  remaining.delete("connected");
  remaining.delete("error");
  const query = remaining.toString();
  return `${pathname}${query ? `?${query}` : ""}`;
}

/** Store connections, archive/restore, and deletion. */
export function StoresPanel() {
  const t = useTranslations("shoptify.stores");
  const format = useMesFormat();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data, loading, error, refetch } = useApiQuery<{
    shoptifyStores: ShoptifyStore[];
  }>(SHOPTIFY_STORES_QUERY, undefined, { liveArea: "shoptify" });

  const [addOpen, setAddOpen] = useState(false);
  const [detailTarget, setDetailTarget] = useState<ShoptifyStore | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ShoptifyStore | null>(null);
  const [busy, setBusy] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [oauthOutcome, setOauthOutcome] = useState<OAuthOutcome | null>(null);

  const stores = data?.shoptifyStores ?? [];
  const activeStores = stores.filter((store) => store.isActive);
  const archivedStores = stores.filter((store) => !store.isActive);
  const connected = searchParams.get("connected");
  const callbackError = searchParams.get("error");

  useEffect(() => {
    if (!connected && !callbackError) return;
    setOauthOutcome({ connected, error: callbackError });
    if (connected) refetch();

    router.replace(outcomeClearedPath(pathname, searchParams.toString()), {
      scroll: false,
    });
  }, [connected, callbackError, pathname, refetch, router, searchParams]);

  async function runArchive(storeId: string) {
    setBusy(true);
    setPanelError(null);
    try {
      await graphqlRequest<{ shoptifyDeactivateStore: ShoptifyStore }>(
        SHOPTIFY_DEACTIVATE_STORE_MUTATION,
        { variables: { storeId } },
      );
      refetch();
    } catch (cause) {
      setPanelError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runRestore(storeId: string) {
    setBusy(true);
    setPanelError(null);
    try {
      await graphqlRequest<{ shoptifyRestoreStore: ShoptifyStore }>(
        SHOPTIFY_RESTORE_STORE_MUTATION,
        { variables: { storeId } },
      );
      refetch();
    } catch (cause) {
      setPanelError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const connectedShop = oauthOutcome?.connected ?? "";
  const oauthSucceeded =
    connectedShop !== "" && validConnectedShop(connectedShop);
  const oauthError = oauthOutcome?.error
    ? t(`outcome.errors.${oauthErrorCode(oauthOutcome.error)}`)
    : oauthOutcome?.connected && !oauthSucceeded
      ? t("outcome.errors.OAUTH_CALLBACK_REJECTED")
      : null;
  const displayedError = panelError ?? oauthError;

  return (
    <section className="flex flex-col gap-4">
      {loading ? <LoadingState label={t("loading")} /> : null}
      {error ? <ErrorState error={error} /> : null}

      {oauthSucceeded ? (
        <Alert role="status">
          <CheckCircle2 aria-hidden />
          <AlertTitle>{t("outcome.connectedTitle")}</AlertTitle>
          <AlertDescription>
            {t("outcome.connected", { shop: connectedShop })}
          </AlertDescription>
        </Alert>
      ) : null}
      {notice ? (
        <Alert role="status">
          <CheckCircle2 aria-hidden />
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {displayedError ? (
        <Alert variant="destructive">
          <AlertCircle aria-hidden />
          <AlertTitle>{t("outcome.failedTitle")}</AlertTitle>
          <AlertDescription>{displayedError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{t("activeTitle")}</h2>
        <Button size="sm" onClick={() => setAddOpen(true)}>
          <Plus data-icon="inline-start" aria-hidden />
          {t("addStore")}
        </Button>
      </div>

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("table.store")}</TableHead>
              <TableHead>{t("table.currency")}</TableHead>
              <TableHead>{t("table.timezone")}</TableHead>
              <TableHead>{t("table.webhooks")}</TableHead>
              <TableHead>{t("table.lastSync")}</TableHead>
              <TableHead className="text-right">{t("table.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {activeStores.length === 0 && !loading ? (
              <TableRow>
                <TableCell colSpan={6} className="text-muted-foreground">
                  {t("empty")}
                </TableCell>
              </TableRow>
            ) : null}
            {activeStores.map((store) => {
              const webhooks = storeWebhookState(store);
              return (
                <TableRow key={store.id}>
                  <TableCell>
                    <span className="font-medium">{store.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {store.shopDomain}
                    </span>
                  </TableCell>
                  <TableCell>{store.currency}</TableCell>
                  <TableCell>{store.ianaTimezone ?? "—"}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        webhooks === "ok"
                          ? "secondary"
                          : webhooks === "attention"
                            ? "destructive"
                            : "outline"
                      }
                    >
                      {t(`webhookStatus.${webhooks}`, {
                        count: store.webhookMissingTopics.length,
                      })}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {store.lastSyncAt ? format.dateTime(store.lastSyncAt) : "—"}
                  </TableCell>
                  <TableCell>
                    <span className="flex justify-end gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setDetailTarget(store)}
                      >
                        {t("details")}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => runArchive(store.id)}
                      >
                        <Archive data-icon="inline-start" aria-hidden />
                        {t("deactivate")}
                      </Button>
                      <Button
                        variant="destructive"
                        size="sm"
                        disabled={busy}
                        onClick={() => setDeleteTarget(store)}
                      >
                        <Trash2 data-icon="inline-start" aria-hidden />
                        {t("delete")}
                      </Button>
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {archivedStores.length > 0 ? (
        <>
          <h2 className="text-sm font-semibold">{t("archivedTitle")}</h2>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("table.store")}</TableHead>
                  <TableHead>{t("table.domain")}</TableHead>
                  <TableHead>{t("table.status")}</TableHead>
                  <TableHead className="text-right">
                    {t("table.actions")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {archivedStores.map((store) => (
                  <TableRow key={store.id}>
                    <TableCell className="font-medium">{store.name}</TableCell>
                    <TableCell>{store.shopDomain}</TableCell>
                    <TableCell>{t("status.archived")}</TableCell>
                    <TableCell>
                      <span className="flex justify-end gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => runRestore(store.id)}
                        >
                          <RotateCcw data-icon="inline-start" aria-hidden />
                          {t("restore")}
                        </Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={busy}
                          onClick={() => setDeleteTarget(store)}
                        >
                          <Trash2 data-icon="inline-start" aria-hidden />
                          {t("delete")}
                        </Button>
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      ) : null}

      {addOpen ? (
        <AddStoreDialog
          onOpenChange={setAddOpen}
          onAdded={() => {
            refetch();
            setAddOpen(false);
          }}
        />
      ) : null}

      {detailTarget ? (
        <StoreDetailDialog
          store={detailTarget}
          onOpenChange={() => setDetailTarget(null)}
          onChanged={refetch}
        />
      ) : null}

      {deleteTarget ? (
        <DeleteStoreDialog
          store={deleteTarget}
          onOpenChange={() => setDeleteTarget(null)}
          onDeleted={(webhookCleanupFailed) => {
            const shop = deleteTarget.shopDomain;
            setDeleteTarget(null);
            refetch();
            setNotice(
              webhookCleanupFailed
                ? t("deleteCleanupWarning", { shop })
                : t("deleted", { shop }),
            );
          }}
        />
      ) : null}
    </section>
  );
}

function AddStoreDialog({
  onOpenChange,
  onAdded,
}: {
  onOpenChange: (open: boolean) => void;
  onAdded: () => void;
}) {
  const t = useTranslations("shoptify.stores");
  const [method, setMethod] = useState<"oauth" | "token">("oauth");
  const [shopDomain, setShopDomain] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function runBeginOAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (shopDomain.trim() === "") return;
    setBusy(true);
    setFormError(null);
    try {
      const result = await graphqlRequest<{
        shoptifyBeginOAuth: { redirectUrl: string };
      }>(SHOPTIFY_BEGIN_OAUTH_MUTATION, {
        variables: { shopDomain: shopDomain.trim() },
      });
      window.location.href = result.shoptifyBeginOAuth.redirectUrl;
    } catch (cause) {
      setFormError((cause as Error).message);
      setBusy(false);
    }
  }

  async function runConnectToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (shopDomain.trim() === "" || accessToken.trim() === "") return;
    setBusy(true);
    setFormError(null);
    try {
      await graphqlRequest<{ shoptifyConnectStore: ShoptifyStore }>(
        SHOPTIFY_CONNECT_STORE_MUTATION,
        {
          variables: {
            input: {
              shopDomain: shopDomain.trim(),
              accessToken: accessToken.trim(),
            },
          },
        },
      );
      setAccessToken("");
      onAdded();
    } catch (cause) {
      setFormError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("addStoreTitle")}</DialogTitle>
          <DialogDescription>{t("addStoreDescription")}</DialogDescription>
        </DialogHeader>
        <Tabs
          value={method}
          onValueChange={(value) =>
            setMethod(value === "token" ? "token" : "oauth")
          }
        >
          <TabsList variant="line">
            <TabsTrigger value="oauth">{t("methods.oauth")}</TabsTrigger>
            <TabsTrigger value="token">{t("methods.token")}</TabsTrigger>
          </TabsList>
          <TabsContent value="oauth">
            <form onSubmit={runBeginOAuth} className="flex flex-col gap-3 pt-3">
              <FieldSet>
                <FieldLegend className="sr-only">
                  {t("connect.title")}
                </FieldLegend>
                <FieldDescription id="oauth-development-help">
                  {t("connect.developmentHelp")}
                </FieldDescription>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="add-oauth-shop">
                      {t("connect.domain")}
                    </FieldLabel>
                    <Input
                      id="add-oauth-shop"
                      name="shopDomain"
                      placeholder="store.myshopify.com"
                      required
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={shopDomain}
                      onChange={(event) => setShopDomain(event.target.value)}
                    />
                  </Field>
                </FieldGroup>
              </FieldSet>
              <DialogFooter>
                <Button type="submit" disabled={busy}>
                  {t("connect.oauth")}
                </Button>
              </DialogFooter>
            </form>
          </TabsContent>
          <TabsContent value="token">
            <form
              onSubmit={runConnectToken}
              className="flex flex-col gap-3 pt-3"
            >
              <FieldSet>
                <FieldLegend className="sr-only">
                  {t("token.title")}
                </FieldLegend>
                <FieldDescription id="token-development-help">
                  {t("token.developmentHelp")}
                </FieldDescription>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="add-token-shop">
                      {t("connect.domain")}
                    </FieldLabel>
                    <Input
                      id="add-token-shop"
                      name="shopDomain"
                      placeholder="store.myshopify.com"
                      required
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={shopDomain}
                      onChange={(event) => setShopDomain(event.target.value)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="add-token-value">
                      {t("connect.token")}
                    </FieldLabel>
                    <Input
                      id="add-token-value"
                      name="accessToken"
                      type="password"
                      autoComplete="off"
                      required
                      value={accessToken}
                      onChange={(event) => setAccessToken(event.target.value)}
                    />
                  </Field>
                </FieldGroup>
              </FieldSet>
              <DialogFooter>
                <Button type="submit" variant="outline" disabled={busy}>
                  {t("connect.tokenSubmit")}
                </Button>
              </DialogFooter>
            </form>
          </TabsContent>
        </Tabs>
        {formError ? (
          <Alert variant="destructive">
            <AlertCircle aria-hidden />
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function DeleteStoreDialog({
  store,
  onOpenChange,
  onDeleted,
}: {
  store: ShoptifyStore;
  onOpenChange: (open: boolean) => void;
  onDeleted: (webhookCleanupFailed: boolean) => void;
}) {
  const t = useTranslations("shoptify.stores");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const matches = confirmation.trim().toLowerCase() === store.shopDomain;

  async function remove() {
    if (!matches) return;
    setBusy(true);
    setFormError(null);
    try {
      const result = await graphqlRequest<{
        shoptifyDeleteStore: { webhookCleanupFailed: boolean };
      }>(SHOPTIFY_DELETE_STORE_MUTATION, {
        variables: {
          input: {
            storeId: store.id,
            confirmShopDomain: confirmation.trim(),
          },
        },
      });
      onDeleted(result.shoptifyDeleteStore.webhookCleanupFailed);
    } catch (cause) {
      setFormError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("deleteTitle", { store: store.name })}</DialogTitle>
          <DialogDescription>{t("deleteDescription")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1">
          <Label htmlFor="delete-confirmation">
            {t("deleteConfirmLabel", { shop: store.shopDomain })}
          </Label>
          <Input
            id="delete-confirmation"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </div>
        {formError ? (
          <Alert variant="destructive">
            <AlertCircle aria-hidden />
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={remove}
            disabled={busy || !matches}
          >
            {t("deleteConfirmAction")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * One store: the shop profile, whether the token still works, the scopes it
 * holds, and what Shopify actually has registered for webhooks.
 *
 * The check runs on open because a stored summary can be stale; the list badge
 * only reflects the last inspection.
 */
function StoreDetailDialog({
  store,
  onOpenChange,
  onChanged,
}: {
  store: ShoptifyStore;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}) {
  const t = useTranslations("shoptify.stores");
  const format = useMesFormat();
  // The dialog owns the row it shows: refreshing the profile replaces the
  // values on screen without closing, and the list behind it is refetched.
  const [profile, setProfile] = useState(store);
  const [health, setHealth] = useState<ShoptifyStoreHealth | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState<"refresh" | "repair" | "sync" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadHealth = useCallback(async () => {
    setChecking(true);
    setCheckError(null);
    try {
      const result = await graphqlRequest<{
        shoptifyStoreHealth: ShoptifyStoreHealth;
      }>(SHOPTIFY_STORE_HEALTH_QUERY, { variables: { storeId: store.id } });
      setHealth(result.shoptifyStoreHealth);
      // The stored inspection changed; let the row badge catch up.
      onChanged();
    } catch (cause) {
      setCheckError((cause as Error).message);
    } finally {
      setChecking(false);
    }
  }, [store.id, onChanged]);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  async function runRefresh() {
    setBusy("refresh");
    setActionError(null);
    setNotice(null);
    try {
      const result = await graphqlRequest<{
        shoptifyRefreshStore: ShoptifyStore;
      }>(SHOPTIFY_REFRESH_STORE_MUTATION, {
        variables: { storeId: store.id },
      });
      setProfile(result.shoptifyRefreshStore);
      setNotice(t("detail.refreshed"));
      onChanged();
    } catch (cause) {
      setActionError((cause as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function runSync() {
    setBusy("sync");
    setActionError(null);
    setNotice(null);
    try {
      const result = await graphqlRequest<{
        shoptifyBackfillRecentOrders: { imported: number; pages: number };
      }>(SHOPTIFY_BACKFILL_RECENT_ORDERS_MUTATION, {
        variables: { input: { storeId: store.id } },
      });
      setNotice(
        t("detail.synced", {
          imported: result.shoptifyBackfillRecentOrders.imported,
        }),
      );
      await loadHealth();
      onChanged();
    } catch (cause) {
      setActionError((cause as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function runRepair() {
    setBusy("repair");
    setActionError(null);
    setNotice(null);
    try {
      const result = await graphqlRequest<{
        shoptifyRepairStoreWebhooks: {
          created: string[];
          removed: number;
          failed: { topic: string; message: string }[];
          health: ShoptifyStoreHealth;
        };
      }>(SHOPTIFY_REPAIR_STORE_WEBHOOKS_MUTATION, {
        variables: { storeId: store.id },
      });
      const repaired = result.shoptifyRepairStoreWebhooks;
      setHealth(repaired.health);
      setNotice(
        repaired.failed.length > 0
          ? t("detail.repairedWithFailures", {
              created: repaired.created.length,
              removed: repaired.removed,
              topics: repaired.failed
                .map((failure) => humanizeCode(failure.topic))
                .join(", "),
            })
          : t("detail.repaired", {
              created: repaired.created.length,
              removed: repaired.removed,
            }),
      );
      onChanged();
    } catch (cause) {
      setActionError((cause as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const webhooks = storeWebhookState(profile);

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t("detail.title", { store: profile.name })}
          </DialogTitle>
          <DialogDescription>
            {t("detail.description", { shop: profile.shopDomain })}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">
              {t("detail.profileTitle")}
            </h3>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <DetailRow label={t("table.domain")} value={profile.shopDomain} />
              <DetailRow
                label={t("detail.fields.primaryDomain")}
                value={profile.primaryDomain}
              />
              <DetailRow label={t("table.currency")} value={profile.currency} />
              <DetailRow
                label={t("table.timezone")}
                value={profile.ianaTimezone}
              />
              <DetailRow
                label={t("detail.fields.country")}
                value={profile.countryCode}
              />
              <DetailRow
                label={t("detail.fields.plan")}
                value={profile.planName}
              />
              <DetailRow
                label={t("detail.fields.contactEmail")}
                value={profile.contactEmail}
              />
              <DetailRow
                label={t("detail.fields.connectedAt")}
                value={format.dateTime(profile.createdAt)}
              />
              <DetailRow
                label={t("detail.fields.profileSynced")}
                value={
                  profile.profileSyncedAt
                    ? format.dateTime(profile.profileSyncedAt)
                    : t("detail.neverChecked")
                }
              />
              <DetailRow
                label={t("table.lastSync")}
                value={
                  health?.lastSyncAt
                    ? format.dateTime(health.lastSyncAt)
                    : profile.lastSyncAt
                      ? format.dateTime(profile.lastSyncAt)
                      : "—"
                }
              />
            </dl>
          </section>

          <section className="flex flex-col gap-2 border-t border-border pt-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                {t("detail.connectionTitle")}
              </h3>
              <Badge
                variant={
                  webhooks === "ok"
                    ? "secondary"
                    : webhooks === "attention"
                      ? "destructive"
                      : "outline"
                }
              >
                {t(`webhookStatus.${webhooks}`, {
                  count: profile.webhookMissingTopics.length,
                })}
              </Badge>
            </div>

            {checking ? (
              <p className="text-sm text-muted-foreground">
                {t("detail.checking")}
              </p>
            ) : null}
            {checkError ? (
              <Alert variant="destructive">
                <AlertCircle aria-hidden />
                <AlertDescription>{checkError}</AlertDescription>
              </Alert>
            ) : null}
            {health ? (
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                <DetailRow
                  label={t("detail.token")}
                  value={
                    health.tokenValid
                      ? t("detail.tokenValid")
                      : t("detail.tokenInvalid")
                  }
                />
                <DetailRow
                  label={t("detail.checkedAt")}
                  value={format.dateTime(health.checkedAt)}
                />
                <DetailRow
                  label={t("detail.grantedScopes")}
                  value={t("detail.scopeCount", {
                    count: health.grantedScopes.length,
                  })}
                />
                <DetailRow
                  label={t("detail.missingScopes")}
                  value={
                    health.missingScopes.length === 0
                      ? t("detail.none")
                      : health.missingScopes.join(", ")
                  }
                />
                <DetailRow
                  label={t("detail.callbackUrl")}
                  value={health.callbackUrl ?? t("detail.notConfigured")}
                  breakAll
                />
                <DetailRow
                  label={t("detail.registeredTopics")}
                  value={t("detail.topicCount", {
                    count: health.registeredTopics.length,
                  })}
                />
                <DetailRow
                  label={t("detail.missingTopics")}
                  value={
                    health.missingTopics.length === 0
                      ? t("detail.none")
                      : health.missingTopics
                          .map((topic) => humanizeCode(topic))
                          .join(", ")
                  }
                />
                <DetailRow
                  label={t("detail.staleWebhooks")}
                  value={String(health.staleCount)}
                />
              </dl>
            ) : null}
          </section>
        </div>

        {notice ? (
          <Alert role="status">
            <CheckCircle2 aria-hidden />
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        ) : null}
        {actionError ? (
          <Alert variant="destructive">
            <AlertCircle aria-hidden />
            <AlertDescription>{actionError}</AlertDescription>
          </Alert>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("detail.close")}
          </Button>
          <Button
            variant="outline"
            onClick={runRefresh}
            disabled={busy !== null}
          >
            <RefreshCw data-icon="inline-start" aria-hidden />
            {busy === "refresh" ? t("detail.refreshing") : t("detail.refresh")}
          </Button>
          <Button
            variant="outline"
            onClick={() => void loadHealth()}
            disabled={busy !== null || checking}
          >
            <Activity data-icon="inline-start" aria-hidden />
            {t("detail.check")}
          </Button>
          <Button variant="outline" onClick={runSync} disabled={busy !== null}>
            <RefreshCw data-icon="inline-start" aria-hidden />
            {busy === "sync" ? t("detail.syncing") : t("detail.sync")}
          </Button>
          <Button onClick={runRepair} disabled={busy !== null}>
            <Wrench data-icon="inline-start" aria-hidden />
            {busy === "repair" ? t("detail.repairing") : t("detail.repair")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DetailRow({
  label,
  value,
  breakAll = false,
}: {
  label: string;
  value: string | null | undefined;
  breakAll?: boolean;
}) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={breakAll ? "break-all" : "break-words"}>
        {value && value !== "" ? value : "—"}
      </dd>
    </div>
  );
}
