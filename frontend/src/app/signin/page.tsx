"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";
import { RequestResetForm } from "@/components/auth/request-reset-form";
import { LanguageSwitcher } from "@/components/shell/language-switcher";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useErrorText } from "@/lib/mes/i18n/error-text";
import { useMesSession } from "@/lib/mes/session";

type Mode = "signin" | "request" | "totp";

export default function SignInPage() {
  const t = useTranslations("auth");
  const { signIn, completeTotpLogin, signInWithPasskey, authMethods } =
    useMesSession();
  const errorText = useErrorText();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [challengeToken, setChallengeToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [mode, setMode] = useState<Mode>("signin");
  const [webAuthnSupported, setWebAuthnSupported] = useState(false);
  const [ssoFailed, setSsoFailed] = useState(false);

  useEffect(() => {
    setWebAuthnSupported(
      typeof window !== "undefined" && "PublicKeyCredential" in window,
    );
    setSsoFailed(
      new URLSearchParams(window.location.search).get("error") === "sso",
    );
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const outcome = await signIn(email, password);
      if (outcome.kind === "totp-required") {
        setChallengeToken(outcome.challengeToken);
        setCode("");
        setMode("totp");
        return;
      }
      router.replace("/");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSubmitting(false);
    }
  };

  const handleTotpSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await completeTotpLogin(challengeToken, code);
      router.replace("/");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasskey = async () => {
    setError(null);
    setPasskeyBusy(true);
    try {
      await signInWithPasskey();
      router.replace("/");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPasskeyBusy(false);
    }
  };

  const backToSignIn = () => {
    setMode("signin");
    setChallengeToken("");
    setCode("");
    setError(null);
    setPassword("");
  };

  const showSsoNotice = ssoFailed && mode === "signin";

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="flex items-start justify-between gap-2">
            <div className="grid gap-1.5">
              <CardTitle>
                {mode === "signin"
                  ? t("signInTitle")
                  : mode === "totp"
                    ? t("totpStepTitle")
                    : t("resetTitle")}
              </CardTitle>
              {mode === "signin" ? (
                <p className="text-sm text-muted-foreground">
                  {t("signInHint")}
                </p>
              ) : mode === "totp" ? (
                <p className="text-sm text-muted-foreground">
                  {t("totpStepHint")}
                </p>
              ) : null}
            </div>
            <LanguageSwitcher id="signin-language" />
          </div>
        </CardHeader>
        <CardContent>
          {mode === "signin" ? (
            <div className="grid gap-4">
              <form className="grid gap-4" onSubmit={handleSubmit} noValidate>
                <div className="grid gap-1.5">
                  <Label htmlFor="email">{t("identifier")}</Label>
                  <Input
                    id="email"
                    name="email"
                    type="text"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder={t("identifierPlaceholder")}
                    aria-invalid={error ? true : undefined}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="password">{t("password")}</Label>
                  <Input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    aria-invalid={error ? true : undefined}
                  />
                </div>
                {showSsoNotice ? (
                  <p role="alert" className="text-sm text-destructive">
                    {t("ssoFailed")}
                  </p>
                ) : null}
                {error ? (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                ) : null}
                <Button type="submit" disabled={submitting}>
                  {submitting ? t("signingIn") : t("signIn")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setMode("request")}
                >
                  {t("forgotPassword")}
                </Button>
              </form>

              {webAuthnSupported || authMethods.ssoEnabled ? (
                <div className="grid gap-3">
                  <p className="text-center text-xs text-muted-foreground">
                    {t("orContinueWith")}
                  </p>
                  {webAuthnSupported ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handlePasskey}
                      disabled={passkeyBusy || submitting}
                    >
                      {passkeyBusy ? t("passkeySigningIn") : t("passkeySignIn")}
                    </Button>
                  ) : null}
                  {authMethods.ssoEnabled ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        window.location.href = "/api/mes/sso/login";
                      }}
                    >
                      {t("ssoContinue", {
                        provider: authMethods.ssoProviderName ?? "SSO",
                      })}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : mode === "totp" ? (
            <form className="grid gap-4" onSubmit={handleTotpSubmit} noValidate>
              <div className="grid gap-1.5">
                <Label htmlFor="totp-code">{t("totpCode")}</Label>
                <Input
                  id="totp-code"
                  name="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder={t("totpCodePlaceholder")}
                  aria-invalid={error ? true : undefined}
                />
              </div>
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
              <Button type="submit" disabled={submitting || code.trim() === ""}>
                {submitting ? t("totpVerifying") : t("totpContinue")}
              </Button>
              <Button type="button" variant="ghost" onClick={backToSignIn}>
                {t("totpBack")}
              </Button>
            </form>
          ) : (
            <RequestResetForm onCancel={() => setMode("signin")} />
          )}
        </CardContent>
        <CardFooter className="justify-center text-center text-xs text-muted-foreground">
          {/* Development-only hint. The production UI never offers demo
					    accounts or credentials. */}
          {process.env.NODE_ENV !== "production" ? (
            <span>{t("devFooter")}</span>
          ) : (
            <span>{t("contactAdmin")}</span>
          )}
        </CardFooter>
      </Card>
    </div>
  );
}
