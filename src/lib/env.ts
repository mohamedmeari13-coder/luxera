import "server-only";
import { z } from "zod";

/*
 * Server settings, read once and checked. A production server refuses to start with a missing or
 * malformed value instead of failing on the first customer's order. Secrets never reach the browser:
 * this module is server-only, and nothing here is prefixed NEXT_PUBLIC_.
 *
 * Provider keys (payments, shipping, email, WhatsApp, SMS) are added by their phases, always as a
 * TEST and a LIVE pair, so a test key can never be used in live mode by accident.
 */
const schema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    /** Which deployment this is. Payments may only run live on "production". */
    APP_ENV: z
      .enum(["local", "test", "staging", "production"])
      .default("local"),
    /** Public address of the store, without a trailing slash. Used for canonical links and emails. */
    APP_URL: z
      .url()
      .default("http://localhost:3040")
      .transform((url) => url.replace(/\/+$/, "")),
    /** Postgres address (pooled). Empty on a developer machine: a local database in .data/ is used. */
    DATABASE_URL: z
      .string()
      .optional()
      .transform((v) => (v ? v : undefined)),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    /** "test" uses each provider's sandbox keys; "live" its real keys. Separate keys, never shared. */
    PAYMENTS_MODE: z.enum(["test", "live"]).default("test"),
    /** "test" uses each carrier's sandbox keys; "live" its real keys. Set apart from payments. */
    SHIPPING_MODE: z.enum(["test", "live"]).default("test"),
    /**
     * Lets the host's scheduler run background jobs (expire unpaid orders, re-check open payments)
     * by calling POST /api/jobs/run with "Authorization: Bearer <this>". Unset: that address is closed.
     */
    JOBS_SECRET: z
      .string()
      .optional()
      .transform((v) => (v ? v : undefined))
      .refine(
        (v) => v === undefined || v.length >= 32,
        "use at least 32 characters",
      ),
    /**
     * Encrypts staff authenticator secrets. At least 32 random characters; required when deployed.
     * On a developer machine a random one is made and kept in .data/auth-secret.
     */
    AUTH_SECRET: z
      .string()
      .optional()
      .transform((v) => (v ? v : undefined))
      .refine(
        (v) => v === undefined || v.length >= 32,
        "use at least 32 characters",
      ),
    /** Show the brand guide (/en/brand) on a deployed site. Off by default. */
    BRAND_GUIDE_PUBLIC: z.enum(["true", "false"]).default("false"),
    /**
     * Checks new passwords against passwords known from data leaks (Pwned Passwords; only the first
     * five characters of the password's SHA-1 hash leave the server). Unset: on when deployed
     * (staging, production), off on a developer machine and in tests.
     */
    PASSWORD_BREACH_CHECK: z.enum(["on", "off"]).optional(),
    /**
     * Cloudflare Turnstile, the bot check on the store's forms (Cloudflare dashboard → Turnstile).
     * Both or neither: the check is off until both are set. The site key is public; the secret is not.
     */
    TURNSTILE_SITE_KEY: z
      .string()
      .optional()
      .transform((v) => (v?.trim() ? v.trim() : undefined)),
    TURNSTILE_SECRET_KEY: z
      .string()
      .optional()
      .transform((v) => (v?.trim() ? v.trim() : undefined)),
    /**
     * Locks the shop to Cloudflare: Cloudflare adds this to every request it passes on (header
     * X-Origin-Secret), and pages asked for without it are refused (src/lib/security/origin.ts).
     * Unset: the shop answers anyone who reaches it. At least 32 random characters.
     */
    ORIGIN_SECRET: z
      .string()
      .optional()
      .transform((v) => (v?.trim() ? v.trim() : undefined))
      .refine(
        (v) => v === undefined || v.length >= 32,
        "use at least 32 characters",
      ),
  })
  .superRefine((env, ctx) => {
    if (Boolean(env.TURNSTILE_SITE_KEY) !== Boolean(env.TURNSTILE_SECRET_KEY))
      ctx.addIssue({
        code: "custom",
        path: [
          env.TURNSTILE_SITE_KEY
            ? "TURNSTILE_SECRET_KEY"
            : "TURNSTILE_SITE_KEY",
        ],
        message: "set both Turnstile keys, or neither",
      });
    if (env.APP_ENV === "production" || env.APP_ENV === "staging") {
      if (!env.DATABASE_URL)
        ctx.addIssue({
          code: "custom",
          path: ["DATABASE_URL"],
          message: "required when deployed",
        });
      if (!env.AUTH_SECRET)
        ctx.addIssue({
          code: "custom",
          path: ["AUTH_SECRET"],
          message: "required when deployed",
        });
      if (env.APP_URL.startsWith("http://"))
        ctx.addIssue({
          code: "custom",
          path: ["APP_URL"],
          message: "must be https when deployed",
        });
    }
    if (env.SHIPPING_MODE === "live" && env.APP_ENV !== "production") {
      ctx.addIssue({
        code: "custom",
        path: ["SHIPPING_MODE"],
        message: "live shipping only runs on APP_ENV=production",
      });
    }
    if (env.PAYMENTS_MODE === "live" && env.APP_ENV !== "production") {
      ctx.addIssue({
        code: "custom",
        path: ["PAYMENTS_MODE"],
        message: "live payments only run on APP_ENV=production",
      });
    }
  });

export type ServerEnv = z.infer<typeof schema>;

let cached: ServerEnv | undefined;

export function env(): ServerEnv {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const problems = parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ");
      throw new Error(`Server settings are invalid: ${problems}`);
    }
    cached = parsed.data;
  }
  return cached;
}

export function parseEnv(source: Record<string, string | undefined>) {
  return schema.safeParse(source);
}
