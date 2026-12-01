import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DocxEditor, useFonts, type DocxEditorRef } from '@docx-editor.dev/react';
import { packagedFonts } from '@docx-editor.dev/fonts';
import { blankDocumentBytes } from '@docx-editor.dev/core/editor';
import { Download, FilePlus2, FileText, FolderOpen, Loader2, Save, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { downloadDocument, folderPath, getDocument, latestVersion, listDocuments, listDocumentFolders, saveDocument, type StoredDocument, type DocumentFolder } from '@/lib/documents/storage';
import { DOCX_MIME, isWordDocument, readWordFile, wordFile, wordFilename } from '@/lib/word/files';
import { wordDutch } from '@/lib/word/dutch';
import '@docx-editor.dev/core/styles/editor.css';
import './word-editor.css';

const fontResolver = packagedFonts();
const discard = () => window.confirm('Je hebt wijzigingen die nog niet zijn opgeslagen of gedownload. Wil je die verlaten?');

export default function AdminWordEditor() {
  const [params, setParams] = useSearchParams();
  const [source, setSource] = useState<{ bytes: Uint8Array; key: number } | null>(null);
  const [name, setName] = useState('Document.docx');
  const [stored, setStored] = useState<StoredDocument | null>(null);
  const [dirty, setDirty] = useState(false), dirtyRef = useRef(false), revision = useRef(0);
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(''), lock = useRef(false);
  const [error, setError] = useState(''), [status, setStatus] = useState('');
  const [picker, setPicker] = useState(false), [documents, setDocuments] = useState<StoredDocument[]>([]), [query, setQuery] = useState('');
  const [pickerError, setPickerError] = useState(''), [pickerLoading, setPickerLoading] = useState(false);
  const [savingDialog, setSavingDialog] = useState(false), [saveMode, setSaveMode] = useState<'version' | 'copy'>('copy');
  const [saveName, setSaveName] = useState(''), [folder, setFolder] = useState(''), [folders, setFolders] = useState<DocumentFolder[]>([]);
  const [folderError, setFolderError] = useState('');
  const [download, setDownload] = useState<{ url: string; name: string } | null>(null), downloadUrl = useRef('');
  const editor = useRef<DocxEditorRef>(null), fileInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true), lastParam = useRef<string | null>(null), subscription = useRef<() => void>();
  const fonts = useFonts(fontResolver);
  dirtyRef.current = dirty;
  const markDirty = () => { revision.current++; dirtyRef.current = true; setDirty(true); setStatus(''); };
  const run = useCallback(async (label: string, fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(label); setError('');
    try { await fn(); } catch (e) {
      const message = e instanceof Error ? e.message : 'De actie is mislukt. Probeer opnieuw.';
      if (mounted.current) { setError(message); toast.error(message); }
    } finally { lock.current = false; if (mounted.current) setBusy(''); }
  }, []);
  const clearDownload = useCallback(() => {
    if (downloadUrl.current) URL.revokeObjectURL(downloadUrl.current);
    downloadUrl.current = ''; setDownload(null);
  }, []);
  const replace = useCallback((bytes: Uint8Array, filename: string, doc: StoredDocument | null) => {
    subscription.current?.(); subscription.current = undefined;
    clearDownload(); setReady(false); setError(''); setSource(s => ({ bytes, key: (s?.key || 0) + 1 }));
    setName(wordFilename(filename)); setStored(doc); setDirty(false); dirtyRef.current = false; revision.current = 0;
    setStatus(doc ? `Versie ${latestVersion(doc)?.version} geopend` : 'Nog niet opgeslagen in Documenten');
    lastParam.current = doc?.id || null;
    setParams(doc ? { document: doc.id } : {}, { replace: true });
  }, [clearDownload, setParams]);
  const openFile = async (file: File) => {
    if (lock.current || (dirtyRef.current && !discard())) return;
    await run('Word-document openen…', async () => {
      const bytes = await readWordFile(file);
      if (mounted.current) replace(bytes, file.name, null);
    });
  };
  const openStored = async (doc: StoredDocument) => {
    if (lock.current || (dirtyRef.current && !discard())) return;
    await run('Word-document ophalen…', async () => {
      if (!isWordDocument(doc.name, latestVersion(doc)?.mime_type)) throw new Error('Dit is geen Word-document (.docx).');
      const file = await downloadDocument(doc);
      const bytes = await readWordFile(new File([file], wordFilename(doc.name), { type: DOCX_MIME }));
      if (mounted.current) { replace(bytes, doc.name, doc); setPicker(false); }
    });
  };
  const newDocument = () => {
    if (lock.current || (dirtyRef.current && !discard())) return;
    replace(blankDocumentBytes(), 'Document.docx', null);
  };
  useEffect(() => {
    mounted.current = true;
    const unload = (e: BeforeUnloadEvent) => { if (dirtyRef.current || lock.current) { e.preventDefault(); e.returnValue = ''; } };
    const navigation = (e: MouseEvent) => {
      const a = (e.target as Element).closest?.('a[href]') as HTMLAnchorElement | null;
      if (a && !a.download && a.target !== '_blank' && a.href !== window.location.href && (lock.current || (dirtyRef.current && !discard()))) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('beforeunload', unload); document.addEventListener('click', navigation, true);
    return () => { mounted.current = false; subscription.current?.(); if (downloadUrl.current) URL.revokeObjectURL(downloadUrl.current); window.removeEventListener('beforeunload', unload); document.removeEventListener('click', navigation, true); };
  }, []);
  const documentId = params.get('document');
  useEffect(() => {
    if (!documentId || documentId === lastParam.current) return;
    lastParam.current = documentId;
    void run('Word-document ophalen…', async () => {
      const doc = await getDocument(documentId);
      if (!isWordDocument(doc.name, latestVersion(doc)?.mime_type)) throw new Error('Dit is geen Word-document (.docx).');
      const file = await downloadDocument(doc);
      const bytes = await readWordFile(new File([file], wordFilename(doc.name), { type: DOCX_MIME }));
      if (mounted.current) replace(bytes, doc.name, doc);
    });
  }, [documentId, replace, run]);
  const loadPicker = async () => {
    setPicker(true); setPickerLoading(true); setPickerError('');
    try { setDocuments((await listDocuments()).filter(d => isWordDocument(d.name, latestVersion(d)?.mime_type))); }
    catch (e) { setPickerError(e instanceof Error ? e.message : 'Documenten konden niet worden geladen.'); }
    finally { setPickerLoading(false); }
  };
  const showSave = () => {
    if (!ready || lock.current) return;
    setSaveName(name); setSaveMode(stored ? 'version' : 'copy'); setFolder(stored?.folder_id || '');
    setSavingDialog(true); setFolderError('');
    void listDocumentFolders().then(setFolders).catch(() => setFolderError('Mappen konden niet worden geladen. Probeer het opslaanvenster opnieuw te openen.'));
  };
  const serialize = async () => {
    const result = await editor.current?.save();
    if (!result) throw new Error('Het document is nog niet klaar om op te slaan.');
    return result;
  };
  const downloadWord = () => run('Word-bestand maken…', async () => {
    const captured = revision.current;
    const file = wordFile(await serialize(), name);
    clearDownload(); const url = URL.createObjectURL(file); downloadUrl.current = url; setDownload({ url, name: file.name });
    const a = document.createElement('a'); a.href = url; a.download = file.name; a.click();
    if (captured === revision.current) { dirtyRef.current = false; setDirty(false); }
    setStatus('Download klaar · niet automatisch opgeslagen in Documenten');
  });
  const save = () => run('Nieuwe versie opslaan…', async () => {
    const captured = revision.current;
    const existing = saveMode === 'version' ? stored : null;
    const file = wordFile(await serialize(), existing?.name || saveName);
    const result = await saveDocument(file, folder || null, existing);
    setStored(result); setName(result.name); setSavingDialog(false);
    lastParam.current = result.id; setParams({ document: result.id }, { replace: true });
    if (captured === revision.current) { dirtyRef.current = false; setDirty(false); }
    setStatus(`Versie ${latestVersion(result).version} opgeslagen in Documenten`); toast.success('Word-document opgeslagen');
  });
  const handleReady = useCallback<NonNullable<React.ComponentProps<typeof DocxEditor>['onReady']>>(instance => {
    subscription.current?.();
    const update = () => {
      const snapshot = instance.snapshot();
      setReady(!snapshot.isLoading && !snapshot.isOpening && !snapshot.parseError);
    };
    const offSelection = instance.on('selectionChange', update);
    const offChange = instance.on('change', update);
    subscription.current = () => { offSelection(); offChange(); };
    update();
  }, []);

  return <div className="word-workspace space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div><h1 className="text-3xl font-bold tracking-tight">Word-editor</h1><p className="mt-1 text-muted-foreground">Bewerk Word-documenten en bewaar ze als .docx.</p></div>
      <Button variant="outline" asChild><Link to="/admin/documenten"><FolderOpen className="mr-2 h-4 w-4"/>Documenten</Link></Button>
    </header>
    <div className="flex flex-wrap gap-2" aria-label="Documentacties">
      <Button variant="outline" disabled={!!busy} onClick={newDocument}><FilePlus2 className="mr-2 h-4 w-4"/>Nieuw document</Button>
      <Button variant="outline" disabled={!!busy} onClick={() => fileInput.current?.click()}><Upload className="mr-2 h-4 w-4"/>Word openen</Button>
      <Button variant="outline" disabled={!!busy} onClick={() => void loadPicker()}><FolderOpen className="mr-2 h-4 w-4"/>Uit Documenten</Button>
      <div className="flex-1"/>
      <Button variant="outline" disabled={!ready || !!busy} onClick={() => void downloadWord()}><Download className="mr-2 h-4 w-4"/>Download .docx</Button>
      <Button disabled={!ready || !!busy} onClick={showSave}><Save className="mr-2 h-4 w-4"/>Opslaan in Documenten</Button>
    </div>
    <input ref={fileInput} className="hidden" type="file" accept={`.docx,${DOCX_MIME}`} aria-label="Word-bestand openen" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void openFile(f); }}/>
    {busy && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin"/>{busy}</p>}
    {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
    {source ? <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm" role="status"><span>{dirty ? 'Niet-opgeslagen wijzigingen' : status}</span>{download && <a className="text-primary underline" href={download.url} download={download.name}>Download opnieuw</a>}</div>
      <div className="word-editor-frame rounded-xl border overflow-hidden" aria-label="Word-document bewerken">
        <DocxEditor key={source.key} ref={editor} document={source.bytes} fonts={fonts} title={name} locale="nl-NL" i18n={wordDutch} colorMode="light" mode={busy ? 'view' : 'edit'}
          onTitleChange={v => { setName(v.slice(0, 240)); markDirty(); }} onReady={handleReady}
          onChange={change => { if (!change.source) markDirty(); }} onSave={showSave} onOpen={() => fileInput.current?.click()}
          loadingIndicator={<p role="status" className="p-6">Word-document laden…</p>}
          menu={{ reportIssue: false, children: <DocxEditor.Menu.File><DocxEditor.Menu.ExportMarkdown hidden/><DocxEditor.Menu.ExportPdf hidden/><DocxEditor.Menu.Print hidden/></DocxEditor.Menu.File> }}/>
      </div>
      <p className="text-sm text-muted-foreground">Controleer de opmaak na het openen. Bij ontbrekende lettertypen of complexe Word-onderdelen kan de weergave afwijken. Het oorspronkelijke bestand blijft als eerdere versie bewaard.</p>
    </> : <section className="rounded-xl border-2 border-dashed bg-muted/20 px-6 py-16 text-center" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void openFile(f); }}>
      <FileText className="mx-auto h-12 w-12 text-primary mb-4"/><h2 className="text-xl font-semibold">Je Word-document, direct bewerkbaar</h2>
      <p className="mx-auto mt-3 max-w-xl text-muted-foreground">Open een .docx of begin met een leeg document. Pas tekst, lettertypen, uitlijning, lijsten, tabellen en afbeeldingen aan.</p>
      <div className="mt-6 flex justify-center flex-wrap gap-3"><Button disabled={!!busy} onClick={() => fileInput.current?.click()}>Word-bestand kiezen</Button><Button disabled={!!busy} variant="outline" onClick={newDocument}>Leeg document</Button></div>
      <p className="text-sm text-muted-foreground mt-5">Sleep hier een .docx van maximaal 50 MB. Oudere .doc-bestanden eerst omzetten naar .docx.</p>
    </section>}
    <Dialog open={picker} onOpenChange={v => { if (!busy) setPicker(v); }}><DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>Word-document openen</DialogTitle><DialogDescription>Kies een opgeslagen Word-document. Je opent de nieuwste versie.</DialogDescription></DialogHeader>
      <Input aria-label="Word-document zoeken" placeholder="Zoeken op bestandsnaam…" value={query} onChange={e => setQuery(e.target.value)}/>
      {pickerLoading ? <p role="status">Documenten laden…</p> : pickerError ? <div role="alert"><p>{pickerError}</p><Button variant="outline" onClick={() => void loadPicker()}>Opnieuw proberen</Button></div> : <div className="max-h-80 overflow-y-auto space-y-2">{documents.filter(d => d.name.toLowerCase().includes(query.toLowerCase())).map(d => <button key={d.id} disabled={!!busy} className="w-full rounded-lg border p-3 text-left hover:bg-muted/50" onClick={() => void openStored(d)}><span className="block font-medium break-all">{d.name}</span><span className="text-sm text-muted-foreground">Versie {latestVersion(d)?.version}</span></button>)}{!documents.filter(d => d.name.toLowerCase().includes(query.toLowerCase())).length && <p className="py-8 text-center text-muted-foreground">Geen Word-documenten gevonden.</p>}</div>}
    </DialogContent></Dialog>
    <Dialog open={savingDialog} onOpenChange={v => { if (!busy) setSavingDialog(v); }}><DialogContent><DialogHeader><DialogTitle>Word-document opslaan</DialogTitle><DialogDescription>Bewaar je wijzigingen in de privéopslag van Harkas IT. Eerdere versies blijven beschikbaar.</DialogDescription></DialogHeader>
      {stored && <><Label htmlFor="word-save-mode">Opslaan als</Label><select id="word-save-mode" className="word-select" disabled={!!busy} value={saveMode} onChange={e => setSaveMode(e.target.value as 'version' | 'copy')}><option value="version">Nieuwe versie van {stored.name}</option><option value="copy">Nieuw document (kopie)</option></select></>}
      {saveMode === 'copy' && <><Label htmlFor="word-name">Bestandsnaam</Label><Input id="word-name" disabled={!!busy} value={saveName} maxLength={240} onChange={e => setSaveName(e.target.value)}/><Label htmlFor="word-folder">Map</Label><select id="word-folder" className="word-select" disabled={!!busy || !!folderError} value={folder} onChange={e => setFolder(e.target.value)}><option value="">Geen map</option>{folders.map(f => <option key={f.id} value={f.id}>{folderPath(f, folders)}</option>)}</select>{folderError && <p role="alert" className="text-sm text-destructive">{folderError}</p>}</>}
      {saveMode === 'version' && <p className="text-sm text-muted-foreground">Naam, map en klantkoppeling blijven behouden. Kies ‘Nieuw document’ om een andere naam te gebruiken.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button disabled={!!busy || (saveMode === 'copy' && (!saveName.trim() || !!folderError))} onClick={() => void save()}>{busy || 'Opslaan'}</Button>
    </DialogContent></Dialog>
  </div>;
}
