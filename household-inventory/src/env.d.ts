// Secret set with `wrangler secret put HOUSEHOLD_SETUP_TOKEN` (not in wrangler.jsonc, so `wrangler types` can't see it).
interface Env {
  HOUSEHOLD_SETUP_TOKEN?: string;
  OAUTH_PROVIDER: import('@cloudflare/workers-oauth-provider').OAuthHelpers;
}
