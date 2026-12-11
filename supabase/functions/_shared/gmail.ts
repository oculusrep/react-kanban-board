/**
 * Gmail API Shared Utilities
 *
 * Provides Gmail API client functionality for Edge Functions including:
 * - Token refresh handling
 * - Message fetching and parsing
 * - History-based incremental sync
 */

// Types
export interface GmailConnection {
  id: string;
  user_id: string;
  google_email: string;
  access_token: string;
  refresh_token: string;
  token_expires_at: string;
  last_history_id: string | null;
  last_sync_at: string | null;
  is_active: boolean;
}

export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  snippet: string;
  historyId: string;
  internalDate: string;
  payload: {
    partId?: string;
    mimeType: string;
    filename?: string;
    headers: Array<{ name: string; value: string }>;
    body?: { size: number; data?: string };
    parts?: GmailMessagePart[];
  };
  sizeEstimate: number;
}

export interface GmailMessagePart {
  partId: string;
  mimeType: string;
  filename?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { size: number; data?: string; attachmentId?: string };
  parts?: GmailMessagePart[];
}

export interface EmailAttachment {
  attachmentId: string;     // Gmail's attachment ID for fetching content
  filename: string;
  mimeType: string;
  size: number;
}

export interface ParsedEmail {
  messageId: string;        // Message-ID header
  gmailId: string;          // Gmail's internal ID
  threadId: string;
  inReplyTo: string | null;
  references: string | null;
  direction: 'INBOUND' | 'OUTBOUND';
  subject: string;
  bodyText: string;
  bodyHtml: string | null;
  snippet: string;
  senderEmail: string;
  senderName: string | null;
  recipientList: Array<{
    email: string;
    name: string | null;
    type: 'to' | 'cc' | 'bcc';
  }>;
  /** Raw headers tier 1 classifies on. Present in the payload already --
   *  getMessage() requests format='full' -- these were simply never extracted.
   *  Declared on ParsedEmail itself: a misplaced brace had nested it inside
   *  recipientList's element type, so `parsedEmail.tier1Headers` did not
   *  typecheck even though parseGmailMessage has always returned it. Type-only
   *  fix -- runtime behaviour is unchanged. */
  tier1Headers: {
    listUnsubscribe: string | null;
    listId: string | null;
    precedence: string | null;
    autoSubmitted: string | null;
  };
  receivedAt: Date;
  labelIds: string[];
  attachments: EmailAttachment[];
}

export interface TokenRefreshResult {
  access_token: string;
  expires_in: number;
  token_type: string;
  scope?: string;
}

// Constants
const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

/**
 * Refresh an expired access token using the refresh token
 */
export async function refreshAccessToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string
): Promise<TokenRefreshResult> {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to refresh token: ${error}`);
  }

  return await response.json();
}

/**
 * Check if the access token is expired or about to expire (within 5 minutes)
 */
export function isTokenExpired(expiresAt: string | Date): boolean {
  const expirationTime = new Date(expiresAt).getTime();
  const now = Date.now();
  const bufferMs = 5 * 60 * 1000; // 5 minute buffer
  return now >= expirationTime - bufferMs;
}

/**
 * Make an authenticated request to the Gmail API
 */
async function gmailRequest<T>(
  endpoint: string,
  accessToken: string,
  options: RequestInit = {}
): Promise<T> {
  const url = `${GMAIL_API_BASE}${endpoint}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });

  if (!response.ok) {
    const error = await response.text();
    const errorObj = new Error(`Gmail API error (${response.status}): ${error}`);
    (errorObj as any).status = response.status;
    throw errorObj;
  }

  return await response.json();
}

/**
 * List messages using history API (incremental sync)
 * Gets all new messages since last sync, regardless of label
 */
/** A message from the history feed, tagged with the history record it arrived in. */
export interface HistoryMessageRef {
  id: string;
  threadId: string;
  /** id of the history record this message came from; '' for full-sync results. */
  historyId: string;
}

/** Gmail's max page size for history.list. */
const HISTORY_PAGE_SIZE = 500;

/** Safety stop, so one pathological catch-up can't run the function to timeout. */
const MAX_HISTORY_PAGES = 20;

