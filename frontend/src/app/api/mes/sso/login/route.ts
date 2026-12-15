/**
 * SSO entry point (add-account-2fa-passkey-sso).
 *
 * Asks the backend for the configured OIDC provider's authorization URL
 * (the PKCE/state/nonce transaction is stored server-side by the backend)
 * and redirects the browser to the provider. With `?link=1` — from the
 * Account tab — the transaction is bound to the caller's session so the
 * callback links the identity to their account instead of signing in.
 * The session token itself stays in the httpOnly cookie hop.
 */

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  callBackendGraphQL,
  MES_SESSION_COOKIE,
  MES_SSO_AUTHORIZATION_URL_MUTATION,
  type MesSsoAuthorizationUrlResult,
} from "@/lib/mes/server";

/** Marks a link-mode round trip so the callback lands on the Account tab. */
export const SSO_LINK_COOKIE = "mes_sso_link";

export async function GET(request: Request): Promise<Response> {
  const requestUrl = new URL(request.url);
  const origin = requestUrl.origin;
  const failed = NextResponse.redirect(`${origin}/signin?error=sso`, 302);

  const linkOnly = requestUrl.searchParams.get("link") === "1";
  const store = await cookies();
  const token = store.get(MES_SESSION_COOKIE)?.value ?? null;
  if (linkOnly && !token) return failed;

  const redirectUri = `${origin}/api/mes/sso/callback`;
  const result = await callBackendGraphQL<MesSsoAuthorizationUrlResult>({
    query: MES_SSO_AUTHORIZATION_URL_MUTATION,
    variables: { input: { redirectUri, linkOnly } },
    operationName: "SsoAuthorizationUrl",
    token: token ?? undefined,
  });
  const url = result.data?.ssoAuthorizationUrl.url;
  if (!result.ok || !url) return failed;

  const redirect = NextResponse.redirect(url, 302);
  if (linkOnly) {
    redirect.cookies.set(SSO_LINK_COOKIE, "1", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: process.env.NODE_ENV === "production",
      maxAge: 10 * 60,
    });
  }
  return redirect;
}
