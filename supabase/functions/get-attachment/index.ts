/**
 * Get Attachment Edge Function
 *
 * Fetches an email attachment from Gmail on-demand and returns it
 * for download or preview.
 *
 * GET /functions/v1/get-attachment?attachment_id=<uuid>
 *
 * AUTHORIZATION (added 2026-09-21): this function used to check nothing. It read
 * the attachment with the service-role key and streamed the file, so the
 * platform's JWT gate was the only guard — any logged-in account, including a
 * client-portal login, could fetch any of the 2,265 attachments by id.
 *
 * It now resolves the caller's JWT and re-reads the parent email through a
 * USER-SCOPED client, so public.emails' RLS policy decides. That keeps one
 * definition of "may this person see this email" in the database instead of
 * duplicating the rule here: own mailbox, or a linked email for an internal user.
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import {
  refreshAccessToken,
  isTokenExpired,
} from '../_shared/gmail.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const GOOGLE_CLIENT_ID = Deno.env.get('GOOGLE_CLIENT_ID')!;
const GOOGLE_CLIENT_SECRET = Deno.env.get('GOOGLE_CLIENT_SECRET')!;

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const url = new URL(req.url);
    const attachmentId = url.searchParams.get('attachment_id');

    if (!attachmentId) {
      return new Response(
        JSON.stringify({ error: 'attachment_id is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Create Supabase client
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // ---- Who is asking? ----
    const bearer = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!bearer) {
      return new Response(
        JSON.stringify({ error: 'missing_jwt' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    // Carries the caller's JWT, so auth.uid() resolves and RLS applies to it.
    const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: `Bearer ${bearer}` } },
      auth: { persistSession: false },
    });
    const { data: authData, error: authErr } = await userClient.auth.getUser(bearer);
    if (authErr || !authData?.user) {
      return new Response(
        JSON.stringify({ error: 'invalid_jwt' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Get attachment record with email and connection info
    const { data: attachment, error: attachError } = await supabase
      .from('email_attachments')
      .select(`
        id,
        gmail_attachment_id,
        filename,
        mime_type,
        size_bytes,
        email_id,
        emails!inner (
          gmail_id,
          email_visibility!inner (
            gmail_connection_id
          )
        )
      `)
      .eq('id', attachmentId)
      .single();

    if (attachError || !attachment) {
      console.error('Attachment not found:', attachError);
      return new Response(
        JSON.stringify({ error: 'Attachment not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // ---- May this caller see the email this attachment belongs to? ----
    // Asked of the database AS THE CALLER: if emails' RLS returns the row they
    // can see the email, so they can have its attachment. No policy logic is
    // re-implemented here, so the two can never drift apart.
    // Since 20261210070026 both policies apply the deal-team rule: a scoped broker
    // sees an email (and its attachments) only from their own Gmail or when it is
    // linked to a deal on their teams (docs/SECURITY_DEAL_TEAM_SCOPING_2026_12.md).
    // The attachment row is checked too, so neither policy alone can let it through.
    const emailId = (attachment as any).email_id;
    const [{ data: visibleEmail, error: emailErr }, { data: visibleAttachment, error: attErr }] = await Promise.all([
      userClient.from('emails').select('id').eq('id', emailId).maybeSingle(),
      userClient.from('email_attachments').select('id').eq('id', attachmentId).maybeSingle(),
    ]);
    const visibleErr = emailErr ?? attErr;
    const visible = visibleEmail && visibleAttachment;
    if (visibleErr) {
      console.error('[get-attachment] visibility check failed:', visibleErr.message);
      return new Response(
        JSON.stringify({ error: 'visibility_check_failed' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    if (!visible) {
      // Deliberately 403 with no detail: whether a given attachment id exists is
      // itself information a portal user shouldn't get.
      console.warn(`[get-attachment] denied: user ${authData.user.id} cannot see email ${emailId}`);
      return new Response(
        JSON.stringify({ error: 'forbidden' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Extract IDs from nested structure
    const gmailMessageId = (attachment as any).emails?.gmail_id;
    const gmailConnectionId = (attachment as any).emails?.email_visibility?.[0]?.gmail_connection_id;

    if (!gmailMessageId || !gmailConnectionId) {
      return new Response(
        JSON.stringify({ error: 'Missing Gmail message or connection info' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Get Gmail connection
    const { data: connection, error: connError } = await supabase
      .from('gmail_connection')
      .select('*')
      .eq('send_only', false)
      .eq('id', gmailConnectionId)
      .single();

    if (connError || !connection) {
      return new Response(
        JSON.stringify({ error: 'Gmail connection not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Refresh token if needed
    let accessToken = connection.access_token;
    if (isTokenExpired(connection.token_expires_at)) {
      console.log('Refreshing token for attachment download');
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

    // Fetch attachment from Gmail API
    const gmailUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${gmailMessageId}/attachments/${attachment.gmail_attachment_id}`;

    const gmailResponse = await fetch(gmailUrl, {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      },
    });

    if (!gmailResponse.ok) {
      const errorText = await gmailResponse.text();
      console.error('Gmail API error:', errorText);
      return new Response(
        JSON.stringify({ error: 'Failed to fetch attachment from Gmail' }),
        { status: gmailResponse.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const gmailData = await gmailResponse.json();

    // Gmail returns base64url encoded data
    // Convert to standard base64 and then to binary
    const base64Data = gmailData.data
      .replace(/-/g, '+')
      .replace(/_/g, '/');

    const binaryData = Uint8Array.from(atob(base64Data), c => c.charCodeAt(0));

    // Determine content disposition based on mime type
    const isPreviewable = attachment.mime_type?.startsWith('image/') ||
                          attachment.mime_type === 'application/pdf';
    const disposition = isPreviewable ? 'inline' : 'attachment';

    // Return the file
    return new Response(binaryData, {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': attachment.mime_type || 'application/octet-stream',
        'Content-Disposition': `${disposition}; filename="${encodeURIComponent(attachment.filename)}"`,
        'Content-Length': binaryData.length.toString(),
        'Cache-Control': 'private, max-age=3600', // Cache for 1 hour
      },
    });
  } catch (error: any) {
    console.error('Error in get-attachment:', error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
