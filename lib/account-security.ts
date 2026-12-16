export interface AccountSecurityFields {
  emailVerified: boolean;
  requires2FASetup: boolean;
  twoFactorEnabled: boolean;
  twoFactorExempt: boolean;
}

/** True if the user has to set up 2FA before using the app. AuthLayout sends them to do it. */
export function mustSetUp2FA(user: Omit<AccountSecurityFields, "emailVerified">): boolean {
  return user.requires2FASetup && !user.twoFactorEnabled && !user.twoFactorExempt;
}

/**
 * Throws unless the user has verified their email and set up 2FA if they have to. API routes must
 * check this themselves: the screens that ask for both can be skipped by calling the API directly.
 * (Entering a 2FA code at sign-in is enforced by better-auth, which gives no session without it.)
 */
export function assertAccountSecured(user: AccountSecurityFields): void {
  if (!user.emailVerified) throw new Error("EMAIL_NOT_VERIFIED");
  if (mustSetUp2FA(user)) throw new Error("TWO_FACTOR_SETUP_REQUIRED");
}