export async function listMessageHistory(
  accessToken: string,
  startHistoryId: string
): Promise<{
  messages: HistoryMessageRef[];
  historyId: string;
  truncated: boolean;
}> {
  // PAGINATION. Before 2026-09-25 this read page 1 only: nextPageToken was
  // declared in the response type and never followed, so anything past the
  // first page was never seen -- while gmail-sync advanced last_history_id to
  // response.historyId regardless, putting those messages permanently behind
  // the watermark. Each message now carries the id of the history record it
  // came from, so the caller can advance the watermark to the last record it
  // actually consumed instead of to the newest one Gmail knows about.
  const messages: HistoryMessageRef[] = [];
  let pageToken: string | undefined;
  let pages = 0;
  let historyId = startHistoryId;
  let truncated = false;

  do {
    const params = new URLSearchParams({
      startHistoryId,
      historyTypes: 'messageAdded',
      maxResults: String(HISTORY_PAGE_SIZE),
    });
    if (pageToken) params.set('pageToken', pageToken);

    // Don't filter by label - get ALL new messages
    const response = await gmailRequest<{
      history?: Array<{
        id: string;
        messagesAdded?: Array<{ message: { id: string; threadId: string } }>;
      }>;
      historyId: string;
      nextPageToken?: string;
    }>(`/users/me/history?${params}`, accessToken);

    if (response.history) {
      for (const historyItem of response.history) {
        if (historyItem.messagesAdded) {
          for (const added of historyItem.messagesAdded) {
            messages.push({ ...added.message, historyId: historyItem.id });
          }
        }
      }
    }

    historyId = response.historyId ?? historyId;
    pageToken = response.nextPageToken;
    pages++;

    if (pageToken && pages >= MAX_HISTORY_PAGES) {
      // Stop fetching, but tell the caller the list is incomplete so it does
      // NOT advance the watermark past what it received.
      truncated = true;
      console.warn(
        `[gmail-sync] history truncated at ${pages} pages ` +
        `(${messages.length} messages) from startHistoryId=${startHistoryId}`
      );
      break;
    }
  } while (pageToken);

  return { messages, historyId, truncated };
}

/**
 * The newest history id whose record was FULLY consumed by this run.
 *
 * A single history record can carry several messages. If the batch limit cut
 * through the middle of one, advancing to that record's id would skip its
 * remaining messages, because history.list returns records AFTER the id it is
 * given. So we walk back to the last record boundary that is entirely behind
 * the cut. Returns null when not even one record was completed, meaning the
 * watermark must not move at all.
 */
export function lastFullyConsumedHistoryId(
  messages: Array<{ historyId: string }>,
  processedCount: number
): string | null {
  if (processedCount <= 0) return null;

  const lastProcessed = messages[processedCount - 1]?.historyId;
  if (!lastProcessed) return null;

  // Is the record that straddles the cut finished, or does it continue?
  const straddles = messages[processedCount]?.historyId === lastProcessed;
  if (!straddles) return lastProcessed;

  for (let i = processedCount - 2; i >= 0; i--) {
    if (messages[i].historyId !== lastProcessed) return messages[i].historyId;
  }
  return null;
}

/** A label change from the history feed. */
export interface LabelHistoryEvent {
  gmailId: string;
  threadId: string;
  labelIds: string[];
  type: 'added' | 'removed';
  historyId: string;
}

/**
 * Label changes since a history id.
 *
 * Separate from listMessageHistory on purpose: it asks for different
 * historyTypes and it runs off its OWN watermark. Sharing last_history_id with
 * message ingestion would let one consumer drag the cursor past events the
 * other has not read -- the same class of bug as the watermark overrun fixed
 * 2026-09-25, and the reason that fix had to land first.
 */
export async function listLabelHistory(
  accessToken: string,
  startHistoryId: string,
): Promise<{ events: LabelHistoryEvent[]; historyId: string; truncated: boolean }> {
  const events: LabelHistoryEvent[] = [];
  let pageToken: string | undefined;
  let pages = 0;
  let historyId = startHistoryId;
  let truncated = false;

  do {
    const params = new URLSearchParams({
      startHistoryId,
      maxResults: String(HISTORY_PAGE_SIZE),
    });
    // Repeated key: the API takes historyTypes more than once, not a CSV.
    params.append('historyTypes', 'labelAdded');
    params.append('historyTypes', 'labelRemoved');
    if (pageToken) params.set('pageToken', pageToken);

    const response = await gmailRequest<{
      history?: Array<{
        id: string;
        labelsAdded?: Array<{ message: { id: string; threadId: string }; labelIds: string[] }>;
        labelsRemoved?: Array<{ message: { id: string; threadId: string }; labelIds: string[] }>;
      }>;
      historyId: string;
      nextPageToken?: string;
    }>(`/users/me/history?${params}`, accessToken);

    for (const item of response.history ?? []) {
      for (const added of item.labelsAdded ?? []) {
        events.push({
          gmailId: added.message.id,
          threadId: added.message.threadId,
          labelIds: added.labelIds ?? [],
          type: 'added',
          historyId: item.id,
        });
      }
      for (const removed of item.labelsRemoved ?? []) {
        events.push({
          gmailId: removed.message.id,
          threadId: removed.message.threadId,
          labelIds: removed.labelIds ?? [],
          type: 'removed',
          historyId: item.id,
        });
      }
    }

    historyId = response.historyId ?? historyId;
    pageToken = response.nextPageToken;
    pages++;
    if (pageToken && pages >= MAX_HISTORY_PAGES) {
      truncated = true;
      console.warn(`[label-watcher] history truncated at ${pages} pages (${events.length} events)`);
      break;
    }
  } while (pageToken);

  return { events, historyId, truncated };
}

