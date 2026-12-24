/** An error whose message was written for the user. Anything else stays in the server log. */
export class UserError extends Error {}

export const publicMessage = (e: unknown, fallback = "Something went wrong. Please try again.") =>
  e instanceof UserError ? e.message : fallback;
