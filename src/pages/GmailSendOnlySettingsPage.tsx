import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useAuth } from '../contexts/AuthContext';

/**
 * Gmail (send only) for broker_lite. Connecting asks Google for gmail.send only, so OVIS can
 * send site submits from the user's Gmail but cannot list, read or label their mail.
 * gmail-connect picks the scope from the role; gmail-callback stores send_only = true.
 * docs/GMAIL_SEND_ONLY_BROKER_LITE.md
 */

interface ConnectionRow {
  id: string;
  google_email: string;
  is_active: boolean;
  send_only: boolean;
  created_at: string;
}

const ERROR_TEXT: Record<string, string> = {
  missing_gmail_send_scope: 'Google did not grant permission to send email. Please try again and allow sending.',
  unexpected_read_scope:
    'Google returned access to read your mailbox, which this connection must not have. Remove OVIS from your Google account permissions (myaccount.google.com/permissions) and connect again.',
  gmail_already_connected: 'That Gmail account is already connected to another OVIS user.',
  gmail_account_mismatch: 'That was a different Google account. Connect the Gmail account with the same address as your OVIS login.',
  state_expired: 'The connection took too long. Please try again.',
  invalid_state: 'The connection request could not be verified. Please try again.',
  not_allowed: 'Your account is not allowed to connect Gmail this way.',
  no_refresh_token: 'Google did not return a long-lived token. Remove OVIS from your Google account permissions and connect again.',
};

export default function GmailSendOnlySettingsPage() {
  const { user } = useAuth();
  const [connection, setConnection] = useState<ConnectionRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Result of the Google round trip (gmail-callback redirects here with ?status=…).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get('status');
    if (status === 'success') {
      setNotice(`Connected ${params.get('email') ?? 'your Gmail'} (send only).`);
    } else if (status === 'error') {
      const code = params.get('message') ?? '';
      setError(ERROR_TEXT[code] ?? `Could not connect Gmail (${code || 'unknown error'}).`);
    }
    if (status) window.history.replaceState({}, '', window.location.pathname);
  }, []);

  const load = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    const { data: me } = await supabase.from('user').select('id').eq('auth_user_id', user.id).maybeSingle();
    if (!me) {
      setConnection(null);
      setLoading(false);
      return;
    }
    const { data, error: err } = await supabase
      .from('gmail_connection')
      .select('id, google_email, is_active, send_only, created_at')
      .eq('user_id', me.id)
      .eq('is_active', true)
      .maybeSingle();
    if (err) setError(err.message);
    setConnection((data as ConnectionRow | null) ?? null);
    setLoading(false);
  }, [user?.id]);

  useEffect(() => {
    load();
  }, [load]);

  const callFunction = async (name: string, body?: unknown) => {
    const { data: s } = await supabase.auth.getSession();
    if (!s.session) throw new Error('Not authenticated');
    const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${name}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${s.session.access_token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || `${name} failed`);
    return json;
  };

  const handleConnect = async () => {
    setBusy(true);
    setError(null);
    try {
      const { auth_url } = await callFunction('gmail-connect');
      window.location.href = auth_url;
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    if (!connection || !confirm(`Disconnect ${connection.google_email}?`)) return;
    setBusy(true);
    setError(null);
    try {
      await callFunction('gmail-disconnect', { delete_emails: false });
      setNotice(`Disconnected ${connection.google_email}.`);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen" style={{ backgroundColor: '#F8FAFC' }}>
      <div className="max-w-2xl mx-auto px-4 py-8">
        <h1 className="text-2xl font-semibold mb-6" style={{ color: '#002147' }}>
          Gmail
        </h1>

        {error && (
          <div className="mb-4 p-3 rounded text-sm" style={{ border: '1px solid #A27B5C', color: '#002147' }}>
            {error}
          </div>
        )}
        {notice && (
          <div className="mb-4 p-3 rounded text-sm" style={{ border: '1px solid #8FA9C8', color: '#002147' }}>
            {notice}
          </div>
        )}

        <div className="rounded-lg p-6" style={{ backgroundColor: '#FFFFFF', border: '1px solid #8FA9C8' }}>
          {loading ? (
            <p className="text-sm" style={{ color: '#4A6B94' }}>
              Loading…
            </p>
          ) : connection ? (
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-medium" style={{ color: '#002147' }}>
                  {connection.google_email}
                </p>
                <p className="text-sm" style={{ color: '#4A6B94' }}>
                  {connection.send_only ? 'Send only' : 'Full mailbox'} · connected{' '}
                  {new Date(connection.created_at).toLocaleDateString()}
                </p>
              </div>
              <button
                onClick={handleDisconnect}
                disabled={busy}
                className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
                style={{ border: '1px solid #8FA9C8', color: '#002147', backgroundColor: 'transparent' }}
              >
                Disconnect
              </button>
            </div>
          ) : (
            <button
              onClick={handleConnect}
              disabled={busy}
              className="px-4 py-2 rounded text-sm font-medium disabled:opacity-50"
              style={{ backgroundColor: '#002147', color: '#FFFFFF' }}
            >
              {busy ? 'Opening Google…' : 'Connect Gmail (send only)'}
            </button>
          )}
          <p className="mt-4 text-sm" style={{ color: '#4A6B94' }}>
            OVIS can send site submits from your Gmail but can't read your inbox.
          </p>
        </div>
      </div>
    </div>
  );
}