/**
 * List recent messages (full sync fallback)
 * Fetches all recent messages without label filtering to capture:
 * - INBOX, SENT
 * - Custom labels like ![MIKE], [Properties], [Prospecting], etc.
 * - Archived emails
 */
export async function listMessages(
  accessToken: string,
  maxResults: number = 50
): Promise<{
  messages: Array<{ id: string; threadId: string }>;
  resultSizeEstimate: number;
}> {
  const params = new URLSearchParams({
    maxResults: maxResults.toString(),
  });

  const response = await gmailRequest<{
    messages?: Array<{ id: string; threadId: string }>;
    resultSizeEstimate?: number;
  }>(`/users/me/messages?${params}`, accessToken);

  return {
    messages: response.messages || [],
    resultSizeEstimate: response.resultSizeEstimate || 0,
  };
}

/**
 * Get a single message with full content
 */
export async function getMessage(
  accessToken: string,
  messageId: string,
  format: 'full' | 'metadata' | 'minimal' = 'full'
): Promise<GmailMessage> {
  return await gmailRequest<GmailMessage>(
    `/users/me/messages/${messageId}?format=${format}`,
    accessToken
  );
}

/**
 * Get the user's email address from their Gmail profile
 */
export async function getGmailProfile(accessToken: string): Promise<{
  emailAddress: string;
  messagesTotal: number;
  threadsTotal: number;
  historyId: string;
}> {
  return await gmailRequest('/users/me/profile', accessToken);
}

/**
 * Extract a header value from Gmail message headers
 */
function getHeader(headers: Array<{ name: string; value: string }>, name: string): string | null {
  const header = headers.find(h => h.name.toLowerCase() === name.toLowerCase());
  return header?.value || null;
}

/**
 * Parse email address from "Name <email@example.com>" format
 * Handles various formats:
 * - "Name <email@domain.com>"
 * - '"Name" <email@domain.com>'
 * - "email@domain.com"
 * - "Company | Location <email@domain.com>"
 */
