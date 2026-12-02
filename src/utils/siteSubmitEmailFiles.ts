/**
 * Dropbox files offered in the site submit email composer.
 *
 * Four groups: Property, Unit, Site Submit and Deal. Property and Unit files are offered
 * pre-selected, so their shared links are created up front (unchanged behaviour). Site
 * Submit and Deal files start unselected, and a deal folder routinely holds LOIs and lease
 * drafts, so their shared links are NOT created here — creating a Dropbox shared link
 * publishes the file to anyone with the URL. The composer creates the link only when the
 * user ticks the file (see `ensureSharedLink`).
 */
import { supabase } from '../lib/supabaseClient';
import DropboxService, { DropboxFile } from '../services/dropboxService';
import type { PropertyUnitFile } from './siteSubmitEmailTemplate';

export interface SiteSubmitEmailFileGroups {
  propertyFiles: PropertyUnitFile[];
  propertyUnitFiles: PropertyUnitFile[];
  siteSubmitFiles: PropertyUnitFile[];
  dealFiles: PropertyUnitFile[];
}

type EntityType = 'property' | 'property_unit' | 'site_submit' | 'deal';

async function folderPathFor(entityType: EntityType, entityId: string): Promise<string | null> {
  const { data } = await supabase
    .from('dropbox_mapping')
    .select('dropbox_folder_path')
    .eq('entity_type', entityType)
    .eq('entity_id', entityId)
    .maybeSingle();
  return data?.dropbox_folder_path ?? null;
}

/** Name shown in the picker: the path inside the entity folder, so nested files are recognisable. */
function displayName(file: DropboxFile, folderPath: string): string {
  const prefix = folderPath.replace(/\/+$/, '').toLowerCase() + '/';
  return file.path.toLowerCase().startsWith(prefix) ? file.path.slice(prefix.length) : file.name;
}

async function listFiles(
  dropbox: DropboxService,
  entityType: EntityType,
  entityId: string,
  withLinks: boolean,
): Promise<PropertyUnitFile[]> {
  try {
    const folderPath = await folderPathFor(entityType, entityId);
    if (!folderPath) return [];
    const files = (await dropbox.listFolderContents(folderPath)).filter(f => f.type === 'file');

    const results = await Promise.all(files.map(async (file): Promise<PropertyUnitFile | null> => {
      const base = { name: file.name, path: file.path, label: displayName(file, folderPath) };
      if (!withLinks) return { ...base, sharedLink: '' };
      try {
        return { ...base, sharedLink: await dropbox.getSharedLink(file.path) };
      } catch (error) {
        console.error(`Failed to get shared link for ${file.name}:`, error);
        return null;
      }
    }));
    return results.filter((f): f is PropertyUnitFile => f !== null);
  } catch (error) {
    console.error(`Error fetching ${entityType} files:`, error);
    return [];
  }
}

/** Deals tied to this site submit, through either side of the link. */
async function dealIdsFor(siteSubmit: { id: string; deal_id?: string | null }): Promise<string[]> {
  const ids = new Set<string>();
  if (siteSubmit.deal_id) ids.add(siteSubmit.deal_id);
  const { data } = await supabase.from('deal').select('id').eq('site_submit_id', siteSubmit.id);
  (data || []).forEach((d: { id: string }) => ids.add(d.id));
  return [...ids];
}

export async function loadSiteSubmitEmailFiles(siteSubmit: {
  id: string;
  property_id?: string | null;
  property_unit_id?: string | null;
  deal_id?: string | null;
}): Promise<SiteSubmitEmailFileGroups> {
  const dropbox = new DropboxService();
  const dealIds = await dealIdsFor(siteSubmit).catch(() => [] as string[]);

  const [propertyFiles, propertyUnitFiles, siteSubmitFiles, dealFileLists] = await Promise.all([
    siteSubmit.property_id ? listFiles(dropbox, 'property', siteSubmit.property_id, true) : [],
    siteSubmit.property_unit_id ? listFiles(dropbox, 'property_unit', siteSubmit.property_unit_id, true) : [],
    listFiles(dropbox, 'site_submit', siteSubmit.id, false),
    Promise.all(dealIds.map(id => listFiles(dropbox, 'deal', id, false))),
  ]);

  return { propertyFiles, propertyUnitFiles, siteSubmitFiles, dealFiles: dealFileLists.flat() };
}

/** Creates (or reuses) the Dropbox shared link for a file the user just selected. */
export async function ensureSharedLink(file: PropertyUnitFile): Promise<string> {
  if (file.sharedLink) return file.sharedLink;
  if (!file.path) throw new Error(`No Dropbox path for ${file.name}`);
  return new DropboxService().getSharedLink(file.path);
}
