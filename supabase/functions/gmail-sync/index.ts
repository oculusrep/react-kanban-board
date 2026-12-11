/**
 * Gmail Sync Edge Function
 *
 * Syncs emails from connected Gmail accounts.
 * Can be triggered by:
 * 1. CRON schedule (every 5 minutes for all active connections)
 * 2. Manual trigger for a specific connection
 *
 * Implements:
 * - Incremental sync using Gmail History API
 * - 404 fallback to full sync when history ID expires
 * - Deduplication across multiple user connections
 * - Rate limiting and batch processing
 */

import { classifyTier1, buildTier1Stub, TIER1_MODE } from '../_shared/tier1.ts';
import { authorizeCaller, isAdminCaller, ownConnectionIds } from '../_shared/caller-auth.ts';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import {
  GmailConnection,
  refreshAccessToken,
  isTokenExpired,
  syncEmailsForConnection,
  getMessage,
  parseGmailMessage,
  ParsedEmail,
  lastFullyConsumedHistoryId,
} from '../_shared/gmail.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// Configuration
const MAX_MESSAGES_PER_SYNC = 50; // Avoid timeouts
const GOOGLE_CLIENT_ID = Deno.env.get('GOOGLE_CLIENT_ID')!;
const GOOGLE_CLIENT_SECRET = Deno.env.get('GOOGLE_CLIENT_SECRET')!;