function parseEmailAddress(raw: string): { email: string; name: string | null } {
  if (!raw) return { email: '', name: null };

  raw = raw.trim();

  // Pattern 1: 'Name <email@domain.com>' or '"Name" <email@domain.com>'
  // The key fix: require the angle brackets to be present for the name<email> format
  const angleMatch = raw.match(/^(?:"?(.+?)"?\s+)?<([^<>]+@[^<>]+)>$/);
  if (angleMatch) {
    return {
      name: angleMatch[1]?.trim() || null,
      email: angleMatch[2].trim().toLowerCase(),
    };
  }

  // Pattern 2: Plain email 'email@domain.com' (no angle brackets, no name)
  const plainMatch = raw.match(/^([^\s<>]+@[^\s<>]+)$/);
  if (plainMatch) {
    return {
      name: null,
      email: plainMatch[1].trim().toLowerCase(),
    };
  }

  // Fallback: try to extract any email-like pattern from malformed input
  const emailMatch = raw.match(/([^\s<>]+@[^\s<>]+)/);
  if (emailMatch) {
    const email = emailMatch[1].toLowerCase();
    // Everything before the email (minus angle brackets and quotes) is the name
    const namePart = raw.substring(0, raw.indexOf(emailMatch[0])).replace(/[<>"]/g, '').trim();
    return {
      name: namePart || null,
      email: email,
    };
  }

  return { email: raw.toLowerCase(), name: null };
}

/**
 * Parse multiple recipients from a header value
 */
function parseRecipients(
  headerValue: string | null,
  type: 'to' | 'cc' | 'bcc'
): Array<{ email: string; name: string | null; type: 'to' | 'cc' | 'bcc' }> {
  if (!headerValue) return [];

  // Split by comma, but be careful of commas inside quotes
  const recipients: Array<{ email: string; name: string | null; type: 'to' | 'cc' | 'bcc' }> = [];
  const parts = headerValue.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);

  for (const part of parts) {
    const { email, name } = parseEmailAddress(part.trim());
    if (email) {
      recipients.push({ email, name, type });
    }
  }

  return recipients;
}

/**
 * Decode base64url encoded content
 */
function decodeBase64Url(data: string): string {
  // Replace URL-safe characters with standard base64
  const base64 = data.replace(/-/g, '+').replace(/_/g, '/');
  // Decode and handle UTF-8
  try {
    return decodeURIComponent(
      atob(base64)
        .split('')
        .map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
  } catch {
    // Fallback for non-UTF8 content
    return atob(base64);
  }
}

/**
 * Extract text body from MIME parts recursively
 */
function extractBodyFromParts(
  parts: GmailMessagePart[] | undefined,
  mimeType: string
): string | null {
  if (!parts) return null;

  for (const part of parts) {
    if (part.mimeType === mimeType && part.body?.data) {
      return decodeBase64Url(part.body.data);
    }
    if (part.parts) {
      const result = extractBodyFromParts(part.parts, mimeType);
      if (result) return result;
    }
  }
  return null;
}

/**
 * Extract attachment metadata from MIME parts recursively
 * Attachments have a filename and an attachmentId in the body
 */
function extractAttachmentsFromParts(
  parts: GmailMessagePart[] | undefined
): EmailAttachment[] {
  if (!parts) return [];

  const attachments: EmailAttachment[] = [];

  for (const part of parts) {
    // Check if this part is an attachment (has filename and attachmentId)
    if (part.filename && part.filename.length > 0 && part.body?.attachmentId) {
      attachments.push({
        attachmentId: part.body.attachmentId,
        filename: part.filename,
        mimeType: part.mimeType,
        size: part.body.size || 0,
      });
    }

    // Recurse into nested parts
    if (part.parts) {
      attachments.push(...extractAttachmentsFromParts(part.parts));
    }
  }

  return attachments;
}

/**
 * Parse a Gmail message into our internal format
 */
export function parseGmailMessage(
  message: GmailMessage,
  userEmail: string
): ParsedEmail {
  const headers = message.payload.headers;

  // Extract headers
  const messageId = getHeader(headers, 'Message-ID') || message.id;
  const subject = getHeader(headers, 'Subject') || '(No Subject)';
  const from = getHeader(headers, 'From') || '';
  const to = getHeader(headers, 'To');
  const cc = getHeader(headers, 'Cc');
  const bcc = getHeader(headers, 'Bcc');
  const inReplyTo = getHeader(headers, 'In-Reply-To');
  const references = getHeader(headers, 'References');
  const dateHeader = getHeader(headers, 'Date');

  // Tier-1 signals. Content-blind: these say "this is a mailing" without
  // anyone reading the mail. See _shared/tier1.ts.
  const tier1Headers = {
    listUnsubscribe: getHeader(headers, 'List-Unsubscribe'),
    listId: getHeader(headers, 'List-Id'),
    precedence: getHeader(headers, 'Precedence'),
    autoSubmitted: getHeader(headers, 'Auto-Submitted'),
  };

  // Parse sender
  const { email: senderEmail, name: senderName } = parseEmailAddress(from);

  // Parse recipients
  const recipientList = [
    ...parseRecipients(to, 'to'),
    ...parseRecipients(cc, 'cc'),
    ...parseRecipients(bcc, 'bcc'),
  ];

  // Determine direction based on sender email and labels
  const isSent = message.labelIds.includes('SENT');
  const senderIsUser = senderEmail.toLowerCase() === userEmail.toLowerCase();
  const direction: 'INBOUND' | 'OUTBOUND' = (isSent || senderIsUser) ? 'OUTBOUND' : 'INBOUND';

  // Extract body content
  let bodyText = '';
  let bodyHtml: string | null = null;

  if (message.payload.body?.data) {
    // Simple message with body directly in payload
    const decoded = decodeBase64Url(message.payload.body.data);
    if (message.payload.mimeType === 'text/html') {
      bodyHtml = decoded;
      // Strip HTML for text version
      bodyText = decoded.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    } else {
      bodyText = decoded;
    }
  } else if (message.payload.parts) {
    // Multipart message
    bodyText = extractBodyFromParts(message.payload.parts, 'text/plain') || '';
    bodyHtml = extractBodyFromParts(message.payload.parts, 'text/html');

    // If no plain text, extract from HTML
    if (!bodyText && bodyHtml) {
      bodyText = bodyHtml.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    }
  }

  // Parse received date
  let receivedAt: Date;
  if (dateHeader) {
    receivedAt = new Date(dateHeader);
  } else {
    // Fallback to internal date (milliseconds since epoch)
    receivedAt = new Date(parseInt(message.internalDate));
  }

  // Extract attachment metadata
  const attachments = extractAttachmentsFromParts(message.payload.parts);

  return {
    messageId,
    gmailId: message.id,
    threadId: message.threadId,
    inReplyTo,
    references,
    direction,
    subject,
    bodyText,
    bodyHtml,
    snippet: message.snippet,
    senderEmail,
    senderName,
    recipientList,
    receivedAt,
    labelIds: message.labelIds,
    attachments,
    tier1Headers,
  };
}

/**
 * Remove a label from a message.
 *
 * Deliberately NOT the mirror of applyLabelToMessage: it resolves the label by
 * name and, if that label does not exist in the mailbox, returns success having
 * done nothing. It never creates a label in order to remove it, and it never
 * touches INBOX -- the caller passes an OVIS label name, and the caller is
 * expected to have checked email_label first, so that only labels OVIS applied
 * can be taken away. A label the owner made by hand has no email_label row and
 * so is never a candidate.
 */
export async function removeLabelFromMessage(
  accessToken: string,
  messageId: string,
  labelName: string,
): Promise<{ success: boolean; error?: string; missing?: boolean }> {
  try {
    const label = await findLabelByName(accessToken, labelName);
    if (!label) {
      // Nothing to remove. Not an error: the end state is what was asked for.
      return { success: true, missing: true };
    }
    await modifyMessageLabels(accessToken, messageId, [], [label.id]);
    return { success: true };
  } catch (error: any) {
    if (error?.status === 403) {
      return { success: false, error: 'Permission denied - gmail.modify scope required' };
    }
    return { success: false, error: error?.message ?? String(error) };
  }
}

/**
 * Sync emails for a connection with proper 404 handling
 */
export async function syncEmailsForConnection(
  connection: GmailConnection,
  accessToken: string
): Promise<{
  messages: HistoryMessageRef[];
  newHistoryId: string;
  isFullSync: boolean;
  /** true when the history feed had more pages than MAX_HISTORY_PAGES. */
  truncated: boolean;
}> {
  // Try incremental sync if we have a history ID
  if (connection.last_history_id) {
    try {
      const historyResult = await listMessageHistory(
        accessToken,
        connection.last_history_id
      );
      return {
        messages: historyResult.messages,
        newHistoryId: historyResult.historyId,
        isFullSync: false,
        truncated: historyResult.truncated,
      };
    } catch (error: any) {
      if (error.status === 404) {
        // History ID expired or invalid - fall through to full sync
        console.log(`History ID expired for ${connection.google_email}, performing full resync`);
      } else {
        throw error;
      }
    }
  }

  // Full sync: fetch recent messages
  const profile = await getGmailProfile(accessToken);
  const messagesResult = await listMessages(accessToken, 50);

  // Full sync is a bootstrap: listMessages returns the newest 50 and the
  // watermark jumps to the profile's historyId by design. Messages older than
  // those 50 are not "missed" here -- they were never in scope for a resync.
  // Left deliberately unchanged; the pagination fix is about the incremental
  // path, where the watermark was outrunning what had been processed.
  return {
    messages: messagesResult.messages.map((m) => ({ ...m, historyId: '' })),
    newHistoryId: profile.historyId,
    isFullSync: true,
    truncated: false,
  };
}

// ============================================================================
// Gmail Label Management
// ============================================================================

export interface GmailLabel {
  id: string;
  name: string;
  type: 'system' | 'user';
  messageListVisibility?: 'show' | 'hide';
  labelListVisibility?: 'labelShow' | 'labelShowIfUnread' | 'labelHide';
}

/**
 * List all labels in the user's Gmail account
 */
export async function listLabels(accessToken: string): Promise<GmailLabel[]> {
  const response = await gmailRequest<{ labels: GmailLabel[] }>(
    '/users/me/labels',
    accessToken
  );
  return response.labels || [];
}

/**
 * Get a specific label by ID
 */
export async function getLabel(accessToken: string, labelId: string): Promise<GmailLabel> {
  return await gmailRequest<GmailLabel>(
    `/users/me/labels/${labelId}`,
    accessToken
  );
}

/**
 * Create a new label
 */
export async function createLabel(
  accessToken: string,
  name: string,
  options?: {
    messageListVisibility?: 'show' | 'hide';
    labelListVisibility?: 'labelShow' | 'labelShowIfUnread' | 'labelHide';
  }
): Promise<GmailLabel> {
  return await gmailRequest<GmailLabel>(
    '/users/me/labels',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        name,
        messageListVisibility: options?.messageListVisibility || 'show',
        labelListVisibility: options?.labelListVisibility || 'labelShow',
      }),
    }
  );
}

