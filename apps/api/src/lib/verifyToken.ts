import { createClient } from "@supabase/supabase-js";

const authClient = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export interface VerifiedUser {
  userId: string;
  isGuest: boolean;
}

// Returns the verified user, or null if the token is invalid.
// Throws if Supabase Auth cannot be reached, so callers can answer 5xx, not 401.
export async function verifyToken(token: string): Promise<VerifiedUser | null> {
  const { data, error } = await authClient.auth.getUser(token);
  if (error) {
    // 4xx from Supabase means the token itself is bad; anything else is an outage.
    if (typeof error.status === "number" && error.status >= 400 && error.status < 500) return null;
    throw error;
  }
  if (!data.user) return null;
  return { userId: data.user.id, isGuest: data.user.is_anonymous ?? false };
}
