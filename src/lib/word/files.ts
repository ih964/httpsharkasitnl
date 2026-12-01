import { openHeadlessDocument } from '@docx-editor.dev/core/store';

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const MAX_WORD_BYTES = 50 * 1024 * 1024;
export const isWordDocument = (name: string, mime?: string) => /\.docx$/i.test(name) || mime === DOCX_MIME;
export function wordFilename(name: string) {
  // eslint-disable-next-line no-control-regex -- Control characters are invalid in download filenames.
  const base = name.trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/\.docx$/i, '').slice(0, 230).trim();
  return `${base || 'Document'}.docx`;
}
export async function readWordFile(file: File): Promise<Uint8Array> {
  if (!/\.docx$/i.test(file.name)) throw new Error('Kies een Word-bestand (.docx). Sla een ouder .doc-bestand eerst in Word op als .docx.');
  if (!file.size || file.size > MAX_WORD_BYTES) throw new Error('Kies een niet-leeg Word-bestand van maximaal 50 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Validate the bounded OOXML archive before replacing the user's open document.
  const result = openHeadlessDocument(bytes);
  if (!result.ok) throw new Error('Dit bestand kan niet als Word-document worden geopend. Controleer of het een geldig, niet-versleuteld .docx-bestand is.');
  return bytes;
}
export function wordFile(bytes: ArrayBuffer, name: string) {
  if (!bytes.byteLength || bytes.byteLength > MAX_WORD_BYTES) throw new Error('Het Word-bestand is leeg of groter dan 50 MB.');
  return new File([bytes], wordFilename(name), { type: DOCX_MIME });
}
