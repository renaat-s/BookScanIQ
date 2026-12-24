import { FunctionsHttpError } from "@supabase/supabase-js";

/** The message our server wrote for the user, or the fallback when there is none. */
export const functionMessage = async (error: unknown, fallback: string): Promise<string> => {
  if (!(error instanceof FunctionsHttpError)) return fallback;
  const body = await error.context.json().catch(() => null);
  return typeof body?.error === "string" ? body.error : fallback;
};
