# Send-only Gmail for broker_lite, and the site submit CC rule

Branch `claude/gmail-send-only-broker-lite`, 2026-12-10. **Live since 2026-12-10, 10:54 AM ET.** Deploy record at the end of this file.

## What it does

broker_lite users (Greg) can connect Gmail again, but **send-only**:

- `gmail-connect` asks Google for `gmail.send` + `userinfo.email` and nothing else. Those
  scopes can send mail, but they can't list, read or label it. broker_full and admin still
  get `gmail.modify` + `gmail.send`, unchanged.
- `gmail-callback` stores the connection with `gmail_connection.send_only = true`. It works
  out the mode again from the user's **current role**, and refuses in three cases:
  - the role changed mid-flow;
  - Google did not grant `gmail.send`;
  - the token carries any mailbox-read scope (`mail.google.com`, `gmail.modify`,
    `gmail.readonly`, `gmail.metadata`). In that case it also revokes the token.
- **Only `send-site-submit-email` accepts a send_only connection.** It handles site submit
  sends and the site submit update notifications sent through the same composer. Activity
  logging, `gmail_message_id`/`gmail_thread_id` saving and the stage/date updates are
  unchanged.
- **Every other Gmail consumer filters `send_only = false`.** That is 25 queries in 20 files:
  - sync and backfill: `gmail-sync`, `backfill-attachments`, `backfill-gmail-labels`,
    `get-attachment`;
  - triage: `email-triage` (3 queries), `property-email-filter`;
  - labels: `label-inbox`, `label-watcher`, `label-canary` (2 queries);
  - commitments: `extract-commitments`, `commitment-action`;
  - "my mailbox" scoping: `_shared/caller-auth.ts` `ownConnectionIds`, used by
    look-up-in-my-email, commitments and the ovis-mcp tools;
  - ovis-mcp voice/triage: `voice_triage_store.ts` (2 queries);
  - outreach and portal: `hunter-send-outreach`, `hunter-send-briefing`,
    `send-portal-digest`, `send-portal-invite` (2 queries);
  - others: `process-arty-commission`, `cash-reports`, `_shared/bookkeeper-tools.ts`.

  To those functions a send-only connection simply does not exist: they skip it, or report
  "no Gmail connection".
- The DB functions `intel_mailbox_senders` and `intel_internal_contact_points` read
  `gmail_connection.google_email` only to recognise internal senders. They don't touch a
  mailbox, so they still include send-only addresses.

**Two layers.** The filters keep OVIS from trying. The scope keeps Google from allowing it:
a send-only token gets `403 insufficient scopes` on any read, so even a missed filter could
not pull a single message.

### Signed OAuth state (fixed first)

The `state` that `gmail-connect` handed Google was plain base64 JSON, and `gmail-callback`
trusted its `user_id`. Anyone could forge a state that stored *their* Google tokens against
another OVIS user. It is now:

- `base64url(payload).base64url(HMAC-SHA256)`, from `_shared/oauth-state.ts`;
- the payload holds the user id, the mode, a 10-minute expiry and a nonce;
- the key is `GMAIL_OAUTH_STATE_SECRET` if set, otherwise `GOOGLE_CLIENT_SECRET`, which both
  functions already hold, used with a domain label;
- the callback rejects anything unsigned, tampered with or expired, including the old
  format.

`gmail-connect` now identifies the user from the verified JWT, looked up by `auth_user_id`,
instead of an unverified `atob` of the token's email.

### Browser can no longer write `gmail_connection`

Before this change, `anon` and `authenticated` had ALL privileges on the table, and RLS let a
user update their own row. Greg could therefore have cleared his own `send_only` flag, or
repointed `google_email` at another mailbox, which the triage functions look up by. Only
edge functions write this table (service role), so the migration:

- revokes everything from `anon`;
- leaves `authenticated` with `SELECT` only (still RLS'd to the user's own row).

### Default CC in the site submit composer

- **Mike: always.**
- **Arty: only when he is on the deal team for the site submit's deal or client.** The new
  RPC `site_submit_team_cc(site_submit_id)` applies the deal-team visibility rule
  (`restricted_visible_site_submit_ids` + `site_submit_select_scoped`) for Arty:
  - the site submit is linked to one of his deals, or its client is one of his active
    clients (`client_broker`);
  - and, if `site_submit.deal_id` is set, that deal must be one of his.
  - "His deals" means the team label names him, or the deal has no team and he holds a
    commission split.
  - "He created it" does not count.
  - It returns NULL if the caller can't see the site submit.
- The hard-coded `asantos@` default is gone from `EmailComposerModal`. The sender can still
  edit To/CC/BCC.
- The legacy (non-composer) path in `send-site-submit-email` uses the same rule.
- `BrokerEmailModal` (hunter outreach) still has its own Mike + Arty default. It was out of
  scope here, and it refuses send-only connections anyway.

`send-site-submit-email` also now checks that the caller can see the site submit, through a
caller-JWT client so RLS decides, before it sends or writes. Before, it used the service role
for everything and would update any `siteSubmitId` it was given.

### UI

- New page **`/settings/gmail`**, guarded by `PermissionRoute roles={['broker_lite']}`, so
  admin can open it too.
- It has a "Connect Gmail (send only)" button with the line *"OVIS can send site submits from
  your Gmail but can't read your inbox."*, shows the connection status, and has a Disconnect
  button.
- broker_lite sees a "📧 Gmail (send only)" link in the menu, desktop and mobile.
- `gmail-callback` sends send-only connects back to this page and full connects to
  `/admin/gmail` as before.

