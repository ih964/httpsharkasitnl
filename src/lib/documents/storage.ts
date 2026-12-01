import { portalSupabase as db } from '@/integrations/supabase/client';
const MAX_FILE_SIZE = 50 * 1024 * 1024;

export type StoredVersion = { version: number; storage_path: string; size_bytes: number; mime_type: string };
export type StoredDocument = { id: string; name: string; folder_id: string | null; customer_id: string | null; document_versions: StoredVersion[] };
export type DocumentFolder = { id: string; name: string; parent_id: string | null };
export const latestVersion = (doc: StoredDocument) => [...doc.document_versions].sort((a, b) => b.version - a.version)[0];
const bucket = db.storage.from('admin-documents');
function check<T extends { error?: { message: string } | null }>(result: T): T {
  if (result.error) throw new Error(result.error.message);
  return result;
}
export async function listDocuments(): Promise<StoredDocument[]> {
  const rows: StoredDocument[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data } = check(await db.from('documents').select('id,name,folder_id,customer_id,document_versions(version,storage_path,size_bytes,mime_type)').is('deleted_at', null).order('updated_at', { ascending: false }).order('id').range(offset, offset + 499));
    rows.push(...data);
    if (data.length < 500) break;
  }
  return rows;
}
export async function getDocument(id: string): Promise<StoredDocument> {
  return check(await db.from('documents').select('id,name,folder_id,customer_id,document_versions(version,storage_path,size_bytes,mime_type)').eq('id', id).is('deleted_at', null).single()).data;
}
export async function downloadDocument(doc: StoredDocument): Promise<File> {
  const version = latestVersion(doc);
  if (!version) throw new Error('Dit document heeft geen opgeslagen versie.');
  const { data } = check(await bucket.download(version.storage_path));
  return new File([data], doc.name, { type: version.mime_type });
}
export async function listDocumentFolders(): Promise<DocumentFolder[]> {
  const rows: DocumentFolder[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data } = check(await db.from('document_folders').select('id,name,parent_id').order('name').order('id').range(offset, offset + 499));
    rows.push(...data); if (data.length < 500) return rows;
  }
}
export function folderPath(folder: DocumentFolder, folders: DocumentFolder[]) {
  const path = [folder.name], seen = new Set([folder.id]); let parent = folder.parent_id;
  while (parent && !seen.has(parent)) {
    seen.add(parent); const found = folders.find(f => f.id === parent); if (!found) break;
    path.unshift(found.name); parent = found.parent_id;
  }
  return path.join(' / ');
}
export async function saveDocument(file: File, folderId: string | null, existing: StoredDocument | null): Promise<StoredDocument> {
  if (!file.size || file.size > MAX_FILE_SIZE) throw new Error('Bestanden moeten tussen 1 byte en 50 MB groot zijn.');
  const path = `${crypto.randomUUID()}/${crypto.randomUUID()}`;
  check(await bucket.upload(path, file, { contentType: file.type, upsert: false }));
  const version = existing ? latestVersion(existing)?.version || 0 : 0;
  const { data: id } = check(await db.rpc('save_document_version', {
    p_document_id: existing?.id || null, p_name: file.name,
    p_folder_id: existing ? existing.folder_id : folderId, p_customer_id: existing?.customer_id || null,
    p_storage_path: path, p_mime_type: file.type, p_size_bytes: file.size, p_expected_version: version,
  }));
  // Immutable revisions; the RPC rejects stale expected versions. Never retry a lost response automatically.
  return { id, name: existing?.name || file.name, folder_id: existing ? existing.folder_id : folderId,
    customer_id: existing?.customer_id || null,
    document_versions: [{ version: version + 1, storage_path: path, size_bytes: file.size, mime_type: file.type }] };
}
