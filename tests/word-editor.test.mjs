import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { createServerAutomationHost } from '@docx-editor.dev/core/automation';

// A neutral fixture, including content that a lossy DOCX→HTML conversion would drop.
const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const entries = {
  '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${['document','styles','header1','footer1'].map(n => `<Override PartName="/word/${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${n === 'document' ? 'document.main' : n.replace('1','') }+xml"/>`).join('')}</Types>`,
  '_rels/.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`,
  'word/_rels/document.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[['styles','styles.xml'],['header','header1.xml'],['footer','footer1.xml'],['image','media/image1.png']].map(([type,target],i) => `<Relationship Id="rId${i+1}" Type="${rel}/${type}" Target="${target}"/>`).join('')}</Relationships>`,
  'word/styles.xml': `<w:styles xmlns:w="${w}"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="24"/></w:rPr></w:style></w:styles>`,
  'word/header1.xml': `<w:hdr xmlns:w="${w}"><w:p><w:r><w:t>Harkas testkop</w:t></w:r></w:p></w:hdr>`,
  'word/footer1.xml': `<w:ftr xmlns:w="${w}"><w:p><w:r><w:t>Testvoettekst</w:t></w:r></w:p></w:ftr>`,
  'customXml/item1.xml': '<fixture><keep>unbekende metadata blijft behouden</keep></fixture>',
  'word/document.xml': `<w:document xmlns:w="${w}" xmlns:r="${rel}"><w:body><w:p><w:r><w:rPr><w:b/><w:color w:val="123456"/></w:rPr><w:t>Voorbeeld maart</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve"> café €</w:t></w:r></w:p><w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="2500"/></w:tblGrid><w:tr><w:tc><w:tcPr/><w:p><w:r><w:t>Tabelinhoud</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="914400" cy="914400"/><wp:docPr id="1" name="Testafbeelding"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="Testafbeelding"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId4"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p><w:sectPr><w:headerReference w:type="default" r:id="rId2"/><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`,
};
const packed = Object.fromEntries(Object.entries(entries).map(([k,v])=>[k,strToU8(v)]));
packed['word/media/image1.png'] = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'));
const bytes = zipSync(packed), original = bytes.slice();
const temp = await mkdtemp(resolve('.word-editor-test-'));
try {
  await build({ entryPoints:['src/lib/word/files.ts'], outfile:`${temp}/files.mjs`, bundle:true, platform:'node', format:'esm', packages:'external', logLevel:'silent' });
  const {readWordFile, wordFile, wordFilename, MAX_WORD_BYTES, DOCX_MIME} = await import(`${temp}/files.mjs`);
  assert.deepEqual(await readWordFile(new File([bytes],'test.docx')), bytes);
  for (const [file,pattern] of [[new File([bytes],'oud.doc'),/ouder/], [new File([],'leeg.docx'),/niet-leeg/], [new File(['invalid'],'fout.docx'),/geldig/], [new File([zipSync({'foo.xml':strToU8('<a/>')})],'geen-word.docx'),/geldig/]]) await assert.rejects(()=>readWordFile(file),pattern);
  await assert.rejects(()=>readWordFile({name:'groot.docx',size:MAX_WORD_BYTES+1}),/50 MB/);
  assert.equal(wordFilename('a/b: test.DOCX'), 'a-b- test.docx');
  assert.equal(wordFile(bytes.buffer,'Test').type,DOCX_MIME);
  const opened=createServerAutomationHost(bytes); assert(opened.ok);
  const {host}=opened;
  const q = op => { const r=host.execute({operations:[op]}); assert(r.ok,JSON.stringify(r)); return r.results[0].value; };
  const doc=q({op:'getDocument'}).handle;
  const body=q({op:'getBody',document:doc}).handle;
  const paragraphs=q({op:'getParagraphs',body}).handles;
  assert(paragraphs.length>=3);
  q({op:'insertText',at:{paragraph:paragraphs[0],at:'end'},text:' — februari 2026'});
  q({op:'setFont',span:{paragraph:paragraphs[1]},font:{bold:true,size:16,color:'#2468AC'}});
  const saved=host.save(); assert(saved.ok); host.dispose();
  const output=unzipSync(saved.bytes);
  for (const part of ['word/header1.xml','word/footer1.xml','word/styles.xml','word/media/image1.png','customXml/item1.xml','word/_rels/document.xml.rels']) {
    const canonical = xml => execFileSync('python3',['-c','import sys, xml.etree.ElementTree as ET; print(ET.canonicalize(sys.stdin.read()))'],{input:xml,encoding:'utf8'});
    if(part.endsWith('.xml') || part.endsWith('.rels')) assert.equal(canonical(output[part]),canonical(packed[part]),`${part} must be semantically preserved`);
    else assert.deepEqual(output[part],packed[part],`${part} must be byte-preserved`);
  }
  const xml=strFromU8(output['word/document.xml']);
  for(const text of ['Voorbeeld maart','café €','februari 2026','Tabelinhoud','123456','2468AC','w:val="32"','r:embed="rId4"','w:pgSz','w:headerReference']) assert(xml.includes(text),text);
  const reopened=createServerAutomationHost(await readWordFile(wordFile(saved.bytes.buffer,'Bewerkt'))); assert(reopened.ok);
  const rd=reopened.host.execute({operations:[{op:'getDocument'}]}).results[0].value.handle;
  const rb=reopened.host.execute({operations:[{op:'getBody',document:rd}]}).results[0].value.handle;
  const txt=reopened.host.execute({operations:[{op:'getText',target:rb}]}).results[0].value;
  assert(JSON.stringify(txt).includes('februari 2026')); assert(JSON.stringify(txt).includes('Tabelinhoud')); reopened.host.dispose();
  assert.deepEqual(bytes,original,'editing must not mutate source bytes');
  if(process.env.WORD_FIXTURE_PATH) await writeFile(process.env.WORD_FIXTURE_PATH,bytes);
  console.log('PASS: DOCX edit/format/save/reopen, Unicode, tables, original run formatting, header/footer/styles/images/custom XML preservation, source immutability, invalid/legacy/empty/oversized imports.');
} finally { await rm(temp,{recursive:true,force:true}); }