Upgrade path: if a send-only user is later given broker_full, `gmail-connect` lets them
reconnect over the send-only row, with full scopes.

## Tests (all rolled back, nothing persisted)

**Migration round-trip**, impersonating each user:

| Site submit | Mike calls | Arty calls | Greg calls |
|---|---|---|---|
| Deal on team "Arty" | `{asantos}` | `{asantos}` | NULL (can't see) |
| Deal on team "Mike" | `{}` | NULL | NULL |
| Deal on team "Mike & Arty" | `{asantos}` | `{asantos}` | NULL |
| No deal, Arty is client broker | `{asantos}` | `{asantos}` | NULL |
| No deal, Greg's client, not Arty's | `{}` | NULL | `{}` |

- **`gmail_connection` access:**
  - Mike, Arty and Greg each see only their own row: 1, 1 and 0 rows.
  - UPDATE and INSERT were denied for all three. anon SELECT was denied, and anon calling
    the RPC was denied.
- **Column:** `send_only boolean NOT NULL DEFAULT false`. 0 existing rows have it set (Mike's
  and Arty's stay full).
- **Rollback:** migration + rollback in one transaction gives the same fingerprint as live
  (columns, ACL, function, rows); only the order of ACL entries differs.
- **State signing (Node, real WebCrypto):**
  - a valid state verifies;
  - a swapped payload, the old unsigned format and the wrong key are each rejected;
  - a state is rejected after 10 minutes;
  - the role → mode mapping is right.
- **Typecheck:** frontend at the 992-error baseline (none new). The 24 changed edge files
  have no syntax errors. Running Deno itself was blocked in this session, so they were
  checked with the TypeScript transpiler, not type-checked.

## Go-live (needs Mike's go-ahead at each step)

1. **Apply the migration** `20261210153945_gmail_send_only.sql` and record it.
   **It must go first:** the updated functions filter on `send_only`, so deploying them
   before the column exists breaks every Gmail function.
2. **Deploy the edge functions.** That is 28 in total, so that every bundle that includes
   changed code is redeployed:
   - the 21 changed directly: `gmail-connect`, `gmail-callback`, `send-site-submit-email`,
     `gmail-sync`, `backfill-attachments`, `backfill-gmail-labels`, `get-attachment`,
     `email-triage`, `property-email-filter`, `label-inbox`, `label-watcher`,
     `label-canary`, `extract-commitments`, `commitment-action`, `hunter-send-outreach`,
     `hunter-send-briefing`, `send-portal-digest`, `send-portal-invite`,
     `process-arty-commission`, `cash-reports`, `ovis-mcp`;
   - the 6 that only import `_shared/caller-auth.ts`: `deal-docs`, `deal-synopsis`,
     `email-ingestion-alert-dispatch`, `merchant-logo-refresh`, `portal-synopsis`,
     `send-portal-comment-alert`;
   - `bookkeeper-query`, which imports `bookkeeper-tools` through
     `claude-bookkeeper-agent`.
   - Keep `verify_jwt` as in `config.toml`, and check each function's version and
     verify_jwt after deploying, as on the earlier deploy.
3. **Merge to main.** The page and the CC change ship with the Vercel build.
4. **Live test:**
   - Greg connects at `/settings/gmail`; the Google consent screen should list only "Send
     email on your behalf".
   - He sends a test site submit to Mike only. It should arrive from Greg's address with
     Mike CC'd and Arty not CC'd, as long as the site submit isn't on an Arty team.
   - Confirm `email_visibility` / `emails` hold no rows for Greg's `gmail_connection_id`
     after the next `gmail-sync` cron run.

Rollback: `docs/rollback/20261210153945_gmail_send_only.rollback.sql`. Redeploy the previous
function versions **first**, then run it. It deletes any send-only connections, so they can't
turn into full ones once the column is gone.

## Deploy record (2026-12-10, UTC)

1. **15:4x: migration `20261210153945` applied** in one transaction via the Management API,
   wrapped in `BEGIN … COMMIT` and recorded in `schema_migrations`. psql cannot reach the
   pooler from the session; same documented deviation as this morning.
   - The column is live, and 0 rows have `send_only` set.
   - ACL is now `service_role=all, authenticated=SELECT`.
   - The RPC is executable by authenticated, not by anon.
2. **15:49: 28 edge functions deployed.**
   - Every version is +1 and `verify_jwt` is unchanged on all 28.
   - All return OPTIONS 200 except `gmail-callback`, which returns a 302; it has never
     handled OPTIONS.
   - Unauthenticated POSTs return 401/400, never 5xx.
   - A forged old-format state sent to `gmail-callback` is redirected with
     `message=invalid_state`.
3. **Smoke tests on Mike's mailbox after the deploy:**
   - `gmail-sync` cron at 15:50: 200, 2 new emails synced.
   - `email-triage` cron at 15:52: 200.
   - Triage run as Mike through the OVIS connector (ovis-mcp → voice_triage_store +
     caller-auth): 34 conversations read, 9 new and 2 updated commitments.
   - `label-inbox`, `label-watcher`, `label-canary` and `property-email-filter`: all 200.
   - No open `cron_http_alert`.
   - `site_submit_team_cc` called as Mike on a "Mike & Arty" site submit returns
     `{asantos@}`.
   - "Look up in my email" (`ovis-knowledge-capture`) reads synced `emails` rows. It does not
     use `gmail_connection` and was not redeployed.
   - **Not run from the session:** the portal digest send and a site submit send as Mike.
     Both need Mike's own login in the browser.
4. **main fast-forwarded** `3e7b4998 → bec9ecb1`. Vercel production status: success, 15:54.
