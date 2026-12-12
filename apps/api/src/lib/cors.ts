const DEV_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"];

// Comma-separated list in CORS_ORIGINS, e.g. "https://tradekaro.app,https://www.tradekaro.app".
// Without it, only the local Next.js dev server is allowed.
export function allowedOrigins(): string[] {
  const configured = (process.env.CORS_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);
  if (configured.length > 0) return configured;
  if (process.env.NODE_ENV === "production") {
    console.warn("[cors] CORS_ORIGINS is not set; browsers will be blocked from calling the API");
    return [];
  }
  return DEV_ORIGINS;
}