/**
 * Find a label by name (case-insensitive)
 * Returns null if not found
 */
export async function findLabelByName(
  accessToken: string,
  labelName: string
): Promise<GmailLabel | null> {
  const labels = await listLabels(accessToken);
  const lowerName = labelName.toLowerCase();
  return labels.find(l => l.name.toLowerCase() === lowerName) || null;
}

/**
 * Get or create a label by name
 * Returns the label ID
 */
export async function getOrCreateLabel(
  accessToken: string,
  labelName: string
): Promise<string> {
  // First, try to find existing label
  const existingLabel = await findLabelByName(accessToken, labelName);
  if (existingLabel) {
    return existingLabel.id;
  }

  // Create new label
  const newLabel = await createLabel(accessToken, labelName);
  return newLabel.id;
}

/**
 * Modify labels on a message (add and/or remove labels)
 * Requires gmail.modify scope
 */
export async function modifyMessageLabels(
  accessToken: string,
  messageId: string,
  addLabelIds?: string[],
  removeLabelIds?: string[]
): Promise<void> {
  await gmailRequest(
    `/users/me/messages/${messageId}/modify`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        addLabelIds: addLabelIds || [],
        removeLabelIds: removeLabelIds || [],
      }),
    }
  );
}

/**
 * Apply a label to a message by label name
 * Creates the label if it doesn't exist
 * Gracefully handles permission errors (missing gmail.modify scope)
 */
