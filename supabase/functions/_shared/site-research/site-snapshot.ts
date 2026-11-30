/**
 * The frozen site snapshot (research_thread.pinned_context) and the Starbucks account-family gate.
 *
 * Shared by ovis-site-research (create_thread freezes this onto the thread, and the worker hands it to
 * the model) and ovis-mcp (get_site_submit returns it, and the site-scoped tools read their coordinate
 * and demographics from it). One builder, so the MCP tools see exactly what the model sees.
 */

import { buildDemographics, dataQualityFor } from './snapshot.ts';

// Gates research to the Starbucks account family: the Starbucks client itself OR any
// client whose parent_id is Starbucks (child accounts like "Starbucks - JW (Coastal GA)").
// Mirrors ovis-research-trigger and SiteSubmitSidebar.tsx.
export const STARBUCKS_CLIENT_ID = '39933b5b-3e8c-438d-be2f-e48cd9228c00';

// deno-lint-ignore no-explicit-any
type Service = { from: (t: string) => any };

export function isStarbucksFamily(clientId: string | null, parentId: string | null): boolean {
  return clientId === STARBUCKS_CLIENT_ID || parentId === STARBUCKS_CLIENT_ID;
}

/** Loads the client row and enforces the account-family gate. Throws with .status 400 / 403. */
export async function assertStarbucksFamily(service: Service, clientId: string | null): Promise<void> {
  if (!clientId) {
    throw Object.assign(new Error('site submit has no client'), { status: 400 });
  }
  const { data, error } = await service
    .from('client')
    .select('id, parent_id')
    .eq('id', clientId)
    .maybeSingle();
  if (error) throw new Error(`client lookup failed: ${error.message}`);
  const row = data as { id: string; parent_id: string | null } | null;
  if (!row || !isStarbucksFamily(row.id, row.parent_id)) {
    throw Object.assign(new Error('site research is limited to the Starbucks account family'), {
      status: 403,
    });
  }
}

// ---------------------------------------------------------------------------
// Coordinate resolution — REQUIRED precedence.
// ---------------------------------------------------------------------------
// Verified always beats unverified, regardless of which table it lives on:
//   site_submit.verified -> property.verified -> site_submit.sf_property -> property.lat
// A tier only counts when BOTH lat and lng are present; a half-populated tier
// falls through rather than pairing a latitude with the next tier's longitude.
//
// There is deliberately no address-string fallback. Mailing address and
// governing jurisdiction diverge — Johnson Ferry/Shallowford is a Marietta
// mailing address in unincorporated Cobb, with a Roswell-ZIP Publix across the
// intersection. A geocoded mailing address would quietly put the analysis in
// the wrong jurisdiction.
export type Coordinate = { latitude: number; longitude: number; coordinate_source: string };

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function resolveCoordinate(
  siteSubmit: Record<string, unknown>,
  property: Record<string, unknown> | null,
): Coordinate | null {
  const tiers: Array<[string, unknown, unknown]> = [
    ['site_submit.verified', siteSubmit.verified_latitude, siteSubmit.verified_longitude],
    ['property.verified', property?.verified_latitude, property?.verified_longitude],
    ['site_submit.sf_property', siteSubmit.sf_property_latitude, siteSubmit.sf_property_longitude],
    ['property.latitude', property?.latitude, property?.longitude],
  ];
  for (const [source, rawLat, rawLng] of tiers) {
    const latitude = num(rawLat);
    const longitude = num(rawLng);
    if (latitude !== null && longitude !== null) {
      return { latitude, longitude, coordinate_source: source };
    }
  }
  return null;
}

