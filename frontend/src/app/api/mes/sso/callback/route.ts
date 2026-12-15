/**
 * SSO callback (add-account-2fa-passkey-sso).
 *
 * The provider redirects here with `code` + `state`; this handler forwards
 * them to the backend, which exchanges the code, validates the ID token
 * (JWKS, issuer, audience, nonce, verified email), resolves/links the
 * account, and returns the session to *this server handler only* — the
 * token is set as the httpOnly `mes_session` cookie and never reaches
 * browser JavaScript. Success lands on `/` (or the Account tab after a
 * link round trip); every failure lands on `/signin?error=sso`.
 */

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  callBackendGraphQL,
  MES_COMPLETE_SSO_MUTATION,
  MES_SESSION_COOKIE,
  type MesCompleteSsoResult,
} from "@/lib/mes/server";
import { SSO_LINK_COOKIE } from "../login/route";

export async function GET(request: Request): Promise<Response> {
  const requestUrl = new URL(request.url);
  const origin = requestUrl.origin;
  const failed = NextResponse.redirect(`${origin}/signin?error=sso`, 302);

  const code = requestUrl.searchParams.get("code") ?? "";
  const state = requestUrl.searchParams.get("state") ?? "";
  if (code === "" || state === "") return failed;

  const result = await callBackendGraphQL<MesCompleteSsoResult>({
    query: MES_COMPLETE_SSO_MUTATION,
    variables: { input: { code, state } },
    operationName: "CompleteSsoLogin",
  });
  const payload = result.data?.completeSsoLogin;
  if (!result.ok || !payload?.session) return failed;

  const store = await cookies();
  const linked = store.get(SSO_LINK_COOKIE)?.value === "1";
  if (linked) store.delete(SSO_LINK_COOKIE);

  const redirect = NextResponse.redirect(
    `${origin}${linked ? "/settings?tab=account" : "/"}`,
    302,
  );
  redirect.cookies.set(MES_SESSION_COOKIE, payload.session.token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    expires: new Date(payload.session.expiresAt),
  });
  return redirect;
}