export async function applyLabelToMessage(
  accessToken: string,
  messageId: string,
  labelName: string
): Promise<{ success: boolean; error?: string; labelId?: string }> {
  try {
    // Get or create the label
    const labelId = await getOrCreateLabel(accessToken, labelName);

    // Apply it to the message
    await modifyMessageLabels(accessToken, messageId, [labelId]);

    return { success: true, labelId };
  } catch (error: any) {
    // Handle permission errors gracefully
    if (error.status === 403) {
      console.warn(`[Gmail Label] Permission denied - gmail.modify scope may be required: ${error.message}`);
      return {
        success: false,
        error: 'Permission denied - gmail.modify scope required'
      };
    }

    // Handle other errors
    console.error(`[Gmail Label] Error applying label "${labelName}":`, error);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Revoke OAuth tokens (for disconnect)
 */
export async function revokeToken(token: string): Promise<void> {
  const response = await fetch(
    `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`,
    { method: 'POST' }
  );

  if (!response.ok) {
    console.warn('Token revocation failed:', await response.text());
    // Don't throw - token may already be invalid
  }
}

// ============================================================================
// Gmail Send Email
// ============================================================================

export interface SendEmailOptions {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyText?: string;
  bodyHtml?: string;
  replyTo?: string;
  inReplyTo?: string;   // Message-ID for threading
  references?: string;  // Reference chain for threading
  fromName?: string;    // Display name for the sender (e.g., "Mike Minihan")
}

export interface SendEmailResult {
  success: boolean;
  messageId?: string;
  threadId?: string;
  error?: string;
}

/**
 * Encode a string to base64url format (Gmail's required encoding)
 */
function encodeBase64Url(str: string): string {
  // Convert string to UTF-8 bytes, then to base64
  const utf8Bytes = new TextEncoder().encode(str);
  let binary = '';
  for (const byte of utf8Bytes) {
    binary += String.fromCharCode(byte);
  }
  const base64 = btoa(binary);
  // Convert to base64url: replace + with -, / with _, remove padding
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Encode email header value using RFC 2047 base64 encoding
 * This is required for non-ASCII characters (like em-dashes, accented letters, etc.)
 * Format: =?charset?encoding?encoded_text?=
 */
function encodeHeaderValue(value: string): string {
  // Check if the string contains any non-ASCII characters
  const hasNonAscii = /[^\x00-\x7F]/.test(value);

  if (!hasNonAscii) {
    // Pure ASCII - no encoding needed
    return value;
  }

  // Encode using RFC 2047 base64 encoding
  // Format: =?UTF-8?B?base64_encoded_text?=
  const utf8Bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of utf8Bytes) {
    binary += String.fromCharCode(byte);
  }
  const base64 = btoa(binary);

  return `=?UTF-8?B?${base64}?=`;
}

/**
 * Build a MIME message for Gmail API
 */
function buildMimeMessage(
  from: string,
  options: SendEmailOptions
): string {
  const boundary = `boundary_${Date.now()}_${Math.random().toString(36).substring(7)}`;

  // Format the From header with display name if provided
  // Format: "Display Name" <email@example.com>
  let fromHeader: string;
  if (options.fromName) {
    // Encode the display name if it contains non-ASCII characters
    const encodedName = encodeHeaderValue(options.fromName);
    // Wrap in quotes if it's not already RFC 2047 encoded
    if (encodedName.startsWith('=?')) {
      fromHeader = `${encodedName} <${from}>`;
    } else {
      fromHeader = `"${encodedName}" <${from}>`;
    }
  } else {
    fromHeader = from;
  }

  // Build headers
  const headers: string[] = [
    `From: ${fromHeader}`,
    `To: ${options.to.join(', ')}`,
  ];

  if (options.cc && options.cc.length > 0) {
    headers.push(`Cc: ${options.cc.join(', ')}`);
  }

  if (options.bcc && options.bcc.length > 0) {
    headers.push(`Bcc: ${options.bcc.join(', ')}`);
  }

  // Sanitize subject: replace Unicode dashes with ASCII hyphens to prevent encoding issues
  // Unicode en-dash (U+2013), em-dash (U+2014), horizontal bar (U+2015), minus sign (U+2212)
  const sanitizedSubject = options.subject.replace(/[\u2013\u2014\u2015\u2212]/g, '-');
  headers.push(`Subject: ${encodeHeaderValue(sanitizedSubject)}`);

  if (options.replyTo) {
    headers.push(`Reply-To: ${options.replyTo}`);
  }

  // Threading headers for replies
  if (options.inReplyTo) {
    headers.push(`In-Reply-To: ${options.inReplyTo}`);
  }

  if (options.references) {
    headers.push(`References: ${options.references}`);
  }

  headers.push(`MIME-Version: 1.0`);

  let mimeBody: string;

  if (options.bodyHtml && options.bodyText) {
    // Multipart alternative (both text and HTML)
    // Use 7bit encoding which is simpler and works well for UTF-8 content
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    mimeBody = [
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: 7bit',
      '',
      options.bodyText,
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      'Content-Transfer-Encoding: 7bit',
      '',
      options.bodyHtml,
      '',
      `--${boundary}--`,
    ].join('\r\n');
  } else if (options.bodyHtml) {
    // HTML only
    headers.push('Content-Type: text/html; charset="UTF-8"');
    headers.push('Content-Transfer-Encoding: 7bit');
    mimeBody = '\r\n' + options.bodyHtml;
  } else {
    // Plain text only
    headers.push('Content-Type: text/plain; charset="UTF-8"');
    headers.push('Content-Transfer-Encoding: 7bit');
    mimeBody = '\r\n' + (options.bodyText || '');
  }

  return headers.join('\r\n') + '\r\n' + mimeBody;
}

/**
 * Send an email using the Gmail API
 * Requires gmail.send scope
 *
 * @param accessToken - Valid OAuth access token with gmail.send scope
 * @param fromEmail - The sender's email address (must match authenticated user)
 * @param options - Email options (to, subject, body, etc.)
 * @returns Send result with message ID and thread ID on success
 */
export async function sendEmail(
  accessToken: string,
  fromEmail: string,
  options: SendEmailOptions
): Promise<SendEmailResult> {
  try {
    // Validate required fields
    if (!options.to || options.to.length === 0) {
      return { success: false, error: 'At least one recipient is required' };
    }

    if (!options.subject) {
      return { success: false, error: 'Subject is required' };
    }

    if (!options.bodyText && !options.bodyHtml) {
      return { success: false, error: 'Email body (text or HTML) is required' };
    }

    // Build the MIME message
    const mimeMessage = buildMimeMessage(fromEmail, options);

    // Encode to base64url
    const encodedMessage = encodeBase64Url(mimeMessage);

    // Send via Gmail API
    const response = await gmailRequest<{
      id: string;
      threadId: string;
      labelIds: string[];
    }>(
      '/users/me/messages/send',
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          raw: encodedMessage,
        }),
      }
    );

    return {
      success: true,
      messageId: response.id,
      threadId: response.threadId,
    };
  } catch (error: any) {
    console.error('[Gmail Send] Error sending email:', error);

    // Handle specific error cases
    if (error.status === 403) {
      return {
        success: false,
        error: 'Permission denied - gmail.send scope required. User may need to reconnect Gmail.',
      };
    }

    if (error.status === 401) {
      return {
        success: false,
        error: 'Authentication failed - access token may be expired.',
      };
    }

    return {
      success: false,
      error: error.message || 'Failed to send email',
    };
  }
}

