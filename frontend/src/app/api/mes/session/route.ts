/**
 * Same-origin session endpoint.
 *
 * The browser never sees the backend session token: this handler stores it in
 * an httpOnly, sameSite=lax cookie and returns only the `viewer.user` shape the
 * UI needs. `POST` signs in (password, TOTP completion, or passkey — selected
 * by the body's `action`), `GET` restores the session and reports which
 * sign-in methods this deployment offers, `DELETE` signs out.
 */

import { cookies } from "next/headers";
import {
  callBackendGraphQL,
  MES_AUTH_METHODS_QUERY,
  MES_COMPLETE_TOTP_MUTATION,
  MES_LOGIN_MUTATION,
  MES_LOGOUT_MUTATION,
  MES_PASSKEY_AUTH_OPTIONS_MUTATION,
  MES_SERVER_VIEWER_QUERY,
  MES_SESSION_COOKIE,
  MES_VERIFY_PASSKEY_AUTH_MUTATION,
  type MesAuthMethodsResult,
  type MesCompleteTotpResult,
  type MesLoginPayload,
  type MesLoginResult,
  type MesPasskeyAuthOptionsResult,
  type MesVerifyPasskeyResult,
  type MesViewerQueryResult,
} from "@/lib/mes/server";

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function errorResponse(
  code: string,
  message: string,
  status: number,
): Response {
  return json({ error: { code, message } }, status);
}

/** Map a GraphQL error code onto the HTTP status the client expects. */
function statusForErrorCode(code: string | null): number {
  switch (code) {
    case "UNAUTHENTICATED":
      return 401;
    case "FORBIDDEN":
      return 403;
    case "VALIDATION_FAILED":
      return 400;
    default:
      return 500;
  }
}

async function readSessionToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(MES_SESSION_COOKIE)?.value ?? null;
}

/** JSON bodies beyond this are refused before parsing (2026-12 audit N27). */
const MAX_BODY_BYTES = 16 * 1024;

interface AuthMethods {
  ssoEnabled: boolean;
  ssoProviderName: string | null;
}

const AUTH_METHODS_DISABLED: AuthMethods = {
  ssoEnabled: false,
  ssoProviderName: null,
};

async function loadAuthMethods(): Promise<AuthMethods> {
  const result = await callBackendGraphQL<MesAuthMethodsResult>({
    query: MES_AUTH_METHODS_QUERY,
    operationName: "AuthMethods",
  });
  if (!result.ok || !result.data?.authMethods) return AUTH_METHODS_DISABLED;
  return {
    ssoEnabled: result.data.authMethods.ssoEnabled === true,
    ssoProviderName: result.data.authMethods.ssoProviderName ?? null,
  };
}

/**
 * Turn a backend login-shaped payload into the browser response: sets the
 * session cookie on a full session, or passes the second-factor challenge
 * through (still no token) when one is owed.
 */
async function finishLogin(payload: MesLoginPayload | null): Promise<Response> {
  if (!payload) {
    return errorResponse("UNAUTHENTICATED", "Invalid credentials.", 401);
  }
  if (payload.twoFactorRequired) {
    return json({
      viewer: null,
      twoFactorRequired: true,
      challengeToken: payload.challengeToken ?? null,
    });
  }
  if (!payload.session || !payload.viewer) {
    return errorResponse("UNAUTHENTICATED", "Invalid credentials.", 401);
  }
  const store = await cookies();
  store.set(MES_SESSION_COOKIE, payload.session.token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    expires: new Date(payload.session.expiresAt),
  });
  return json({
    viewer: {
      ...payload.viewer.user,
      permissionCodes: payload.viewer.permissionCodes ?? [],
    },
  });
}

function backendError(
  result: { errorCode: string | null; errorMessage: string | null },
  fallbackMessage: string,
): Response {
  const code = result.errorCode ?? "INTERNAL";
  return errorResponse(
    code,
    result.errorMessage ?? fallbackMessage,
    statusForErrorCode(code),
  );
}

type SessionPayload = {
  action?: unknown;
  identifier?: unknown;
  password?: unknown;
  challengeToken?: unknown;
  code?: unknown;
  challengeId?: unknown;
  response?: unknown;
};

