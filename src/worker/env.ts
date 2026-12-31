// Bindings come from worker-configuration.d.ts (`npm run types` after editing wrangler.jsonc).
export type AppEnv = { Bindings: Env };

declare global {
  interface Env {
    /** Optional: without it, items just use your own photos. */
    GEMINI_API_KEY?: string;
  }
}