/**
 * Current label ids on one message (format=minimal, 5 quota units). Used to
 * CONFIRM a write: a modify that returned 200 is not proof of the end state.
 * Returns null when the message is gone (404).
 * https://developers.google.com/gmail/api/reference/rest/v1/users.messages/get
 */
export async function getMessageLabelIds(
  accessToken: string,
  messageId: string,
): Promise<string[] | null> {
  try {
    const m = await getMessage(accessToken, messageId, 'minimal');
    return m.labelIds ?? [];
  } catch (e: any) {
    if (e?.status === 404) return null;
    throw e;
  }
}

export type AttachmentFetch =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: 'gone' | 'part_not_found' | 'fetch_failed'; detail?: string };

/**
 * Server-side attachment fetch with the connection's token (no user login).
 *
 * The stored gmail_attachment_id is NOT stable across fetches, so the part is
 * re-found by filename + size on a fresh format=full read, then fetched by the
 * id that read returns. Size is matched loosely (Gmail's part size and the
 * stored size_bytes can differ by encoding overhead).
 * https://developers.google.com/gmail/api/reference/rest/v1/users.messages.attachments/get
 * Response: MessagePartBody { attachmentId, size, data } -- data is base64url.
 */
export async function fetchGmailAttachment(
  accessToken: string,
  gmailId: string,
  filename: string,
  sizeBytes: number | null,
): Promise<AttachmentFetch> {
  let msg: GmailMessage;
  try {
    msg = await getMessage(accessToken, gmailId, 'full');
  } catch (e: any) {
    if (e?.status === 404) return { ok: false, reason: 'gone' };
    return { ok: false, reason: 'fetch_failed', detail: e?.message ?? String(e) };
  }

  const parts: GmailMessagePart[] = [];
  const walk = (p?: GmailMessagePart[]) => {
    for (const x of p ?? []) { parts.push(x); walk(x.parts); }
  };
  walk(msg.payload.parts);

  const named = parts.filter((p) => p.filename === filename && p.body?.attachmentId);
  const part = named.length > 1 && sizeBytes != null
    ? named.reduce((a, b) =>
        Math.abs((a.body?.size ?? 0) - sizeBytes) <= Math.abs((b.body?.size ?? 0) - sizeBytes) ? a : b)
    : named[0];
  if (!part?.body?.attachmentId) return { ok: false, reason: 'part_not_found' };

  try {
    const body = await gmailRequest<{ size: number; data?: string }>(
      `/users/me/messages/${gmailId}/attachments/${part.body.attachmentId}`,
      accessToken,
    );
    if (!body.data) return { ok: false, reason: 'fetch_failed', detail: 'empty data' };
    const b64 = body.data.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { ok: true, bytes };
  } catch (e: any) {
    if (e?.status === 404) return { ok: false, reason: 'gone' };
    return { ok: false, reason: 'fetch_failed', detail: e?.message ?? String(e) };
  }
}

/**
 * Create a Gmail DRAFT (never sends). Works with gmail.modify or gmail.compose.
 * https://developers.google.com/gmail/api/reference/rest/v1/users.drafts/create
 */
export async function createDraft(
  accessToken: string,
  fromEmail: string,
  options: SendEmailOptions
): Promise<{ success: boolean; draftId?: string; messageId?: string; threadId?: string; error?: string }> {
  try {
    const raw = encodeBase64Url(buildMimeMessage(fromEmail, options));
    const res = await gmailRequest<{ id: string; message: { id: string; threadId: string } }>(
      '/users/me/drafts',
      accessToken,
      { method: 'POST', body: JSON.stringify({ message: { raw } }) }
    );
    return { success: true, draftId: res.id, messageId: res.message?.id, threadId: res.message?.threadId };
  } catch (error: any) {
    return { success: false, error: error?.message || 'Failed to create draft' };
  }
}
