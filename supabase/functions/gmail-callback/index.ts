/**
 * Gmail Callback Edge Function
 *
 * Handles the OAuth 2.0 callback from Google after user authorization.
 * Exchanges the code for tokens and stores the connection in the database.
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import { verifyState, connectModeForRole, type GmailConnectMode } from '../_shared/oauth-state.ts';

// Google OAuth configuration
const GOOGLE_CLIENT_ID = Deno.env.get('GOOGLE_CLIENT_ID')!;
const GOOGLE_CLIENT_SECRET = Deno.env.get('GOOGLE_CLIENT_SECRET')!;
const GOOGLE_REDIRECT_URI = Deno.env.get('GOOGLE_REDIRECT_URI')!;

// Frontend pages to return to after OAuth: the full Gmail Integration page, or the
// send-only page broker_lite users connect from (they can't open /admin/gmail).
const FRONTEND_BASE = Deno.env.get('FRONTEND_URL') || 'http://localhost:5173';
const PAGE: Record<GmailConnectMode, string> = { full: '/admin/gmail', send_only: '/settings/gmail' };
const successUrl = (mode: GmailConnectMode) => `${FRONTEND_BASE}${PAGE[mode]}?status=success`;
const errorUrl = (mode: GmailConnectMode) => `${FRONTEND_BASE}${PAGE[mode]}?status=error`;

const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
// Any of these on a send-only token would let OVIS read the mailbox.
const MAILBOX_READ_SCOPES = [
  'https://mail.google.com/',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.metadata',
];

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  token_type: string;
  scope: string;
}

interface GoogleUserInfo {
  email: string;
  verified_email: boolean;
}

serve(async (req) => {
  // Per request. Until the state is verified the mode is unknown; the full page redirects
  // home for anyone who can't open it, so that is the fallback.
  let FRONTEND_ERROR_URL = errorUrl('full');
  try {
    const url = new URL(req.url);

    // Handle error from Google
    const error = url.searchParams.get('error');
    if (error) {
      console.error('OAuth error from Google:', error);
      return Response.redirect(`${FRONTEND_ERROR_URL}&message=${encodeURIComponent(error)}`);
    }

    // Get authorization code and state
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');

    if (!code || !state) {
      console.error('Missing code or state parameter');
      return Response.redirect(`${FRONTEND_ERROR_URL}&message=missing_parameters`);
    }

    // Verify the HMAC-signed state (user id + 10-minute expiry) minted by gmail-connect.
    const verified = await verifyState(state);
    if (!verified.ok) {
      console.error(`Rejected OAuth state: ${verified.reason}`);
      return Response.redirect(`${FRONTEND_ERROR_URL}&message=${verified.reason}`);
    }
    const stateData = verified.state;
    FRONTEND_ERROR_URL = errorUrl(stateData.mode);

    // The mode follows the user's role now, not what the state says. A mismatch means the
    // role changed mid-flow: refuse rather than store a connection with the wrong reach.
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    const { data: stateUser } = await supabase
      .from('user').select('ovis_role, email').eq('id', stateData.user_id).maybeSingle();
    if (!stateUser) {
      console.warn(`Gmail connect refused: no user ${stateData.user_id}`);
      return Response.redirect(`${FRONTEND_ERROR_URL}&message=not_allowed`);
    }
    const mode = connectModeForRole(stateUser.ovis_role);
    if (mode !== stateData.mode) {
      console.warn(`Gmail connect refused for ${stateData.user_id}: state mode ${stateData.mode}, role mode ${mode}`);
      return Response.redirect(`${FRONTEND_ERROR_URL}&message=not_allowed`);
    }
    const sendOnly = mode === 'send_only';

    // Exchange code for tokens
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        code,
        grant_type: 'authorization_code',
        redirect_uri: GOOGLE_REDIRECT_URI,
      }),
    });

    if (!tokenResponse.ok) {
      const errorText = await tokenResponse.text();
      console.error('Token exchange failed:', errorText);
      return Response.redirect(`${FRONTEND_ERROR_URL}&message=token_exchange_failed`);
    }

    const tokens: TokenResponse = await tokenResponse.json();

    // Log the scopes actually granted by Google
    console.log('Scopes granted by Google:', tokens.scope);

    const granted = new Set((tokens.scope ?? '').split(/\s+/).filter(Boolean));
    if (sendOnly) {
      // Send-only must be able to send and must NOT be able to read. Google can return
      // scopes granted earlier to the same client; a token like that is not send-only.
      const readScopes = MAILBOX_READ_SCOPES.filter((sc) => granted.has(sc));
      if (!granted.has(GMAIL_SEND_SCOPE)) {
        console.error('gmail.send scope not granted for send-only connect. Received:', tokens.scope);
        return Response.redirect(`${FRONTEND_ERROR_URL}&message=missing_gmail_send_scope`);
      }
      if (readScopes.length > 0) {
        console.error('Send-only connect received mailbox read scopes, refusing:', readScopes);
        try {
          await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tokens.refresh_token ?? tokens.access_token)}`, { method: 'POST' });
        } catch (_) { /* best effort */ }
        return Response.redirect(`${FRONTEND_ERROR_URL}&message=unexpected_read_scope`);
      }
    } else if (!tokens.scope?.includes('gmail.modify') && !tokens.scope?.includes('gmail.readonly')) {
      // Full: gmail.modify (or gmail.readonly as fallback); modify includes readonly.
      console.error('gmail.modify scope not granted! Received:', tokens.scope);
      return Response.redirect(
        `${FRONTEND_ERROR_URL}&message=missing_gmail_readonly_scope`
      );
    }

    if (!tokens.refresh_token) {
      console.error('No refresh token received - user may need to revoke access and retry');
      return Response.redirect(`${FRONTEND_ERROR_URL}&message=no_refresh_token`);
    }

    // Get user's Gmail address
    const userInfoResponse = await fetch(
      'https://www.googleapis.com/oauth2/v2/userinfo',
      {
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
        },
      }
    );

    if (!userInfoResponse.ok) {
      console.error('Failed to get user info');
      return Response.redirect(`${FRONTEND_ERROR_URL}&message=userinfo_failed`);
    }

    const userInfo: GoogleUserInfo = await userInfoResponse.json();

    // The Gmail account must be the user's own: the address on their OVIS user row.
    // Google's picker offers every account signed in to the browser, so without this a
    // personal or someone else's Gmail could be attached to this OVIS user.
    const ovisEmail = (stateUser.email ?? '').trim().toLowerCase();
    const googleEmail = (userInfo.email ?? '').trim().toLowerCase();
    if (!ovisEmail || googleEmail !== ovisEmail || userInfo.verified_email !== true) {
      console.warn(`Gmail connect refused for ${stateData.user_id}: Google account does not match the OVIS email`);
      // Give the grant back so nothing is left authorized on that Google account.
      try {
        await fetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: tokens.refresh_token ?? tokens.access_token }),
        });
      } catch (e) {
        console.error('Token revoke after mismatch failed:', e instanceof Error ? e.message : e);
      }
      return Response.redirect(`${FRONTEND_ERROR_URL}&message=gmail_account_mismatch`);
    }

    // Calculate token expiration time
    const tokenExpiresAt = new Date(Date.now() + tokens.expires_in * 1000);

    // Check if this Gmail is already connected to another user
    const { data: existingGmail } = await supabase
      .from('gmail_connection')
      .select('id, user_id')
      .eq('google_email', userInfo.email)
      .single();

    if (existingGmail && existingGmail.user_id !== stateData.user_id) {
      console.error('Gmail already connected to different user');
      return Response.redirect(`${FRONTEND_ERROR_URL}&message=gmail_already_connected`);
    }

    // Upsert the Gmail connection
    const { error: upsertError } = await supabase
      .from('gmail_connection')
      .upsert(
        {
          user_id: stateData.user_id,
          google_email: userInfo.email,
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token,
          token_expires_at: tokenExpiresAt.toISOString(),
          is_active: true,
          send_only: sendOnly,
          last_history_id: null, // Will be set on first sync
          last_sync_at: null,
          sync_error: null,
          sync_error_at: null,
          updated_at: new Date().toISOString(),
        },
        {
          onConflict: 'user_id',
        }
      );

    if (upsertError) {
      console.error('Failed to save Gmail connection:', upsertError);
      return Response.redirect(`${FRONTEND_ERROR_URL}&message=database_error`);
    }

    console.log(`Gmail connected (${mode}): ${userInfo.email} for user ${stateData.user_id}`);

    // Redirect to success page
    return Response.redirect(`${successUrl(mode)}&email=${encodeURIComponent(userInfo.email)}`);
  } catch (error) {
    console.error('Error in gmail-callback:', error);
    return Response.redirect(`${FRONTEND_ERROR_URL}&message=internal_error`);
  }
});
