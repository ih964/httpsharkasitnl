import { pdfFilename } from './model';
import { listDocuments, latestVersion, saveDocument, type StoredDocument } from '../documents/storage';
export { latestVersion, folderPath, getDocument as getPdfDocument, downloadDocument as downloadStoredPdf,
  listDocumentFolders as listPdfFolders } from '../documents/storage';
export type { StoredVersion, StoredDocument as StoredPdf, DocumentFolder as PdfFolder } from '../documents/storage';
export async function listPdfDocuments() {
  return (await listDocuments()).filter(d => /\.pdf$/i.test(d.name) || latestVersion(d)?.mime_type === 'application/pdf');
}
export function saveStoredPdf(bytes: Uint8Array, name: string, folderId: string | null, existing: StoredDocument | null) {
  return saveDocument(new File([new Uint8Array(bytes)], pdfFilename(name), { type: 'application/pdf' }), folderId, existing);
}
