/**
 * Arty's QBO vendor, by Id — never matched by name. docs/ARTY_SPLIT_TWO_STEP_PAID.md ("QBO vendor").
 *
 * The Id lives in app_settings key `qbo_arty_vendor` = {"id": "<QBO Vendor.Id>", "name": "Santos Real Estate Partners LLC"}.
 * Every Bill / VendorCredit / BillPayment / JE entity line OVIS writes for Arty uses it. At use time the vendor
 * is read back from QBO by Id and must be active and named exactly "Santos Real Estate Partners LLC"; anything
 * else stops the call before a single QBO entry is written, so a wrong or merged Id can't post to the wrong payee.
 */
import { qbApiRequest, type QBConnection } from './quickbooks.ts';

export const ARTY_VENDOR_SETTING = 'qbo_arty_vendor';
export const ARTY_VENDOR_NAME = 'Santos Real Estate Partners LLC';

export async function resolveArtyVendor(db: any, connection: QBConnection): Promise<{ Id: string; DisplayName: string }> {
  const { data, error } = await db.from('app_settings').select('value').eq('key', ARTY_VENDOR_SETTING).maybeSingle();
  if (error) throw new Error(`Could not read app_settings.${ARTY_VENDOR_SETTING}: ${error.message}`);
  const id = data?.value?.id ? String(data.value.id) : null;
  if (!id) throw new Error(`Arty's QBO vendor Id is not set (app_settings.${ARTY_VENDOR_SETTING}). Nothing was posted to QuickBooks.`);
  const r = await qbApiRequest<{ Vendor: { Id: string; DisplayName: string; Active?: boolean } }>(connection, 'GET', `vendor/${encodeURIComponent(id)}`);
  const v = r?.Vendor;
  if (!v) throw new Error(`QBO vendor ${id} (app_settings.${ARTY_VENDOR_SETTING}) was not found. Nothing was posted to QuickBooks.`);
  if (v.DisplayName !== ARTY_VENDOR_NAME) {
    throw new Error(`QBO vendor ${id} is "${v.DisplayName}", not "${ARTY_VENDOR_NAME}". Fix app_settings.${ARTY_VENDOR_SETTING}. Nothing was posted to QuickBooks.`);
  }
  if (v.Active === false) throw new Error(`QBO vendor ${id} "${v.DisplayName}" is inactive. Nothing was posted to QuickBooks.`);
  return { Id: v.Id, DisplayName: v.DisplayName };
}
