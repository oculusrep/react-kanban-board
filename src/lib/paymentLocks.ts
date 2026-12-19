/**
 * Database guards on payments and splits (migration 20261219010859) refuse deleting or
 * regenerating anything that is paid, received or disbursed, with a plain-language reason
 * prefixed SPLITS_LOCKED: / PAYMENT_LOCKED:. Supabase errors are plain objects, not Error
 * instances, so read .message directly.
 */
export function paymentLockMessage(err: unknown): string | null {
  const msg = (err as { message?: unknown } | null)?.message;
  if (typeof msg !== 'string') return null;
  const m = msg.match(/(?:SPLITS_LOCKED|PAYMENT_LOCKED):\s*(.*)$/s);
  return m ? m[1] : null;
}
