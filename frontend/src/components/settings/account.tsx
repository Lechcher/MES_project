"use client";

import { useTranslations } from "next-intl";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { InlineAlert } from "@/components/shared/query-states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useErrorText } from "@/lib/mes/i18n/error-text";
import {
  CHANGE_PASSWORD,
  DELETE_PASSKEY,
  DISABLE_TOTP,
  MIN_PASSWORD_LENGTH,
  MY_PASSKEYS,
  MY_SSO_IDENTITIES,
  PASSKEY_REGISTRATION_OPTIONS,
  REQUEST_EMAIL_CHANGE,
  SETUP_TOTP,
  UNLINK_SSO_IDENTITY,
  UPDATE_PASSKEY,
  VERIFY_PASSKEY_REGISTRATION,
  VERIFY_TOTP_SETUP,
  passwordPolicyError,
} from "@/lib/mes/queries/auth";
import {
  type MesViewer,
  useMesSession,
  useMutation,
  useQuery,
  useViewer,
} from "@/lib/mes/session";

interface PasswordDraft {
  currentPassword: string;
  newPassword: string;
}

interface EmailDraft {
  currentPassword: string;
  newEmail: string;
}

const EMPTY_PASSWORD_DRAFT: PasswordDraft = {
  currentPassword: "",
  newPassword: "",
};

const EMPTY_EMAIL_DRAFT: EmailDraft = {
  currentPassword: "",
  newEmail: "",
};

/** Why the password form cannot submit yet, or `null` when it can. */
export function passwordSubmitBlock(
  draft: PasswordDraft,
): "empty" | "policy" | null {
  if (draft.currentPassword === "" || draft.newPassword === "") return "empty";
  if (passwordPolicyError(draft.newPassword) !== null) return "policy";
  return null;
}

/** Why TOTP verification cannot submit yet, or `null` when it can. */
export function totpVerifyBlock(code: string): "empty" | null {
  return code.trim() === "" ? "empty" : null;
}

/**
 * Render an authenticator-setup `otpauth://` URI as a QR PNG data URL.
 *
 * Generated entirely client-side from the URI the server already returned
 * for this pending enrollment — the QR encodes the same secret shown for
 * manual entry, so authenticator apps (Google Authenticator, Ente Auth, …)
 * can import it by scanning. Exported for unit testing.
 */
export async function totpQrDataUrl(otpauthUri: string): Promise<string> {
  return QRCode.toDataURL(otpauthUri, {
    width: 240,
    margin: 2,
    errorCorrectionLevel: "M",
  });
}

/** Why passkey registration cannot start yet, or `null` when it can. */
export function passkeyRegisterBlock(
  supported: boolean,
): "unsupported" | null {
  return supported ? null : "unsupported";
}

interface PasskeyInfo {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  deviceType: string | null;
  backedUp: boolean;
  transports: string[];
}

interface SsoIdentityInfo {
  id: string;
  issuer: string;
  email: string;
  createdAt: string;
  lastLoginAt: string | null;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    new Date(value),
  );
}

/** Why the email form cannot submit yet, or `null` when it can. */
export function emailSubmitBlock(
  draft: EmailDraft,
  currentEmail: string,
): "empty" | "same" | null {
  const newEmail = draft.newEmail.trim().toLowerCase();
  if (draft.currentPassword === "" || newEmail === "") return "empty";
  if (newEmail === currentEmail.trim().toLowerCase()) return "same";
  return null;
}

/**
 * Account — a signed-in user's own credentials.
 *
 * Two self-service forms against the contract's auth operations: changing the
 * password (the server keeps this session and revokes the others) and starting
 * an email change (a verification link is mailed before the address moves).
 * Both fields are masked and nothing is written to browser storage.
 */
