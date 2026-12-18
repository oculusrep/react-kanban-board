/**
 * Gmail Connect Edge Function
 *
 * Initiates the OAuth 2.0 flow for connecting a user's Gmail account.
 * Returns a redirect URL that the frontend should navigate to.
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import { getUserIdFromAuthHeader } from '../_shared/jwt.ts';
import { signState, connectModeForRole, type GmailConnectMode } from '../_shared/oauth-state.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// Google OAuth configuration
const GOOGLE_CLIENT_ID = Deno.env.get('GOOGLE_CLIENT_ID')!;
const GOOGLE_REDIRECT_URI = Deno.env.get('GOOGLE_REDIRECT_URI')!;

// Full mailbox: gmail.modify (read + labels) and gmail.send.
const FULL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

// Send only: gmail.send cannot list, read or label mail. userinfo.email is the Google
// account's address, needed to know which mailbox was connected.
const SEND_ONLY_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    // Verify authentication
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Missing authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Verified JWT -> auth user id (the state the callback trusts is built from this).
    const authUserId = await getUserIdFromAuthHeader(authHeader);
    if (!authUserId) {
      return new Response(
        JSON.stringify({ error: 'Invalid token' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Create Supabase client to get user ID
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Get user from database
    const { data: user, error: userError } = await supabase
      .from('user')
      .select('id, ovis_role, email')
      .eq('auth_user_id', authUserId)
      .single();

    if (userError || !user) {
      return new Response(
        JSON.stringify({ error: 'User not found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const mode: GmailConnectMode = connectModeForRole(user.ovis_role);

    // Check if user already has a Gmail connection
    const { data: existingConnection } = await supabase
      .from('gmail_connection')
      .select('id, google_email, is_active, send_only')
      .eq('user_id', user.id)
      .single();

    // An active connection blocks a new one, except a send-only connection held by a user
    // whose role now gets the full mailbox: they may reconnect to upgrade it.
    const upgrading = mode === 'full' && existingConnection?.send_only === true;
    if (existingConnection?.is_active && !upgrading) {
      return new Response(
        JSON.stringify({
          error: 'Gmail already connected',
          google_email: existingConnection.google_email,
        }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // HMAC-signed, 10-minute state naming this user (_shared/oauth-state.ts).
    const state = await signState(user.id, mode);

    // Build Google OAuth URL
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', GOOGLE_CLIENT_ID);
    authUrl.searchParams.set('redirect_uri', GOOGLE_REDIRECT_URI);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', mode === 'send_only' ? SEND_ONLY_SCOPES : FULL_SCOPES);
    authUrl.searchParams.set('access_type', 'offline'); // Get refresh token
    authUrl.searchParams.set('prompt', 'consent'); // Always show consent to get refresh token
    authUrl.searchParams.set('state', state);
    // Suggest the user's own OVIS address on Google's account picker. gmail-callback
    // refuses any other Gmail account, so this only saves a wrong pick.
    if (user.email) authUrl.searchParams.set('login_hint', user.email);

    // Return the auth URL for frontend to redirect to
    return new Response(
      JSON.stringify({
        auth_url: authUrl.toString(),
        mode,
        message: 'Redirect user to auth_url to complete Gmail connection',
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  } catch (error) {
    console.error('Error in gmail-connect:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error', details: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
