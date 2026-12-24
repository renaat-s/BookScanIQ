const key = (provider: string) => `oauth-state-${provider}`;

/** A one-time code sent to Xero or QuickBooks and checked on the way back, so nobody can link their account to yours. */
export const newOAuthState = (provider: string): string => {
  const state = crypto.randomUUID();
  sessionStorage.setItem(key(provider), state);
  return state;
};

export const isExpectedOAuthState = (provider: string, returned: string | null): boolean => {
  const expected = sessionStorage.getItem(key(provider));
  sessionStorage.removeItem(key(provider));
  return expected !== null && expected === returned;
};