export function AccountPanel() {
  const t = useTranslations("settings.account");
  const tErrors = useTranslations("errors");
  const errorText = useErrorText();
  const viewer = useViewer();

  const changePassword = useMutation<unknown>(CHANGE_PASSWORD);
  const requestEmailChange = useMutation<unknown>(REQUEST_EMAIL_CHANGE);

  const [passwordDraft, setPasswordDraft] =
    useState<PasswordDraft>(EMPTY_PASSWORD_DRAFT);
  const [emailDraft, setEmailDraft] = useState<EmailDraft>(EMPTY_EMAIL_DRAFT);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    tone: "error" | "success";
    message: string;
  } | null>(null);
  const [emailFeedback, setEmailFeedback] = useState<{
    tone: "error" | "success";
    message: string;
  } | null>(null);

  const passwordBlock = passwordSubmitBlock(passwordDraft);
  const emailBlock = viewer
    ? emailSubmitBlock(emailDraft, viewer.email)
    : "empty";

  const submitPassword = async () => {
    if (passwordBlock !== null) return;
    setPasswordFeedback(null);
    try {
      await changePassword.run({ input: passwordDraft });
      setPasswordDraft(EMPTY_PASSWORD_DRAFT);
      setPasswordFeedback({ tone: "success", message: t("passwordChanged") });
    } catch (cause) {
      setPasswordFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  const submitEmail = async () => {
    if (emailBlock !== null) return;
    const newEmail = emailDraft.newEmail.trim().toLowerCase();
    setEmailFeedback(null);
    try {
      await requestEmailChange.run({
        input: {
          currentPassword: emailDraft.currentPassword,
          newEmail,
        },
      });
      setEmailDraft(EMPTY_EMAIL_DRAFT);
      setEmailFeedback({
        tone: "success",
        message: t("emailVerificationSent", { email: newEmail }),
      });
    } catch (cause) {
      setEmailFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  return (
    <div className="flex max-w-2xl flex-col gap-10">
      <div>
        <h2 className="text-sm font-semibold">{t("title")}</h2>
        <p className="text-xs text-muted-foreground">{t("description")}</p>
      </div>

      {viewer ? (
        <section className="flex flex-col gap-4">
          <div>
            <h3 className="text-sm font-medium">{t("passwordTitle")}</h3>
            <p className="text-xs text-muted-foreground">
              {t("passwordDescription")}
            </p>
          </div>

          {passwordFeedback ? (
            <InlineAlert tone={passwordFeedback.tone}>
              {passwordFeedback.message}
            </InlineAlert>
          ) : null}

          <div className="grid gap-3">
            <div className="grid gap-1">
              <Label htmlFor="account-current-password">
                {t("passwordCurrent")}
              </Label>
              <Input
                id="account-current-password"
                type="password"
                autoComplete="current-password"
                value={passwordDraft.currentPassword}
                onChange={(event) =>
                  setPasswordDraft((current) => ({
                    ...current,
                    currentPassword: event.target.value,
                  }))
                }
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="account-new-password">{t("passwordNew")}</Label>
              <Input
                id="account-new-password"
                type="password"
                autoComplete="new-password"
                value={passwordDraft.newPassword}
                onChange={(event) =>
                  setPasswordDraft((current) => ({
                    ...current,
                    newPassword: event.target.value,
                  }))
                }
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {tErrors("passwordPolicy", { count: MIN_PASSWORD_LENGTH })}
            </p>
          </div>

          <div>
            <Button
              onClick={submitPassword}
              disabled={changePassword.loading || passwordBlock !== null}
            >
              {changePassword.loading ? t("passwordSaving") : t("passwordSave")}
            </Button>
          </div>
        </section>
      ) : null}

      <section className="flex flex-col gap-4">
        <div>
          <h3 className="text-sm font-medium">{t("emailTitle")}</h3>
          <p className="text-xs text-muted-foreground">
            {t("emailDescription")}
          </p>
        </div>

        {viewer ? (
          <p className="text-xs text-muted-foreground">
            {t("emailCurrent", { email: viewer.email })}
          </p>
        ) : null}

        {emailFeedback ? (
          <InlineAlert tone={emailFeedback.tone}>
            {emailFeedback.message}
          </InlineAlert>
        ) : null}

        <div className="grid gap-3">
          <div className="grid gap-1">
            <Label htmlFor="account-email-current-password">
              {t("emailCurrentPassword")}
            </Label>
            <Input
              id="account-email-current-password"
              type="password"
              autoComplete="current-password"
              value={emailDraft.currentPassword}
              onChange={(event) =>
                setEmailDraft((current) => ({
                  ...current,
                  currentPassword: event.target.value,
                }))
              }
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="account-new-email">{t("emailNew")}</Label>
            <Input
              id="account-new-email"
              type="email"
              autoComplete="email"
              value={emailDraft.newEmail}
              onChange={(event) =>
                setEmailDraft((current) => ({
                  ...current,
                  newEmail: event.target.value,
                }))
              }
            />
          </div>
        </div>

        <div>
          <Button
            onClick={submitEmail}
            disabled={requestEmailChange.loading || emailBlock !== null}
          >
            {requestEmailChange.loading ? t("emailSaving") : t("emailSave")}
          </Button>
        </div>
      </section>

      {viewer ? <TotpSection viewer={viewer} /> : null}
      {viewer ? <PasskeySection /> : null}
      {viewer ? <SsoSection /> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Two-factor authentication (TOTP)                                    */
/* ------------------------------------------------------------------ */

interface TotpSetupData {
  setupTotp: { secretBase32: string; otpauthUri: string; expiresAt: string };
}

function TotpSection({ viewer }: { viewer: MesViewer }) {
  const t = useTranslations("settings.account");
  const errorText = useErrorText();
  const { refresh } = useMesSession();

  const setup = useMutation<TotpSetupData>(SETUP_TOTP);
  const verify = useMutation<{ verifyTotpSetup: { backupCodes: string[] } }>(
    VERIFY_TOTP_SETUP,
  );
  const disable = useMutation<{ disableTotp: boolean }>(DISABLE_TOTP);

  const [enabled, setEnabled] = useState(viewer.twoFactorEnabled === true);
  const [pendingSecret, setPendingSecret] = useState<{
    secretBase32: string;
    otpauthUri: string;
  } | null>(null);
  const [code, setCode] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [disablePassword, setDisablePassword] = useState("");
  const [feedback, setFeedback] = useState<{
    tone: "error" | "success";
    message: string;
  } | null>(null);

  // QR for the pending enrollment, generated from its otpauth URI. A
  // generation failure only hides the QR — manual secret entry still works.
  const pendingUri = pendingSecret?.otpauthUri ?? "";
  useEffect(() => {
    if (pendingUri === "") {
      setQrDataUrl("");
      return;
    }
    let cancelled = false;
    totpQrDataUrl(pendingUri)
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl("");
      });
    return () => {
      cancelled = true;
    };
  }, [pendingUri]);

  const startSetup = async () => {
    setFeedback(null);
    setBackupCodes(null);
    try {
      const result = await setup.run({});
      setPendingSecret(result.setupTotp);
      setCode("");
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  const submitVerify = async () => {
    if (totpVerifyBlock(code) !== null) return;
    setFeedback(null);
    try {
      const result = await verify.run({ input: { code: code.trim() } });
      setBackupCodes(result.verifyTotpSetup.backupCodes);
      setPendingSecret(null);
      setCode("");
      setEnabled(true);
      setFeedback({ tone: "success", message: t("totpEnabledSuccess") });
      void refresh();
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  const submitDisable = async () => {
    if (disablePassword === "") return;
    setFeedback(null);
    try {
      await disable.run({ input: { currentPassword: disablePassword } });
      setDisablePassword("");
      setEnabled(false);
      setBackupCodes(null);
      setFeedback({ tone: "success", message: t("totpDisabled") });
      void refresh();
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h3 className="text-sm font-medium">{t("totpTitle")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("totpDescription")}
        </p>
      </div>

      {feedback ? (
        <InlineAlert tone={feedback.tone}>{feedback.message}</InlineAlert>
      ) : null}

      {enabled ? (
        <>
          <p className="text-xs text-muted-foreground">
            {t("totpEnabledNote")}
          </p>
          <div className="grid gap-1">
            <Label htmlFor="account-totp-disable-password">
              {t("totpDisablePasswordLabel")}
            </Label>
            <Input
              id="account-totp-disable-password"
              type="password"
              autoComplete="current-password"
              value={disablePassword}
              onChange={(event) => setDisablePassword(event.target.value)}
            />
          </div>
          <div>
            <Button
              variant="outline"
              onClick={submitDisable}
              disabled={disable.loading || disablePassword === ""}
            >
              {disable.loading ? t("totpDisabling") : t("totpDisable")}
            </Button>
          </div>
        </>
      ) : pendingSecret ? (
        <>
          {qrDataUrl ? (
            <div className="grid gap-2">
              <p className="text-xs text-muted-foreground">
                {t("totpQrHint")}
              </p>
              <img
                src={qrDataUrl}
                alt={t("totpQrAlt")}
                width={200}
                height={200}
                className="border border-border bg-white p-2"
              />
            </div>
          ) : null}
          <div className="grid gap-1">
            <Label htmlFor="account-totp-secret">{t("totpSecretLabel")}</Label>
            <Input
              id="account-totp-secret"
              readOnly
              value={pendingSecret.secretBase32}
              onFocus={(event) => event.currentTarget.select()}
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="account-totp-uri">{t("totpUriLabel")}</Label>
            <Input
              id="account-totp-uri"
              readOnly
              value={pendingSecret.otpauthUri}
              onFocus={(event) => event.currentTarget.select()}
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="account-totp-code">{t("totpCodeLabel")}</Label>
            <Input
              id="account-totp-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>
          <div>
            <Button
              onClick={submitVerify}
              disabled={verify.loading || totpVerifyBlock(code) !== null}
            >
              {verify.loading ? t("totpVerifying") : t("totpVerify")}
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button onClick={startSetup} disabled={setup.loading}>
            {t("totpEnable")}
          </Button>
        </div>
      )}

      {backupCodes ? (
        <div className="grid gap-2">
          <h4 className="text-sm font-medium">{t("totpBackupTitle")}</h4>
          <p className="text-xs text-muted-foreground">
            {t("totpBackupWarning")}
          </p>
          <ul className="grid grid-cols-2 gap-1 font-mono text-sm">
            {backupCodes.map((codeValue) => (
              <li key={codeValue}>{codeValue}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Passkeys                                                            */
/* ------------------------------------------------------------------ */

function PasskeySection() {
  const t = useTranslations("settings.account");
  const errorText = useErrorText();
  const viewer = useViewer();

  const passkeys = useQuery<{ myPasskeys: PasskeyInfo[] }>(
    viewer ? MY_PASSKEYS : null,
    {},
  );
  const optionsMutation =
    useMutation<{ passkeyRegistrationOptions: { options: string } }>(
      PASSKEY_REGISTRATION_OPTIONS,
    );
  const verifyMutation = useMutation<{ verifyPasskeyRegistration: PasskeyInfo }>(
    VERIFY_PASSKEY_REGISTRATION,
  );
  const updateMutation = useMutation<{ updatePasskey: PasskeyInfo }>(
    UPDATE_PASSKEY,
  );
  const deleteMutation = useMutation<{ deletePasskey: boolean }>(
    DELETE_PASSKEY,
  );

  const [supported, setSupported] = useState(false);
  const [name, setName] = useState("");
  const [registering, setRegistering] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(
    null,
  );
  const [feedback, setFeedback] = useState<{
    tone: "error" | "success";
    message: string;
  } | null>(null);

  useEffect(() => {
    setSupported(
      typeof window !== "undefined" && "PublicKeyCredential" in window,
    );
  }, []);

  const list = passkeys.data?.myPasskeys ?? [];

  const register = async () => {
    if (passkeyRegisterBlock(supported) !== null || registering) return;
    setFeedback(null);
    setRegistering(true);
    try {
      const { startRegistration } = await import("@simplewebauthn/browser");
      const started = await optionsMutation.run({});
      const credential = await startRegistration({
        optionsJSON: JSON.parse(
          started.passkeyRegistrationOptions.options,
        ) as never,
      });
      await verifyMutation.run({
        input: {
          response: JSON.stringify(credential),
          name: name.trim() || null,
        },
      });
      setName("");
      setFeedback({ tone: "success", message: t("passkeyCreated") });
      passkeys.refetch();
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    } finally {
      setRegistering(false);
    }
  };

  const saveRename = async (id: string) => {
    setFeedback(null);
    try {
      await updateMutation.run({ input: { id, name: editName.trim() } });
      setEditingId(null);
      passkeys.refetch();
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  const confirmDelete = async (id: string) => {
    setFeedback(null);
    try {
      await deleteMutation.run({ input: { id } });
      setConfirmingDeleteId(null);
      passkeys.refetch();
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h3 className="text-sm font-medium">{t("passkeyTitle")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("passkeyDescription")}
        </p>
      </div>

      {feedback ? (
        <InlineAlert tone={feedback.tone}>{feedback.message}</InlineAlert>
      ) : null}

      {!supported ? (
        <p className="text-xs text-muted-foreground">
          {t("passkeyUnsupported")}
        </p>
      ) : (
        <div className="grid gap-3">
          <div className="grid gap-1">
            <Label htmlFor="account-passkey-name">
              {t("passkeyNameLabel")}
            </Label>
            <Input
              id="account-passkey-name"
              value={name}
              placeholder={t("passkeyNamePlaceholder")}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div>
            <Button onClick={register} disabled={registering}>
              {registering ? t("passkeyRegistering") : t("passkeyRegister")}
            </Button>
          </div>
        </div>
      )}

      {passkeys.loading ? null : list.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("passkeyEmpty")}</p>
      ) : (
        <ul className="grid gap-3">
          {list.map((passkey) => (
            <li
              key={passkey.id}
              className="flex flex-wrap items-center gap-2 border border-border px-3 py-2"
            >
              {editingId === passkey.id ? (
                <>
                  <Input
                    aria-label={t("passkeyNameLabel")}
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    className="w-48"
                  />
                  <Button
                    size="sm"
                    onClick={() => saveRename(passkey.id)}
                    disabled={updateMutation.loading || editName.trim() === ""}
                  >
                    {t("passkeySave")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setEditingId(null)}
                  >
                    {t("passkeyCancel")}
                  </Button>
                </>
              ) : (
                <>
                  <span className="text-sm font-medium">{passkey.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {passkey.lastUsedAt
                      ? t("passkeyLastUsed", {
                          date: formatDate(passkey.lastUsedAt),
                        })
                      : t("passkeyNeverUsed")}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEditingId(passkey.id);
                      setEditName(passkey.name);
                      setConfirmingDeleteId(null);
                    }}
                  >
                    {t("passkeyRename")}
                  </Button>
                  {confirmingDeleteId === passkey.id ? (
                    <>
                      <span className="text-xs text-destructive">
                        {t("passkeyDeleteConfirm")}
                      </span>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => confirmDelete(passkey.id)}
                        disabled={deleteMutation.loading}
                      >
                        {t("passkeyDelete")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfirmingDeleteId(null)}
                      >
                        {t("passkeyCancel")}
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setConfirmingDeleteId(passkey.id)}
                    >
                      {t("passkeyDelete")}
                    </Button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Single sign-on                                                      */
/* ------------------------------------------------------------------ */

function SsoSection() {
  const t = useTranslations("settings.account");
  const errorText = useErrorText();
  const viewer = useViewer();
  const { authMethods } = useMesSession();

  const identities = useQuery<{ mySsoIdentities: SsoIdentityInfo[] }>(
    viewer ? MY_SSO_IDENTITIES : null,
    {},
  );
  const unlink = useMutation<{ unlinkSsoIdentity: boolean }>(
    UNLINK_SSO_IDENTITY,
  );

  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: "error" | "success";
    message: string;
  } | null>(null);

  const list = identities.data?.mySsoIdentities ?? [];

  // No provider configured and nothing linked: render nothing at all.
  if (!authMethods.ssoEnabled && list.length === 0) return null;

  const confirmUnlink = async (id: string) => {
    setFeedback(null);
    try {
      await unlink.run({ input: { id } });
      setConfirmingId(null);
      setFeedback({ tone: "success", message: t("ssoUnlinked") });
      identities.refetch();
    } catch (cause) {
      setFeedback({ tone: "error", message: errorText(cause) });
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h3 className="text-sm font-medium">{t("ssoTitle")}</h3>
        <p className="text-xs text-muted-foreground">{t("ssoDescription")}</p>
      </div>

      {feedback ? (
        <InlineAlert tone={feedback.tone}>{feedback.message}</InlineAlert>
      ) : null}

      {list.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("ssoEmpty")}</p>
      ) : (
        <ul className="grid gap-3">
          {list.map((identity) => (
            <li
              key={identity.id}
              className="flex flex-wrap items-center gap-2 border border-border px-3 py-2"
            >
              <span className="text-sm font-medium">{identity.email}</span>
              <span className="text-xs text-muted-foreground">
                {t("ssoLinkedOn", { date: formatDate(identity.createdAt) })}
                {identity.lastLoginAt
                  ? ` · ${t("ssoLastLogin", {
                      date: formatDate(identity.lastLoginAt),
                    })}`
                  : ""}
              </span>
              {confirmingId === identity.id ? (
                <>
                  <span className="text-xs text-destructive">
                    {t("ssoUnlinkConfirm")}
                  </span>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => confirmUnlink(identity.id)}
                    disabled={unlink.loading}
                  >
                    {t("ssoUnlink")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirmingId(null)}
                  >
                    {t("passkeyCancel")}
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmingId(identity.id)}
                >
                  {t("ssoUnlink")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {authMethods.ssoEnabled ? (
        <div>
          <Button
            variant="outline"
            onClick={() => {
              window.location.href = "/api/mes/sso/login?link=1";
            }}
          >
            {t("ssoLink")}
            {authMethods.ssoProviderName
              ? ` (${authMethods.ssoProviderName})`
              : ""}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
