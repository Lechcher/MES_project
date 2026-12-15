/**
 * Public authentication operations.
 *
 * Both operations are reachable without a session, which is why the reset route
 * can live outside the authenticated app shell. They are declared here rather
 * than beside the authenticated module queries because they share neither scope
 * nor readers.
 */

/**
 * Minimum password length for a self-service reset.
 *
 * Deliberately the same rule the administrative reset enforces in the backend
 * (`setUserPassword`), so a password accepted there is accepted here.
 */
export const MIN_PASSWORD_LENGTH = 8;

/**
 * The policy message for a candidate password, or `null` when it conforms.
 *
 * Kept free of rendering so the rule is testable on its own: the form reports the
 * returned message without issuing a request the server would reject anyway.
 */
export function passwordPolicyError(password: string): string | null {
  return password.length < MIN_PASSWORD_LENGTH
    ? `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`
    : null;
}

/**
 * Whether a failed reset means the link is unusable.
 *
 * An invalid or expired token is reported distinctly so the visitor is offered a
 * new link instead of a generic failure.
 */
export function isInvalidResetToken(
  error: { code?: string; details?: unknown } | null | undefined,
): boolean {
  if (error?.code !== "VALIDATION_FAILED") return false;
  const details = error.details as { reason?: unknown } | undefined;
  return details?.reason === "INVALID_TOKEN";
}

export const REQUEST_PASSWORD_RESET = /* GraphQL */ `
  mutation RequestPasswordReset($email: String!) {
    requestPasswordReset(email: $email)
  }
`;

export const RESET_PASSWORD = /* GraphQL */ `
  mutation ResetPassword($input: ResetPasswordInput!) {
    resetPassword(input: $input)
  }
`;

/**
 * Self-service credential operations (`API_CONTACT_SPECIFICATION.md` §3.3).
 *
 * Both act on the signed-in user's own account: the password change keeps the
 * current session and revokes the others server-side, and the email change
 * mails a verification link before the address moves.
 */
export const CHANGE_PASSWORD = /* GraphQL */ `
  mutation ChangePassword($input: ChangePasswordInput!) {
    changePassword(input: $input)
  }
`;

export const REQUEST_EMAIL_CHANGE = /* GraphQL */ `
  mutation RequestEmailChange($input: RequestEmailChangeInput!) {
    requestEmailChange(input: $input)
  }
`;

export const CONFIRM_EMAIL_CHANGE = /* GraphQL */ `
  mutation ConfirmEmailChange($token: String!) {
    confirmEmailChange(token: $token)
  }
`;

/**
 * Account security factors (add-account-2fa-passkey-sso; §3.3).
 *
 * TOTP enrollment is two steps (setup returns the pending secret, verify
 * with a code enables it and returns one-time backup codes). Passkey
 * ceremonies exchange JSON strings with the WebAuthn browser library.
 * Every operation acts only on the signed-in user's own account.
 */
export const SETUP_TOTP = /* GraphQL */ `
  mutation SetupTotp {
    setupTotp {
      secretBase32
      otpauthUri
      expiresAt
    }
  }
`;

export const VERIFY_TOTP_SETUP = /* GraphQL */ `
  mutation VerifyTotpSetup($input: VerifyTotpSetupInput!) {
    verifyTotpSetup(input: $input) {
      backupCodes
    }
  }
`;

export const DISABLE_TOTP = /* GraphQL */ `
  mutation DisableTotp($input: DisableTotpInput!) {
    disableTotp(input: $input)
  }
`;

export const MY_PASSKEYS = /* GraphQL */ `
  query MyPasskeys {
    myPasskeys {
      id
      name
      createdAt
      lastUsedAt
      deviceType
      backedUp
      transports
    }
  }
`;

export const PASSKEY_REGISTRATION_OPTIONS = /* GraphQL */ `
  mutation PasskeyRegistrationOptions {
    passkeyRegistrationOptions {
      options
    }
  }
`;

export const VERIFY_PASSKEY_REGISTRATION = /* GraphQL */ `
  mutation VerifyPasskeyRegistration($input: VerifyPasskeyRegistrationInput!) {
    verifyPasskeyRegistration(input: $input) {
      id
      name
      createdAt
      lastUsedAt
      deviceType
      backedUp
      transports
    }
  }
`;

export const UPDATE_PASSKEY = /* GraphQL */ `
  mutation UpdatePasskey($input: UpdatePasskeyInput!) {
    updatePasskey(input: $input) {
      id
      name
      createdAt
      lastUsedAt
      deviceType
      backedUp
      transports
    }
  }
`;

export const DELETE_PASSKEY = /* GraphQL */ `
  mutation DeletePasskey($input: DeletePasskeyInput!) {
    deletePasskey(input: $input)
  }
`;

export const MY_SSO_IDENTITIES = /* GraphQL */ `
  query MySsoIdentities {
    mySsoIdentities {
      id
      issuer
      email
      createdAt
      lastLoginAt
    }
  }
`;

export const UNLINK_SSO_IDENTITY = /* GraphQL */ `
  mutation UnlinkSsoIdentity($input: UnlinkSsoIdentityInput!) {
    unlinkSsoIdentity(input: $input)
  }
`;
