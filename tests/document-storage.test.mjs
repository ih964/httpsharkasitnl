import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
const temp=await mkdtemp(resolve('.document-storage-test-'));
try {
 await build({stdin:{contents:`export * from './src/lib/documents/storage'; export * as pdf from './src/lib/pdf/storage'; export {state} from '@/integrations/supabase/client';`,resolveDir:process.cwd()},outfile:`${temp}/storage.mjs`,bundle:true,format:'esm',platform:'node',logLevel:'silent',plugins:[{name:'private-storage-fixture',setup(b){b.onResolve({filter:/integrations\/supabase\/client/},()=>({path:'client',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`
 export const state={uploads:[],calls:[],uploadError:null,rpcError:null};
 export const portalSupabase={storage:{from(name){if(name!=='admin-documents')throw Error('wrong bucket');return {async upload(path,file,options){state.uploads.push({path,file,options});return {error:state.uploadError};},async download(path){return {data:new Blob(['content']),error:null}}};}},async rpc(fn,args){state.calls.push({fn,args});return {data:'document-1',error:state.rpcError};}};
 `}));}}]});
 const {saveDocument,downloadDocument,latestVersion,folderPath,state,pdf}=await import(`${temp}/storage.mjs`);
 const type='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
 const created=await saveDocument(new File(['docx'],'Nieuw.docx',{type}),'folder-a',null);
 assert.equal(created.document_versions[0].version,1);assert.equal(created.folder_id,'folder-a');
 assert.equal(state.uploads[0].options.upsert,false);assert.equal(state.calls[0].args.p_expected_version,0);assert.equal(state.calls[0].args.p_mime_type,type);
 const existing={...created,name:'Origineel.docx',folder_id:null,customer_id:'customer-a',document_versions:[{...created.document_versions[0],version:3},{...created.document_versions[0],version:1}]};
 const saved=await saveDocument(new File(['edit'],'Andere-naam.docx',{type}),'folder-b',existing);
 assert.equal(saved.name,'Origineel.docx');assert.equal(saved.folder_id,null);assert.equal(saved.customer_id,'customer-a');assert.equal(latestVersion(saved).version,4);
 assert.equal(state.calls[1].args.p_expected_version,3);assert.equal(state.calls[1].args.p_folder_id,null);assert.equal(state.calls[1].args.p_customer_id,'customer-a');
 assert.notEqual(state.uploads[0].path,state.uploads[1].path);
 assert.equal((await downloadDocument(saved)).type,type);
 state.rpcError={message:'Er is een nieuwere versie.'};
 await assert.rejects(()=>saveDocument(new File(['edit'],'Test.docx',{type}),null,existing),/nieuwere versie/);
 assert.equal(state.calls.length,3,'no automatic retry after version conflict');
 assert.equal(latestVersion(existing).version,3,'failed save must not mutate revision');
 state.rpcError=null;state.uploadError={message:'Upload mislukt'};
 await assert.rejects(()=>saveDocument(new File(['edit'],'Test.docx',{type}),null,existing),/Upload mislukt/);
 assert.equal(state.calls.length,3,'failed upload must not register a revision');
 state.uploadError=null;
 await assert.rejects(()=>saveDocument(new File([],'empty.docx',{type}),null,null),/50 MB/);
 await assert.rejects(()=>saveDocument({size:52428801},null,null),/50 MB/);
 await pdf.saveStoredPdf(new Uint8Array([37,80,68,70]),'PDF',null,null);
 assert.equal(state.calls.at(-1).args.p_mime_type,'application/pdf');
 assert.equal(state.uploads.at(-1).file.name,'PDF.pdf');
 assert.equal(folderPath({id:'a',name:'A',parent_id:'b'},[{id:'b',name:'B',parent_id:'a'}]),'B / A','cyclic folder metadata terminates');
 console.log('PASS: private immutable uploads, MIME types, latest revision, conflict/upload failure without retries, unchanged customer/folder/name, size limits and PDF storage compatibility.');
} finally {await rm(temp,{recursive:true,force:true});}