interface SyncResult {
  connection_id: string;
  google_email: string;
  synced_count: number;
  new_emails: number;
  duplicate_emails: number;
  /** Tier-1 verdicts. In log_only mode these count what WOULD have been
   *  filtered; the emails are still inserted. See _shared/tier1.ts. */
  tier1_bulk: number;
  tier1_personal: number;
  skipped_deleted: number;
  errors: string[];
  is_full_sync: boolean;
  /** true when this run left last_history_id short of Gmail's newest id
   *  because it could not consume the whole feed. The remainder is picked up
   *  by the next run instead of being stepped over. */
  watermark_held: boolean;
}

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  // This function had NO caller check until 2026-11-05: the gateway's verify_jwt was
  // the only gate, and the publishable key that satisfies it ships in the browser
  // bundle, so anyone could drive a mailbox sync (and the triage spend behind it).
  // See docs/EMAIL_INGESTION_OUTAGE_2026-11-05.md.
  // Internal users are allowed because GmailSettingsPage offers a manual "Sync now".
  const caller = await authorizeCaller(req, { allowService: true, allowInternalUser: true }, corsHeaders);
  if (caller instanceof Response) return caller;

  const startTime = Date.now();
  const results: SyncResult[] = [];

  try {
    // Create Supabase client
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Check if this is a manual trigger for a specific connection
    let targetConnectionId: string | null = null;
    let forceFullSync = false;
    try {
      const body = await req.json();
      targetConnectionId = body.connection_id || null;
      forceFullSync = body.force_full_sync === true;
    } catch {
      // No body - CRON trigger for all connections
    }

    console.log(`Sync request: connection=${targetConnectionId}, forceFullSync=${forceFullSync}`);

    // Fetch active connections
    let query = supabase
      .from('gmail_connection')
      .select('*')
      .eq('send_only', false)
      .eq('is_active', true);

    if (targetConnectionId) {
      query = query.eq('id', targetConnectionId);
    }
    // Non-admins sync only their own mailbox.
    if (caller.kind === 'internal_user' && !isAdminCaller(caller)) {
      const own = await ownConnectionIds(supabase, caller);
      if (targetConnectionId && !own.includes(targetConnectionId)) {
        return new Response(JSON.stringify({ success: false, error: 'connection not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      query = query.in('id', own.length ? own : ['00000000-0000-0000-0000-000000000000']);
    }

    const { data: connections, error: fetchError } = await query;

    if (fetchError) {
      throw new Error(`Failed to fetch connections: ${fetchError.message}`);
    }

    if (!connections || connections.length === 0) {
      return new Response(
        JSON.stringify({ message: 'No active connections to sync', results: [] }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log(`Starting sync for ${connections.length} connection(s)`);

    // Process each connection
    for (const connection of connections as GmailConnection[]) {
      const result: SyncResult = {
        connection_id: connection.id,
        google_email: connection.google_email,
        synced_count: 0,
        new_emails: 0,
        duplicate_emails: 0,
        tier1_bulk: 0,
        tier1_personal: 0,
        skipped_deleted: 0,
        errors: [],
        is_full_sync: false,
        watermark_held: false,
      };

      try {
        // Refresh token if needed
        let accessToken = connection.access_token;
        if (isTokenExpired(connection.token_expires_at)) {
          console.log(`Refreshing token for ${connection.google_email}`);
          const newTokens = await refreshAccessToken(
            connection.refresh_token,
            GOOGLE_CLIENT_ID,
            GOOGLE_CLIENT_SECRET
          );
          accessToken = newTokens.access_token;

          // Update token in database
          const tokenExpiresAt = new Date(Date.now() + newTokens.expires_in * 1000);
          await supabase
            .from('gmail_connection')
            .update({
              access_token: accessToken,
              token_expires_at: tokenExpiresAt.toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq('id', connection.id);
        }

        // Sync emails (handles 404 fallback internally)
        // If forceFullSync is requested, temporarily clear the history ID
        const connectionForSync = forceFullSync
          ? { ...connection, last_history_id: null }
          : connection;
        const syncResult = await syncEmailsForConnection(connectionForSync, accessToken);
        result.is_full_sync = syncResult.isFullSync;

        // Process messages (limit to avoid timeout)
        const messagesToProcess = syncResult.messages.slice(0, MAX_MESSAGES_PER_SYNC);

        for (const msgRef of messagesToProcess) {
          try {
            // Get full message content
            const fullMessage = await getMessage(accessToken, msgRef.id);
            const parsedEmail = parseGmailMessage(fullMessage, connection.google_email);

            // ================================================================
            // TIER 1 -- pre-insert classification. Content-blind: headers and
            // sender address only, never the body.
            //
            // MODE IS 'log_only' AT TIME OF WRITING. Every rule is evaluated
            // and the verdict is stubbed, but nothing is filtered -- the email
            // inserts exactly as before. One week of that gives per-rule counts
            // against real traffic before any mail stops being ingested.
            // Flip TIER1_MODE to 'enforce' in _shared/tier1.ts after reading
            // them. Do not flip it here.
            // ================================================================
            const tier1 = classifyTier1(parsedEmail.senderEmail, parsedEmail.tier1Headers);

            if (tier1.verdict !== 'pass') {
              const stub = buildTier1Stub({
                messageId: parsedEmail.messageId,
                gmailConnectionId: connection.id,
                senderEmail: parsedEmail.senderEmail,
                result: tier1,
              });
              if (stub) {
                // email_tier1_stub, NOT processed_message_ids (moved 2026-09-14,
                // migration 20260914175119). processed_message_ids is keyed on
                // message_id alone and email-triage's demote upserts into it, so a
                // tier-1 message that was later demoted lost its tier-1 row --
                // which is why the 09-14 review showed A5 at 0 stubs from 47 hits.
                //
                // onConflict message_id: a message visible to both mailboxes
                // classifies identically, and the stub is per-message.
                const { error: stubError } = await supabase
                  .from('email_tier1_stub')
                  .upsert(stub, { onConflict: 'message_id' });
                if (stubError) {
                  // Was unchecked. A lost stub is lost tier-1 evidence; make it visible.
                  console.error(`[Tier1] STUB WRITE FAILED for ${parsedEmail.messageId}: ${stubError.message}`);
                }
              }
              result.tier1_bulk += tier1.verdict === 'bulk' ? 1 : 0;
              result.tier1_personal += tier1.verdict === 'personal' ? 1 : 0;
              console.log(
                `[Tier1] ${TIER1_MODE === 'enforce' ? 'FILTERED' : 'WOULD FILTER'} ` +
                `${tier1.verdict} (${tier1.reason}) from ${parsedEmail.senderEmail}`
              );

              if (TIER1_MODE === 'enforce') {
                // Never inserted, never modelled, never fanned out to triage.
                continue;
              }
              // log_only: fall through and insert as normal.
            }

            // Check if this message was previously processed/deleted
            const { data: wasProcessed } = await supabase
              .from('processed_message_ids')
              .select('id, action')
              .eq('message_id', parsedEmail.messageId)
              .single();

            // A tier1_* stub must NOT cause a skip.
            //
            // BUG FIXED 2026-09-07. The tier-1 block above writes its stub before
            // this guard runs. In log_only it then falls through -- straight into
            // this check, which found the stub tier 1 had just written and skipped
            // the email. log_only behaved exactly like enforce while logging
            // "WOULD FILTER". 34 messages were dropped between gmail-sync v56
            // (2026-09-06 22:35) and this fix; 0 of 34 reached `emails`.
            //
            // Worse than the data loss: Q2 (the tier-1 false-positive query) joins
            // stubs to `emails`, so it would have returned zero rows forever and
            // read as "no rule ever mis-filtered" -- the one check designed to
            // catch a bad rule would have silently endorsed every rule.
            //
            // Why exclude here rather than reorder the stub write: getMessage()
            // already runs before this guard, so the guard saves no Gmail quota,
            // only the insert -- there is nothing to reclaim by skipping earlier.
            // Reordering would also drop the second mailbox's email_visibility row
            // for any message visible to both accounts, because the stub written
            // while processing connection A would skip it while processing
            // connection B in the same run. Excluding tier1_* keeps the fan-out.
            //
            // enforce mode is unaffected: it `continue`s above, before reaching here.
            //
            // Since 2026-09-14 tier-1 stubs live in email_tier1_stub, so this
            // table no longer receives new tier1_* rows. The exclusion stays as a
            // guard in case one is ever written here again.
            const isTier1Stub = (wasProcessed?.action || '').startsWith('tier1_');

            if (wasProcessed && !isTier1Stub) {
              // Skip this email - it was previously deleted/demoted
              console.log(`Skipping previously ${wasProcessed.action} email: ${parsedEmail.subject}`);
              result.skipped_deleted++;
              continue;
            }

            // Try to insert email (may already exist from another user's sync)
            const { data: existingEmail, error: lookupError } = await supabase
              .from('emails')
              .select('id')
              .eq('message_id', parsedEmail.messageId)
              .single();

            let emailId: string;

            if (existingEmail) {
              // Email already exists - just link visibility
              emailId = existingEmail.id;
              result.duplicate_emails++;
            } else {
              // Insert new email
              const { data: newEmail, error: insertError } = await supabase
                .from('emails')
                .insert({
                  message_id: parsedEmail.messageId,
                  gmail_id: parsedEmail.gmailId,
                  thread_id: parsedEmail.threadId,
                  in_reply_to: parsedEmail.inReplyTo,
                  references_header: parsedEmail.references,
                  direction: parsedEmail.direction,
                  subject: parsedEmail.subject,
                  body_text: parsedEmail.bodyText,
                  body_html: parsedEmail.bodyHtml,
                  snippet: parsedEmail.snippet,
                  sender_email: parsedEmail.senderEmail,
                  sender_name: parsedEmail.senderName,
                  recipient_list: parsedEmail.recipientList,
                  received_at: parsedEmail.receivedAt.toISOString(),
                  ai_processed: false,
                })
                .select('id')
                .single();

              if (insertError) {
                // Check if it's a unique constraint violation (race condition)
                if (insertError.code === '23505') {
                  // Another sync inserted it - fetch the existing one
                  const { data: raceEmail } = await supabase
                    .from('emails')
                    .select('id')
                    .eq('message_id', parsedEmail.messageId)
                    .single();
                  if (raceEmail) {
                    emailId = raceEmail.id;
                    result.duplicate_emails++;
                  } else {
                    throw insertError;
                  }
                } else {
                  throw insertError;
                }
              } else {
                emailId = newEmail!.id;
                result.new_emails++;
              }
            }

            // Add visibility record for this user
            const folderLabel = parsedEmail.labelIds.includes('SENT') ? 'SENT' : 'INBOX';
            await supabase
              .from('email_visibility')
              .upsert(
                {
                  email_id: emailId,
                  user_id: connection.user_id,
                  gmail_connection_id: connection.id,
                  folder_label: folderLabel,
                  is_read: !parsedEmail.labelIds.includes('UNREAD'),
                },
                { onConflict: 'email_id,user_id' }
              );

            // Store attachment metadata (if any)
            if (parsedEmail.attachments && parsedEmail.attachments.length > 0) {
              const attachmentRecords = parsedEmail.attachments.map(att => ({
                email_id: emailId,
                gmail_attachment_id: att.attachmentId,
                filename: att.filename,
                mime_type: att.mimeType,
                size_bytes: att.size,
              }));

              const { error: attachError } = await supabase
                .from('email_attachments')
                .upsert(attachmentRecords, { onConflict: 'email_id,gmail_attachment_id' });

              if (attachError) {
                console.error(`Error storing attachments for email ${emailId}:`, attachError);
                // Don't fail the whole sync for attachment errors
              } else {
                console.log(`Stored ${attachmentRecords.length} attachment(s) for email: ${parsedEmail.subject}`);
              }
            }

            result.synced_count++;
          } catch (msgError: any) {
            console.error(`Error processing message ${msgRef.id}:`, msgError);
            result.errors.push(`Message ${msgRef.id}: ${msgError.message}`);
          }
        }

        // ================================================================
        // WATERMARK. Before 2026-09-25 this always wrote syncResult.newHistoryId
        // -- the newest history id Gmail reported -- even though the loop above
        // only ever processes the first MAX_MESSAGES_PER_SYNC messages and the
        // history feed was read one page deep. Anything beyond either limit was
        // stepped over and could never be fetched again: the watermark had
        // already passed it.
        //
        // The watermark may only advance to a point everything before which has
        // been consumed. When the batch was complete, that is Gmail's newest id.
        // When it was not, it is the last history record we fully consumed, so
        // the next run resumes at the first message we did not.
        //
        // Per-message failures deliberately do NOT hold the watermark back:
        // that matches the previous behaviour (they are counted in
        // result.errors) and avoids one poison message stalling ingestion
        // forever. Only unconsumed messages hold it.
        // ================================================================
        const consumedAll =
          !syncResult.truncated &&
          syncResult.messages.length <= MAX_MESSAGES_PER_SYNC;

        const safeHistoryId = consumedAll
          ? syncResult.newHistoryId
          : lastFullyConsumedHistoryId(syncResult.messages, messagesToProcess.length);

        if (!consumedAll) {
          result.watermark_held = true;
          console.warn(
            `${connection.google_email}: held watermark -- ` +
            `${syncResult.messages.length} messages in feed` +
            `${syncResult.truncated ? ' (truncated, more pages exist)' : ''}, ` +
            `${messagesToProcess.length} processed this run. ` +
            `last_history_id ${safeHistoryId ? `-> ${safeHistoryId}` : 'unchanged'}`
          );
        }

        await supabase
          .from('gmail_connection')
          .update({
            // safeHistoryId is null when not even one history record was fully
            // consumed -- leave the watermark exactly where it was.
            ...(safeHistoryId ? { last_history_id: safeHistoryId } : {}),
            last_sync_at: new Date().toISOString(),
            sync_error: null,
            sync_error_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', connection.id);

        console.log(
          `${connection.google_email}: Synced ${result.synced_count} emails ` +
          `(${result.new_emails} new, ${result.duplicate_emails} duplicates, ` +
          `tier1 would-filter: ${result.tier1_bulk} bulk / ${result.tier1_personal} personal)`
        );
      } catch (connError: any) {
        console.error(`Error syncing ${connection.google_email}:`, connError);
        result.errors.push(connError.message);

        // Update connection with error
        await supabase
          .from('gmail_connection')
          .update({
            sync_error: connError.message,
            sync_error_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', connection.id);
      }

      results.push(result);
    }

    const duration = Date.now() - startTime;
    const totalSynced = results.reduce((sum, r) => sum + r.synced_count, 0);
    const totalNew = results.reduce((sum, r) => sum + r.new_emails, 0);

    console.log(`Sync complete in ${duration}ms: ${totalSynced} emails (${totalNew} new)`);

    // Automatically trigger email-triage if there are new emails to process
    let triageTriggered = false;
    if (totalNew > 0) {
      try {
        const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
        const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

        console.log(`Triggering email-triage for ${totalNew} new emails...`);

        // Call email-triage function (fire and forget - don't wait for completion)
        fetch(`${supabaseUrl}/functions/v1/email-triage`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${supabaseServiceKey}`,
            'Content-Type': 'application/json',
          },
        }).catch(err => console.error('Failed to trigger email-triage:', err));

        triageTriggered = true;
      } catch (triageError) {
        console.error('Error triggering email-triage:', triageError);
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        duration_ms: duration,
        total_synced: totalSynced,
        total_new: totalNew,
        triage_triggered: triageTriggered,
        results,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  } catch (error: any) {
    console.error('Error in gmail-sync:', error);
    return new Response(
      JSON.stringify({
        success: false,
        error: error.message,
        results,
      }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }
});