// Esri demographics live in TWO places: site_submit.client_demographics (custom rings and drive
// times pulled from the sidebar) and the property's Esri columns. Both are read here; see
// buildDemographics for precedence. trade_area lives on the property.
//
// The submit_stage embed MUST carry the !site_submit_submit_stage_id_fkey
// constraint hint. site_submit has two IDENTICAL foreign keys on
// submit_stage_id (fk_site_submit_stage_id and site_submit_submit_stage_id_fkey),
// so PostgREST refuses to pick one: "Could not embed because more than one
// relationship was found for 'site_submit' and 'submit_stage_id'". The usual
// column-name form (submit_stage:submit_stage_id) does NOT disambiguate —
// both constraints sit on that same column, so only the constraint name works.
// Every other site_submit query in the codebase carries this same hint.
// property_id has a single FK and needs no hint.
const SNAPSHOT_SELECT = `
  id, site_submit_name, client_id, notes, competitor_data, client_demographics,
  verified_latitude, verified_longitude,
  sf_property_latitude, sf_property_longitude,
  submit_stage!site_submit_submit_stage_id_fkey ( name ),
  property:property_id (
    id, address, city, state, zip, trade_area,
    latitude, longitude, verified_latitude, verified_longitude,
    pop_1_mile, pop_3_mile, pop_5_mile, pop_10min_drive,
    households_1_mile, households_3_mile, households_5_mile, households_10min_drive,
    hh_income_median_1_mile, hh_income_median_3_mile, hh_income_median_5_mile, hh_income_median_10min_drive,
    hh_income_avg_1_mile, hh_income_avg_3_mile, hh_income_avg_5_mile, hh_income_avg_10min_drive,
    daytime_pop_1_mile, daytime_pop_3_mile, daytime_pop_5_mile, daytime_pop_10min_drive,
    median_age_1_mile, median_age_3_mile, median_age_5_mile, median_age_10min_drive,
    employees_1_mile, employees_3_mile, employees_5_mile, employees_10min_drive,
    tapestry_segment_code, tapestry_segment_name, tapestry_lifemodes,
    esri_enriched_at, esri_enriched_latitude, esri_enriched_longitude
  )
`;

export interface SiteSnapshot {
  siteSubmitId: string;
  siteSubmitName: string | null;
  clientId: string | null;
  /** null when no tier has both lat and lng: callers refuse rather than guess. */
  coordinate: Coordinate | null;
  /** The thread's pinned_context; null exactly when coordinate is null. */
  pinnedContext: Record<string, unknown> | null;
}

/**
 * Reads a site submit and builds its snapshot. Returns null when the site submit does not exist.
 * Does NOT apply the account-family gate: callers do, in the order their responses need.
 */
export async function loadSiteSnapshot(service: Service, siteSubmitId: string): Promise<SiteSnapshot | null> {
  const { data: ssData, error: ssErr } = await service
    .from('site_submit')
    .select(SNAPSHOT_SELECT)
    .eq('id', siteSubmitId)
    .maybeSingle();
  if (ssErr) throw new Error(`site_submit lookup failed: ${ssErr.message}`);
  if (!ssData) return null;

  const ss = ssData as Record<string, unknown>;
  const property = (ss.property ?? null) as Record<string, unknown> | null;
  const clientId = (ss.client_id as string | null) ?? null;
  const coordinate = resolveCoordinate(ss, property);
  const base = {
    siteSubmitId,
    siteSubmitName: (ss.site_submit_name as string | null) ?? null,
    clientId,
    coordinate,
  };
  if (!coordinate) return { ...base, pinnedContext: null };

  const stage = (ss.submit_stage ?? null) as { name?: string | null } | null;

  // Demographics: site_submit.client_demographics first, the property's Esri columns as fallback
  // (the sidebar's order), carried on the rings that actually exist. The property block no longer
  // repeats Esri columns, so a null property field can't contradict site-submit demographics.
  const demographics = buildDemographics(ss.client_demographics ?? null, property, coordinate);

  const pinnedContext: Record<string, unknown> = {
    site: {
      latitude: coordinate.latitude,
      longitude: coordinate.longitude,
      coordinate_source: coordinate.coordinate_source,
      site_submit_name: ss.site_submit_name ?? null,
      client: 'Starbucks',
      submit_stage: stage?.name ?? null,
      notes: ss.notes ?? null,
      competitor_data: ss.competitor_data ?? null,
    },
    property: property
      ? {
          address: property.address ?? null,
          city: property.city ?? null,
          state: property.state ?? null,
          zip: property.zip ?? null,
          trade_area: property.trade_area ?? null,
        }
      : null,
    demographics,
  };
  // Computed from the demographics block, so the prompt can state the data gap or incomplete rings.
  pinnedContext.data_quality = dataQualityFor(pinnedContext);

  return { ...base, pinnedContext };
}