export async function POST(request: Request): Promise<Response> {
  const declaredLength = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return errorResponse(
      "VALIDATION_FAILED",
      "Request body is too large.",
      413,
    );
  }

  let payload: SessionPayload;
  try {
    payload = (await request.json()) as SessionPayload;
  } catch {
    return errorResponse(
      "VALIDATION_FAILED",
      "A JSON body is required.",
      400,
    );
  }

  const action = typeof payload.action === "string" ? payload.action : "";

  // --- Passkey: fetch fresh authentication options (public) ---------------
  if (action === "passkey-options") {
    const result = await callBackendGraphQL<MesPasskeyAuthOptionsResult>({
      query: MES_PASSKEY_AUTH_OPTIONS_MUTATION,
      operationName: "PasskeyAuthenticationOptions",
    });
    if (!result.ok || !result.data?.passkeyAuthenticationOptions) {
      return backendError(result, "Passkey sign-in is unavailable.");
    }
    return json({ passkeyOptions: result.data.passkeyAuthenticationOptions });
  }

  // --- Passkey: verify the assertion and set the cookie -------------------
  if (action === "passkey-verify") {
    const challengeId =
      typeof payload.challengeId === "string" ? payload.challengeId : "";
    const response =
      typeof payload.response === "string" ? payload.response : "";
    if (challengeId === "" || response === "") {
      return errorResponse(
        "VALIDATION_FAILED",
        "A passkey response is required.",
        400,
      );
    }
    const result = await callBackendGraphQL<MesVerifyPasskeyResult>({
      query: MES_VERIFY_PASSKEY_AUTH_MUTATION,
      variables: { input: { challengeId, response } },
      operationName: "VerifyPasskeyAuthentication",
    });
    if (!result.ok || !result.data?.verifyPasskeyAuthentication) {
      return backendError(result, "Passkey sign-in failed.");
    }
    return finishLogin(result.data.verifyPasskeyAuthentication);
  }

  // --- TOTP: complete a password challenge with a code --------------------
  if (action === "totp") {
    const challengeToken =
      typeof payload.challengeToken === "string" ? payload.challengeToken : "";
    const code = typeof payload.code === "string" ? payload.code.trim() : "";
    if (challengeToken === "" || code === "") {
      return errorResponse(
        "VALIDATION_FAILED",
        "A code is required.",
        400,
      );
    }
    const result = await callBackendGraphQL<MesCompleteTotpResult>({
      query: MES_COMPLETE_TOTP_MUTATION,
      variables: { input: { challengeToken, code } },
      operationName: "CompleteTotpLogin",
    });
    if (!result.ok || !result.data?.completeTotpLogin) {
      return backendError(result, "That code is invalid or has expired.");
    }
    return finishLogin(result.data.completeTotpLogin);
  }

  // --- Password sign-in (may return a TOTP challenge) ---------------------
  const identifier =
    typeof payload.identifier === "string" ? payload.identifier.trim() : "";
  const password = typeof payload.password === "string" ? payload.password : "";
  if (identifier === "" || password === "") {
    return errorResponse(
      "VALIDATION_FAILED",
      "An identifier and password are required.",
      400,
    );
  }

  // An identifier carrying an "@" is an email address; anything else is read
  // as a user code. Neither form is validated here, so a wrong guess fails
  // exactly like a wrong password rather than revealing which accounts exist.
  const identifyingField = identifier.includes("@")
    ? ({ email: identifier } as const)
    : ({ userCode: identifier } as const);

  const result = await callBackendGraphQL<MesLoginResult>({
    query: MES_LOGIN_MUTATION,
    variables: { input: { ...identifyingField, password } },
    operationName: "Login",
  });

  if (!result.ok || !result.data?.login) {
    const code = result.errorCode ?? "INTERNAL";
    const message =
      result.errorMessage ??
      (code === "UNAUTHENTICATED" ? "Invalid credentials." : "Sign-in failed.");
    return errorResponse(code, message, statusForErrorCode(code));
  }

  return finishLogin(result.data.login);
}

export async function GET(): Promise<Response> {
  const authMethods = await loadAuthMethods();
  const token = await readSessionToken();
  if (!token) return json({ viewer: null, authMethods });

  const result = await callBackendGraphQL<MesViewerQueryResult>({
    query: MES_SERVER_VIEWER_QUERY,
    operationName: "Viewer",
    token,
  });

  // A stale or expired token is cleared so the browser stops sending it.
  if (!result.ok && result.errorCode === "UNAUTHENTICATED") {
    const store = await cookies();
    store.delete(MES_SESSION_COOKIE);
    return json({ viewer: null, authMethods });
  }

  const viewer = result.data?.viewer;
  return json({
    viewer: viewer
      ? { ...viewer.user, permissionCodes: viewer.permissionCodes ?? [] }
      : null,
    authMethods,
  });
}

export async function DELETE(): Promise<Response> {
  const token = await readSessionToken();
  if (token) {
    await callBackendGraphQL({
      query: MES_LOGOUT_MUTATION,
      operationName: "Logout",
      token,
    });
  }

  const store = await cookies();
  store.delete(MES_SESSION_COOKIE);
  return json({ viewer: null });
}
