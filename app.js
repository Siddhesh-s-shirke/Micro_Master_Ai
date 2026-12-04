(() => {
const $ = id => document.getElementById(id);
const state = { sourceBytes:null, sourceDoc:null, sourcePdfJs:null, outputBytes:null, previewPdf:null, currentPreview:0, outputUrl:null, pageCount:0, placements:null, selectedCell:null, editorRows:0, editorCols:0, editorN:0, rotations:{}, history:[], future:[] };
const PAPER = {
 A4:[595.28,841.89], A3:[841.89,1190.55], A5:[419.53,595.28],
 Letter:[612,792], Legal:[612,1008]
};
if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc =
 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

function say(message,kind='') { $('status').textContent=message; $('status').className='status '+kind; }
const DRAFT_DB='MicroMasterAIDrafts',DRAFT_STORE='projects';
function openDraftDB(){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open(DRAFT_DB,1);
  req.onupgradeneeded=()=>req.result.createObjectStore(DRAFT_STORE,{keyPath:'id'});
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
 });
}
async function persistCurrentDraft(){
 if(!state.sourceBytes)return;
 try{
  const db=await openDraftDB(),tx=db.transaction(DRAFT_STORE,'readwrite');
  tx.objectStore(DRAFT_STORE).put({id:'last',bytes:state.sourceBytes.slice().buffer,pageCount:state.pageCount,savedAt:Date.now()});
  await new Promise((res,rej)=>{tx.oncomplete=res;tx.onerror=()=>rej(tx.error);});
  db.close();
  const el=$('draftStatus');if(el)el.textContent='Last imported PDF saved on this device';
 }catch(err){console.warn('Draft auto-save unavailable:',err);}
}
async function restoreLastDraft(){
 try{
  const db=await openDraftDB(),tx=db.transaction(DRAFT_STORE,'readonly'),req=tx.objectStore(DRAFT_STORE).get('last');
  const record=await new Promise((res,rej)=>{req.onsuccess=()=>res(req.result);req.onerror=()=>rej(req.error);});
  db.close();
  if(!record?.bytes)return;
  state.sourceBytes=new Uint8Array(record.bytes);
  state.sourceDoc=await PDFLib.PDFDocument.load(state.sourceBytes);
  state.pageCount=state.sourceDoc.getPageCount();
  $('fileInfo').textContent=`Restored saved project · ${state.pageCount} page(s) · saved ${new Date(record.savedAt).toLocaleString()}`;
  $('workspaceFileInfo').textContent=$('fileInfo').textContent;
  $('generate').disabled=false;
  say('Your last imported PDF project was restored from this device.','ok');
  // Keep the landing page as the initial view; restored content is available in the workspace when opened.
 }catch(err){console.warn('No restorable draft:',err);}
}

function gridSize() {
 const v=$('layout').value;
 if(v==='custom') return {rows:Number($('rows').value),cols:Number($('cols').value)};
 const n=Number(v);
 const map={2:[1,2],4:[2,2],6:[2,3],9:[3,3],16:[4,4],25:[5,5]};
 let [rows,cols]=map[n];
 if($('gridOptimize') && $('gridOptimize').value==='auto') {
   const [pw,ph]=outputDimensions();
   const sourcePage=state.sourceDoc && state.sourceDoc.getPages()[0];
   const sourceAspect=sourcePage ? sourcePage.getWidth()/sourcePage.getHeight() : 1/Math.sqrt(2);
   let bestScore=Infinity,best=[rows,cols];
   for(let r=1;r<=n;r++) if(n%r===0) {
     const c=n/r;
     const cellAspect=(pw/c)/(ph/r);
     const score=Math.abs(Math.log(cellAspect/sourceAspect));
     if(score<bestScore){bestScore=score;best=[r,c];}
   }
   [rows,cols]=best;
 }
 return {rows,cols};
}
function orders() {
 const {rows,cols}=gridSize(), n=rows*cols;
 const front=[],back=[];
 if($('sequenceMode') && $('sequenceMode').value==='linear') {
   for(let i=1;i<=n;i++) front.push(i);
   for(let i=n+1;i<=n*2;i++) back.push(i);
 } else if($('sequenceMode') && $('sequenceMode').value==='reverse') {
   for(let i=n;i>=1;i--) front.push(i);
   for(let i=n*2;i>n;i--) back.push(i);
 } else {
   for(let r=0;r<rows;r++) for(let c=0;c<cols;c++) {
     front.push(r*2*cols+2*c+1); // 1-based odd page numbers
     back.push(r*2*cols+2*(cols-c)); // even page numbers, reversed within row
   }
 }
 return {front,back,n,rows,cols};
}
function updateLayoutUI() {
 const custom=$('layout').value==='custom';
 $('customGrid').classList.toggle('hidden',!custom);
 const o=orders();
 $('frontOrder').value=o.front.join(', ');
 $('backOrder').value=o.back.join(', ');
 $('orderHint').textContent=`${o.rows} row(s) × ${o.cols} column(s) = ${o.n} pages per side; ${o.n*2} source pages per physical sheet. Front: ${o.front.join(', ')} · Back: ${o.back.join(', ')}.`;
}
function mode() { return document.querySelector('input[name="duplex"]:checked').value; }
function parseManual(text,expected,parity,label) {
 const values=text.split(/[\s,;]+/).filter(Boolean).map(Number);
 if(values.length!==expected) throw new Error(`${label} needs exactly ${expected} page numbers.`);
 if(values.some(v=>!Number.isInteger(v)||v<1||v>expected*2)) throw new Error(`${label} values must be whole numbers from 1 to ${expected*2}.`);
 if(parity!==null && values.some(v=>v%2!==parity)) throw new Error(`${label} must contain only ${parity===1?'odd':'even'} page numbers.`);
 if(new Set(values).size!==values.length) throw new Error(`${label} contains duplicate page numbers.`);
 return values;
}
function getOrders() {
 const o=orders();
 if(mode()==='auto' && $('sequenceMode').value!=='custom') return o;
 return {...o,
   front:parseManual($('frontOrder').value,o.n,$('sequenceMode').value==='notebook'?1:null,'Front-side order'),
   back:parseManual($('backOrder').value,o.n,$('sequenceMode').value==='notebook'?0:null,'Back-side order')
 };
}
function outputDimensions() {
 let [w,h]=$('paper').value==='Custom'
   ? [mmToPt(Number($('paperWidth').value)||210),mmToPt(Number($('paperHeight').value)||297)]
   : PAPER[$('paper').value];
 if($('orientation').value==='landscape') [w,h]=[h,w];
 return [w,h];
}
function mmToPt(mm){return mm*72/25.4;}
function drawImposedSide(outDoc, embedded, placement, width, height, rows, cols) {
 const page=outDoc.addPage([width,height]);
 const useMax=$('utilization').value==='max';
 const margin=useMax?0:mmToPt(Number($('margin').value)||0);
 const gap=useMax?0:mmToPt(Number($('gap').value)||0);
 const cellW=(width-2*margin-(cols-1)*gap)/cols;
 const cellH=(height-2*margin-(rows-1)*gap)/rows;
 if(cellW<=0||cellH<=0) throw new Error('Margins and gaps are too large for the selected paper.');
 placement.forEach((sourceIndex,i)=>{
   const row=Math.floor(i/cols),col=i%cols;
   const x=margin+col*(cellW+gap);
   const y=height-margin-(row+1)*cellH-row*gap;
   if($('showBorder').checked) {
     page.drawRectangle({x,y,width:cellW,height:cellH,borderColor:PDFLib.rgb(0.25,0.29,0.35),borderWidth:Math.max(0.1,Number($('borderWidth').value)||0.5)});
   }
   if(sourceIndex===null || sourceIndex===undefined) return;
   const src=embedded[sourceIndex];
   if(!src) return;
   const sw=src.width,sh=src.height;
   if($('fit').value==='stretch') {
     page.drawPage(src,{x,y,width:cellW,height:cellH,rotate:PDFLib.degrees(state.rotations[sourceIndex]||0)});
   } else {
     const scale=Math.min(cellW/sw,cellH/sh);
     const dw=sw*scale,dh=sh*scale;
     page.drawPage(src,{x:x+(cellW-dw)/2,y:y+(cellH-dh)/2,width:dw,height:dh,rotate:PDFLib.degrees(state.rotations[sourceIndex]||0)});
   }
 });
 return page;
}
function createPlacements(pageCount,o) {
 const perSheet=o.n*2;
 const sheets=Math.ceil(pageCount/perSheet);
 const placements=[];
 for(let sh=0;sh<sheets;sh++){
   const base=sh*perSheet;
   placements.push({
     front:o.front.map(n=>base+n-1<pageCount?base+n-1:null),
     back:o.back.map(n=>base+n-1<pageCount?base+n-1:null)
   });
 }
 return placements;
}

function snapshotEdit(){
 state.history.push(JSON.stringify({placements:state.placements,rotations:state.rotations}));
 if(state.history.length>40)state.history.shift();
 state.future=[];
 updateHistoryButtons();
}
function updateHistoryButtons(){
 if($('undoEdit'))$('undoEdit').disabled=!state.history.length;
 if($('redoEdit'))$('redoEdit').disabled=!state.future.length;
 const has=!!state.selectedCell;
 ['rotatePage','duplicatePage','deleteSelected'].forEach(id=>{if($(id))$(id).disabled=!has;});
}
function restoreSnapshot(raw){
 const s=JSON.parse(raw);state.placements=s.placements;state.rotations=s.rotations||{};
 clearSelection();renderEditor();markEditorDirty();updateHistoryButtons();
}
function undoEdit(){
 if(!state.history.length)return;
 state.future.push(JSON.stringify({placements:state.placements,rotations:state.rotations}));
 restoreSnapshot(state.history.pop());
}
function redoEdit(){
 if(!state.future.length)return;
 state.history.push(JSON.stringify({placements:state.placements,rotations:state.rotations}));
 restoreSnapshot(state.future.pop());
}
function rotateSelected(){
 if(!state.selectedCell)return;
 snapshotEdit();
 const index=getCell(state.selectedCell);
 state.rotations[index]=((state.rotations[index]||0)+90)%360;
 renderEditor();markEditorDirty();
}
function duplicateSelected(){
 if(!state.selectedCell)return;
 snapshotEdit();
 const index=getCell(state.selectedCell);
 const sheet=state.placements[state.selectedCell.sheet];
 const side=state.selectedCell.side;
 let target=sheet[side].findIndex(v=>v===null);
 if(target<0){
   const blank={front:Array(state.editorN).fill(null),back:Array(state.editorN).fill(null)};
   state.placements.push(blank);target=0;
   state.currentPreview=(state.placements.length-1)*2+(side==='back'?1:0);
   state.placements[state.placements.length-1][side][target]=index;
 }else sheet[side][target]=index;
 clearSelection();renderEditor();markEditorDirty();
}
function deleteSelected(){
 if(!state.selectedCell)return;
 snapshotEdit();
 setCell(state.selectedCell,null);compactPlacements();clearSelection();
 state.currentPreview=Math.min(state.currentPreview,Math.max(0,state.placements.length*2-1));
 renderEditor();markEditorDirty();
}

function markEditorDirty(){
 $('rebuild').disabled=false;
 $('download').disabled=true;
 $('print').disabled=true;
 say('Page arrangement changed. Apply edits and rebuild the PDF before downloading or printing.','ok');
}
async function renderThumb(sourceIndex,canvas){
 if(!state.sourcePdfJs || sourceIndex===null || sourceIndex===undefined) return;
 try{
   const page=await state.sourcePdfJs.getPage(sourceIndex+1);
   const base=page.getViewport({scale:1});
   const cellWidth=canvas.parentElement?.clientWidth || 180;
   const targetWidth=Math.max(90,cellWidth-24);
   const targetHeight=Math.max(90,(canvas.parentElement?.clientHeight || 220)-48);
   const scale=Math.min(0.9,targetWidth/base.width,targetHeight/base.height);
   const vp=page.getViewport({scale});
   canvas.width=Math.max(1,Math.floor(vp.width*2));
   canvas.height=Math.max(1,Math.floor(vp.height*2));
   canvas.style.width=Math.floor(vp.width)+'px';
   canvas.style.height=Math.floor(vp.height)+'px';
   await page.render({canvasContext:canvas.getContext('2d'),viewport:page.getViewport({scale:scale*2})}).promise;
 }catch(e){console.warn('Thumbnail failed',e);}
}
function cellRefFromElement(el){
 const cell=el.closest('.page-cell');
 if(!cell || cell.dataset.empty==='true') return null;
 return {sheet:Number(cell.dataset.sheet),side:cell.dataset.side,index:Number(cell.dataset.index)};
}
function getCell(ref){return state.placements?.[ref.sheet]?.[ref.side]?.[ref.index];}
function setCell(ref,value){state.placements[ref.sheet][ref.side][ref.index]=value;}
function compactPlacements(){
 if(!state.placements)return;
 const ordered=[];
 // Preserve the current visual order, including any user swaps.
 for(const sheet of state.placements){
   for(const side of ['front','back']){
     for(const pageIndex of sheet[side]){
       if(pageIndex!==null && pageIndex!==undefined) ordered.push(pageIndex);
     }
   }
 }
 const capacity=state.editorN*2;
 const compacted=[];
 for(let offset=0;offset<ordered.length;offset+=capacity){
   const chunk=ordered.slice(offset,offset+capacity);
   const front=chunk.slice(0,state.editorN);
   const back=chunk.slice(state.editorN,capacity);
   while(front.length<state.editorN)front.push(null);
   while(back.length<state.editorN)back.push(null);
   compacted.push({front,back});
 }
 state.placements=compacted;
}
function clearSelection(){
 document.querySelectorAll('.page-cell.selected').forEach(el=>el.classList.remove('selected'));
 state.selectedCell=null;
}
function swapOrSelect(ref,element){
 if(!ref)return;
 if(!state.selectedCell){
   state.selectedCell=ref; element.classList.add('selected'); return;
 }
 const a=state.selectedCell,b=ref;
 if(a.sheet===b.sheet && a.side===b.side && a.index===b.index){clearSelection();return;}
 snapshotEdit();
 const av=getCell(a),bv=getCell(b);
 setCell(a,bv);setCell(b,av);
 clearSelection();
 renderEditor();
 markEditorDirty();
}
async function openOriginalPage(sourceIndex){
 if(!state.sourcePdfJs)return;
 const modal=$('pageModal'),root=$('modalPageView');
 root.innerHTML='';
 $('modalTitle').textContent=`Inspect original PDF page ${sourceIndex+1}`;
 modal.classList.remove('hidden');
 try{
   const page=await state.sourcePdfJs.getPage(sourceIndex+1);
   const base=page.getViewport({scale:1});
   const maxW=Math.min(window.innerWidth-55,820);
   const maxH=window.innerHeight*0.72;
   const scale=Math.min(maxW/base.width,maxH/base.height,1.6);
   const vp=page.getViewport({scale});
   const canvas=document.createElement('canvas');
   canvas.width=Math.floor(vp.width*devicePixelRatio);
   canvas.height=Math.floor(vp.height*devicePixelRatio);
   canvas.style.width=Math.floor(vp.width)+'px';
   canvas.style.height=Math.floor(vp.height)+'px';
   root.appendChild(canvas);
   await page.render({canvasContext:canvas.getContext('2d'),viewport:page.getViewport({scale:scale*devicePixelRatio})}).promise;
 }catch(e){root.textContent='Unable to display this page.';console.error(e);}
}
async function renderEditor(){
 const root=$('editorSheets');root.innerHTML='';
 if(!state.placements || !state.placements.length)return;
 $('pageEditor').classList.remove('hidden');
 $('previewArea').querySelector('.preview-placeholder')?.classList.add('hidden');
 const sheetIndex=Math.floor(state.currentPreview/2);
 const side=state.currentPreview%2===0?'front':'back';
 const sheetData=state.placements[sheetIndex];
 if(!sheetData)return;
 const sheet=document.createElement('section');sheet.className='editor-sheet';
 const heading=document.createElement('h3');heading.textContent=`Physical sheet ${sheetIndex+1} · ${side==='front'?'FRONT SIDE':'BACK SIDE'}`;sheet.appendChild(heading);
 const cells=document.createElement('div');cells.className='page-cells';cells.style.setProperty('--cols',state.editorCols);
 sheetData[side].forEach((sourceIndex,index)=>{
   const cell=document.createElement('div');cell.className='page-cell'+(sourceIndex===null?' empty':'');
   cell.dataset.sheet=sheetIndex;cell.dataset.side=side;cell.dataset.index=index;
   cell.tabIndex=sourceIndex===null?-1:0;
   if(sourceIndex===null){
     cell.dataset.empty='true';cell.textContent='Empty slot';
   }else{
     cell.draggable=true;
     const del=document.createElement('button');del.type='button';del.className='delete-page';del.textContent='×';del.title=`Delete source PDF page ${sourceIndex+1}`;del.setAttribute('aria-label',`Delete page ${sourceIndex+1}`);
     del.addEventListener('click',ev=>{
       ev.stopPropagation();snapshotEdit();setCell({sheet:sheetIndex,side,index},null);compactPlacements();clearSelection();
       state.currentPreview=Math.min(state.currentPreview,state.placements.length*2-1);
       renderEditor();markEditorDirty();
     });
     cell.appendChild(del);
     const canvas=document.createElement('canvas');canvas.setAttribute('aria-label',`Thumbnail of original PDF page ${sourceIndex+1}`);canvas.style.transform=`rotate(${state.rotations[sourceIndex]||0}deg)`;cell.appendChild(canvas);
     const num=document.createElement('div');num.className='page-number';num.textContent=`PDF page ${sourceIndex+1}`;cell.appendChild(num);
     cell.addEventListener('click',ev=>{
       if(ev.ctrlKey||ev.metaKey){state.selectedCell={sheet:sheetIndex,side,index};cell.classList.add('selected');updateHistoryButtons();}
       else {swapOrSelect({sheet:sheetIndex,side,index},cell);updateHistoryButtons();}
     });
     cell.addEventListener('dblclick',()=>openOriginalPage(sourceIndex));
     cell.title='Tap to select and swap. Double-click to inspect this original page.';
     cell.addEventListener('keydown',ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();swapOrSelect({sheet:sheetIndex,side,index},cell);}});
     cell.addEventListener('dragstart',ev=>{
       state.selectedCell={sheet:sheetIndex,side,index};cell.classList.add('dragging');
       ev.dataTransfer.effectAllowed='move';ev.dataTransfer.setData('text/plain',`${sheetIndex}:${side}:${index}`);
     });
     cell.addEventListener('dragend',()=>cell.classList.remove('dragging'));
     cell.addEventListener('dragover',ev=>{ev.preventDefault();ev.dataTransfer.dropEffect='move';});
     cell.addEventListener('drop',ev=>{
       ev.preventDefault();
       const from=state.selectedCell,to={sheet:sheetIndex,side,index};
       if(from && !(from.sheet===to.sheet&&from.side===to.side&&from.index===to.index)){
         snapshotEdit();
         const av=getCell(from),bv=getCell(to);setCell(from,bv);setCell(to,av);
         compactPlacements();clearSelection();renderEditor();markEditorDirty();
       }
     });
     renderThumb(sourceIndex,canvas);
   }
   cells.appendChild(cell);
 });
 sheet.appendChild(cells);root.appendChild(sheet);
 $('pageLabel').textContent=`Sheet ${sheetIndex+1} · ${side==='front'?'Front':'Back'} · Preview ${state.currentPreview+1} of ${state.placements.length*2}`;
 updateHistoryButtons();
 $('prev').disabled=state.currentPreview===0;
 $('next').disabled=state.currentPreview>=state.placements.length*2-1;
}
async function buildOutput(){
 if(!state.sourceBytes||!state.placements)return;
 $('rebuild').disabled=true;$('generate').disabled=true;$('download').disabled=true;$('print').disabled=true;
 say('Applying page edits and rebuilding PDF…');
 try{
   const source=await PDFLib.PDFDocument.load(state.sourceBytes);
   const pages=source.getPages();
   const out=await PDFLib.PDFDocument.create();
   const embedded=await out.embedPages(pages);
   const [w,h]=outputDimensions();
   const o=orders();
   // Remove fully empty sheets. Keep a blank back page when its front has
   // content so duplex front/back pairing remains correctly aligned.
   state.placements=state.placements.filter(sheet =>
     sheet.front.some(v=>v!==null) || sheet.back.some(v=>v!==null)
   );
   for(const sheet of state.placements){
     drawImposedSide(out,embedded,sheet.front,w,h,o.rows,o.cols);
     drawImposedSide(out,embedded,sheet.back,w,h,o.rows,o.cols);
   }
   state.outputBytes=await out.save();
   const blob=new Blob([state.outputBytes],{type:'application/pdf'});
   if(state.outputUrl)URL.revokeObjectURL(state.outputUrl);
   state.outputUrl=URL.createObjectURL(blob);
   state.previewPdf=await pdfjsLib.getDocument({data:state.outputBytes.slice()}).promise;
   state.currentPreview=0;
   const editorNode=$('pageEditor');
   state.currentPreview=0;
   $('pageEditor').classList.remove('hidden');
   await renderEditor();
   $('download').disabled=false;$('print').disabled=false;$('openPreview').disabled=false;
   const deleted=pages.length-state.placements.reduce((sum,sh)=>sum+sh.front.filter(v=>v!==null).length+sh.back.filter(v=>v!==null).length,0);
   $('resultInfo').innerHTML=`<div><strong>${pages.length}</strong><span class="small">Original PDF pages</span></div><div><strong>${state.placements.length}</strong><span class="small">Physical sheets</span></div><div><strong>${state.placements.length*2}</strong><span class="small">Output PDF pages</span></div><div><strong>${deleted}</strong><span class="small">Deleted pages</span></div>`;
   say(`PDF rebuilt. ${deleted} page(s) excluded; remaining pages compacted and empty sheets removed.`,'ok');
 }catch(err){console.error(err);say(err.message||'Could not rebuild PDF.','error');}
 finally{$('generate').disabled=false;}
}
async function renderPreview(index){
 if(!state.placements)return;
 state.currentPreview=Math.max(0,Math.min(index,state.placements.length*2-1));
 await renderEditor();
}
async function generate() {
 if(!state.sourceBytes) return;
 $('generate').disabled=true;$('download').disabled=true;$('print').disabled=true;
 say('Preparing page editor and initial arrangement…');
 try {
   const o=getOrders();
   if(o.rows<1||o.cols<1||o.rows>10||o.cols>10||!Number.isInteger(o.rows)||!Number.isInteger(o.cols)) throw new Error('Custom rows and columns must be whole numbers from 1 to 10.');
   const source=await PDFLib.PDFDocument.load(state.sourceBytes);
   const pages=source.getPages();
   if(!pages.length)throw new Error('The selected PDF contains no pages.');
   state.placements=createPlacements(pages.length,o);
   state.editorRows=o.rows;state.editorCols=o.cols;state.editorN=o.n;state.selectedCell=null;
   if(!state.sourcePdfJs)state.sourcePdfJs=await pdfjsLib.getDocument({data:state.sourceBytes.slice()}).promise;
   await renderEditor();
   $('rebuild').disabled=true;
   await buildOutput();
   say('PDF generated. You can now delete or swap pages in the editor, then rebuild the updated PDF.','ok');
 }catch(err){console.error(err);say(err.message||'Could not prepare this PDF.','error');}
 finally{$('generate').disabled=false;}
}

function loadImageElement(file){
 return new Promise((resolve,reject)=>{
   const url=URL.createObjectURL(file),img=new Image();
   img.onload=()=>{URL.revokeObjectURL(url);resolve(img);};
   img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error(`Cannot read image: ${file.name}`));};
   img.src=url;
 });
}
async function imageFileToPdfBytes(file){
 const img=await loadImageElement(file);
 const max=5000,scale=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight));
 const canvas=document.createElement('canvas');
 canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
 canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
 const ctx=canvas.getContext('2d');
 ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
 ctx.drawImage(img,0,0,canvas.width,canvas.height);
 const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
 const bytes=new Uint8Array(await png.arrayBuffer());
 const doc=await PDFLib.PDFDocument.create();
 const embedded=await doc.embedPng(bytes);
 const page=doc.addPage([embedded.width,embedded.height]);
 page.drawImage(embedded,{x:0,y:0,width:embedded.width,height:embedded.height});
 return await doc.save();
}
async function htmlContentToPdfBytes(html,title='Imported document'){
 if(!window.html2canvas)throw new Error('Document conversion library did not load. Connect to the internet and reload.');
 const host=document.createElement('div');
 host.style.cssText='position:fixed;left:-100000px;top:0;width:794px;padding:38px;background:white;color:#111;font:16px/1.5 Arial,sans-serif;z-index:-1;overflow:visible';
 const heading=document.createElement('h2');heading.textContent=title;heading.style.cssText='font-size:18px;margin:0 0 18px';
 host.appendChild(heading);
 const body=document.createElement('div');body.innerHTML=html;host.appendChild(body);
 document.body.appendChild(host);
 try{
   const canvas=await html2canvas(host,{scale:1.5,backgroundColor:'#ffffff',useCORS:true,logging:false});
   const pdf=await PDFLib.PDFDocument.create();
   const pageW=595.28,pageH=841.89;
   const pngW=canvas.width;
   const sliceHeight=Math.floor(pngW*(pageH/pageW));
   for(let y=0;y<canvas.height;y+=sliceHeight){
     const part=document.createElement('canvas');
     part.width=canvas.width;part.height=Math.min(sliceHeight,canvas.height-y);
     part.getContext('2d').drawImage(canvas,0,y,canvas.width,part.height,0,0,canvas.width,part.height);
     const data=await new Promise(resolve=>part.toBlob(resolve,'image/png'));
     const image=await pdf.embedPng(new Uint8Array(await data.arrayBuffer()));
     const page=pdf.addPage([pageW,pageH]);
     const drawH=pageW*part.height/part.width;
     page.drawImage(image,{x:0,y:pageH-drawH,width:pageW,height:drawH});
   }
   return await pdf.save();
 }finally{host.remove();}
}
async function convertOneFile(file){
 const name=file.name.toLowerCase();
 if(name.endsWith('.pdf')||file.type==='application/pdf')return new Uint8Array(await file.arrayBuffer());
 if(/\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(name)||file.type.startsWith('image/'))return await imageFileToPdfBytes(file);
 if(name.endsWith('.docx')){
   if(!window.mammoth)throw new Error('DOCX converter did not load. Connect to the internet and reload.');
   const result=await mammoth.convertToHtml({arrayBuffer:await file.arrayBuffer()});
   return await htmlContentToPdfBytes(result.value,file.name);
 }
 if(name.endsWith('.txt')){
   const text=await file.text();
   const escaped=text.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
   return await htmlContentToPdfBytes(`<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.5 monospace">${escaped}</pre>`,file.name);
 }
 if(name.endsWith('.html')||name.endsWith('.htm')){
   return await htmlContentToPdfBytes(await file.text(),file.name);
 }
 throw new Error(`Unsupported file type: ${file.name}`);
}
async function combineInputFiles(files){
 const combined=await PDFLib.PDFDocument.create();
 for(let i=0;i<files.length;i++){
   const file=files[i];
   say(`Importing ${i+1} of ${files.length}: ${file.name}`);
   const bytes=await convertOneFile(file);
   const doc=await PDFLib.PDFDocument.load(bytes);
   const copied=await combined.copyPages(doc,doc.getPageIndices());
   copied.forEach(page=>combined.addPage(page));
 }
 if(combined.getPageCount()===0)throw new Error('No pages were found in the selected files.');
 return await combined.save();
}
$('file').addEventListener('change',async e=>{
 const files=Array.from(e.target.files||[]);
 state.outputBytes=null;state.previewPdf=null;state.placements=null;state.sourcePdfJs=null;state.selectedCell=null;state.sourceBytes=null;
 $('pageEditor').classList.add('hidden');$('editorSheets').innerHTML='';$('rebuild').disabled=true;
 $('generate').disabled=true;$('download').disabled=true;$('print').disabled=true;$('openPreview').disabled=true;$('resultInfo').innerHTML='';
 if(!files.length){$('fileInfo').textContent='No files selected';say('');return;}
 $('fileInfo').textContent=`${files.length} file(s): ${files.map(f=>f.name).join(', ')}`;
 try{
   state.sourceBytes=await combineInputFiles(files);
   const doc=await PDFLib.PDFDocument.load(state.sourceBytes);
   state.sourceDoc=doc;state.pageCount=doc.getPageCount();await persistCurrentDraft();
   $('fileInfo').textContent=`${files.length} input file(s) · ${state.pageCount} combined page(s) · ${files.reduce((n,f)=>n+f.size,0)/1024/1024|0} MB source`;
   $('generate').disabled=false;say('Files imported and combined. Configure the layout, then generate the preview.','ok');document.dispatchEvent(new CustomEvent('microMaster:projectSaved',{detail:{label:files.map(f=>f.name).join(', '),details:`${state.pageCount} pages imported`}}));showAppPage('workspace');
 }catch(err){
   console.error(err);state.sourceBytes=null;$('generate').disabled=true;
   say(err.message||'One or more files could not be imported.','error');
 }
});
$('paper').addEventListener('change',()=>{$('customPaper').classList.toggle('hidden',$('paper').value!=='Custom');});
$('layout').addEventListener('change',updateLayoutUI);
$('sequenceMode').addEventListener('change',updateLayoutUI);
$('rows').addEventListener('input',updateLayoutUI);
$('cols').addEventListener('input',updateLayoutUI);
document.querySelectorAll('input[name="duplex"]').forEach(el=>el.addEventListener('change',()=>{
 $('manualFields').classList.toggle('hidden',mode()!=='manual'||$('sequenceMode').value==='custom');
}));
$('sequenceMode').addEventListener('change',()=>{
 $('manualFields').classList.toggle('hidden',mode()!=='manual' && $('sequenceMode').value!=='custom');
 if($('sequenceMode').value==='custom')$('manualFields').classList.remove('hidden');
 updateLayoutUI();
});
$('darkMode').addEventListener('change',()=>document.body.classList.toggle('dark-mode',$('darkMode').checked));
const settingIds=['layout','paper','orientation','rows','cols','fit','utilization','gridOptimize','margin','gap','borderWidth','sequenceMode','duplexFlip','paperWidth','paperHeight','showBorder','darkMode'];
function saveSettings(){
 if(!$('saveSettings').checked)return;
 const data={};settingIds.forEach(id=>{const el=$(id);if(el)data[id]=el.type==='checkbox'?el.checked:el.value;});
 localStorage.setItem('microMasterV12Settings',JSON.stringify(data));
}
function loadSettings(){
 try{const data=JSON.parse(localStorage.getItem('microMasterV12Settings')||'{}');settingIds.forEach(id=>{const el=$(id);if(el&&data[id]!==undefined){if(el.type==='checkbox')el.checked=data[id];else el.value=data[id];}});}catch(e){}
 $('customPaper').classList.toggle('hidden',$('paper').value!=='Custom');
 document.body.classList.toggle('dark-mode',$('darkMode').checked);
}
$('saveSettings').addEventListener('change',saveSettings);
settingIds.forEach(id=>{const el=$(id);if(el)el.addEventListener('change',saveSettings);});
$('rotatePage').addEventListener('click',rotateSelected);
$('duplicatePage').addEventListener('click',duplicateSelected);
$('deleteSelected').addEventListener('click',deleteSelected);
$('undoEdit').addEventListener('click',undoEdit);
$('redoEdit').addEventListener('click',redoEdit);
loadSettings();
restoreLastDraft();
$('generate').addEventListener('click',generate);
$('rebuild').addEventListener('click',buildOutput);
$('resetEdits').addEventListener('click',async()=>{
 if(!state.sourceBytes)return;
 try{
   const o=getOrders();
   const source=await PDFLib.PDFDocument.load(state.sourceBytes);
   state.placements=createPlacements(source.getPageCount(),o);
   state.editorRows=o.rows;state.editorCols=o.cols;state.editorN=o.n;
   clearSelection();await renderEditor();markEditorDirty();
   say('Original page arrangement restored. Rebuild the PDF to apply it.','ok');
 }catch(err){say(err.message||'Could not reset edits.','error');}
});
$('download').addEventListener('click',()=>{
 if(!state.outputUrl)return;
 const a=document.createElement('a');a.href=state.outputUrl;a.download='pdf-micro-printer-arranged.pdf';document.body.appendChild(a);a.click();a.remove();
});
$('openPreview').addEventListener('click',()=>{
 if(!state.outputUrl)return;
 const tab=window.open(state.outputUrl,'_blank');
 if(!tab)say('Allow pop-ups to open the generated preview PDF.','error');
});
$('closeModal').addEventListener('click',()=>$('pageModal').classList.add('hidden'));
$('pageModal').addEventListener('click',ev=>{if(ev.target===$('pageModal'))$('pageModal').classList.add('hidden');});
document.addEventListener('keydown',ev=>{if(ev.key==='Escape')$('pageModal').classList.add('hidden');});

$('print').addEventListener('click',()=>{
 if(!state.outputUrl)return;
 // Open synchronously from the click so popup blockers are less likely to block it.
 const printTab=window.open(state.outputUrl,'_blank');
 if(!printTab){say('Your browser blocked the print tab. Allow pop-ups for this page, then try again.','error');return;}
 say('Arranged PDF opened. On phones/tablets, use the PDF viewer Share or menu → Print command. On computers, use Ctrl+P or the viewer print icon.','ok');
});
$('utilization').addEventListener('change',()=>{
 const max=$('utilization').value==='max';
 $('margin').disabled=max;$('gap').disabled=max;
});
$('gridOptimize').addEventListener('change',updateLayoutUI);

$('prev').addEventListener('click',async()=>{if(state.currentPreview>0){state.currentPreview--;await renderPreview(state.currentPreview);}});
$('next').addEventListener('click',async()=>{if(state.previewPdf&&state.currentPreview<state.previewPdf.numPages-1){state.currentPreview++;await renderPreview(state.currentPreview);}});
window.addEventListener('resize',()=>{if(state.previewPdf)renderPreview(state.currentPreview);});
updateLayoutUI();
$('manualFields').classList.toggle('hidden',mode()!=='manual' && $('sequenceMode').value!=='custom');
$('utilization').dispatchEvent(new Event('change'));
})();

/* Two-step application navigation */
function showAppPage(page){
  const landing=document.getElementById('landingPage');
  const workspace=document.getElementById('workspacePage');
  if(!landing||!workspace)return;
  const isWorkspace=page==='workspace';
  landing.classList.toggle('hidden',isWorkspace);
  workspace.classList.toggle('hidden',!isWorkspace);
  window.scrollTo({top:0,behavior:'smooth'});
  if(isWorkspace){
    const info=document.getElementById('fileInfo')?.textContent||'Files imported';
    const target=document.getElementById('workspaceFileInfo');
    if(target)target.textContent=info;
  }
}
document.getElementById('backToUpload')?.addEventListener('click',()=>showAppPage('landing'));


/* V19 additions: project persistence, presets, recent activity and PDF toolkit */
(function(){
  const $ = id => document.getElementById(id);
  const navButtons = [...document.querySelectorAll('.main-nav-btn')];
  const views = ['landingPage','workspacePage','toolkitPage'];
  function switchView(id){
    views.forEach(v=>$(v)?.classList.toggle('hidden',v!==id));
    navButtons.forEach(b=>b.classList.toggle('active',b.dataset.view===id));
    window.scrollTo({top:0,behavior:'smooth'});
  }
  navButtons.forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.view)));
  switchView('landingPage');
  $('toolkitBack')?.addEventListener('click',()=>switchView('workspacePage'));
  $('backToUpload')?.addEventListener('click',()=>switchView('landingPage'));

  // Save a compact project record and settings locally. Source PDF bytes remain in memory
  // unless the user explicitly saves a project snapshot.
  const PROJECT_KEY='microMasterV19Projects';
  function getProjects(){try{return JSON.parse(localStorage.getItem(PROJECT_KEY)||'[]')}catch(e){return []}}
  function saveProjectRecord(label,details){
    const arr=getProjects();
    arr.unshift({id:Date.now(),label,details,updated:new Date().toISOString()});
    localStorage.setItem(PROJECT_KEY,JSON.stringify(arr.slice(0,20)));
  }
  window.addEventListener('beforeunload',()=>{
    try{
      const settings={};['layout','paper','orientation','rows','cols','fit','utilization','gridOptimize','margin','gap','borderWidth','sequenceMode','duplexFlip','paperWidth','paperHeight','showBorder','darkMode'].forEach(id=>{const e=$(id);if(e)settings[id]=e.type==='checkbox'?e.checked:e.value});
      localStorage.setItem('microMasterV19Settings',JSON.stringify(settings));
    }catch(e){}
  });
  try{
    const s=JSON.parse(localStorage.getItem('microMasterV19Settings')||'{}');
    Object.entries(s).forEach(([id,v])=>{const e=$(id);if(e){if(e.type==='checkbox')e.checked=!!v;else e.value=v}});
    document.body.classList.toggle('dark-mode',!!$('darkMode')?.checked);
  }catch(e){}

  // Save and load reusable layout presets.
  const presetWrap=document.createElement('div');
  presetWrap.className='card';
  presetWrap.innerHTML='<div class="preset-heading"><div><h3>Workspace presets</h3><p class="subtle">Save and reuse your preferred page layout and printing settings.</p></div><span class="preset-mark">PRESETS</span></div><div class="preset-controls"><div class="preset-save-group"><label for="presetName">Preset name</label><input id="presetName" type="text" placeholder="e.g. College notes" maxlength="32"><button id="savePreset" class="secondary" type="button">Save preset</button></div><div class="preset-load-group"><label for="presetSelect">Saved presets</label><select id="presetSelect" aria-label="Saved presets"><option value="">Choose a preset</option></select><div class="preset-action-row"><button id="loadPreset" class="primary" type="button">Apply preset</button><button id="deletePreset" class="secondary" type="button">Delete</button></div></div></div>';
  presetWrap.classList.add('workspace-presets');presetWrap.style.margin='14px 0';
  const workspaceContent=$('workspacePage')?.querySelector('.workspace-content');
  if(workspaceContent)workspaceContent.prepend(presetWrap);
  const PRESET_KEY='microMasterV19Presets';
  const settingIds=['layout','paper','orientation','rows','cols','fit','utilization','gridOptimize','margin','gap','borderWidth','sequenceMode','duplexFlip','paperWidth','paperHeight','showBorder'];
  function presets(){try{return JSON.parse(localStorage.getItem(PRESET_KEY)||'{}')}catch(e){return {}}}
  function refreshPresets(){const sel=$('presetSelect');if(!sel)return;sel.innerHTML='<option value="">Choose preset</option>';Object.keys(presets()).forEach(n=>{const o=document.createElement('option');o.value=n;o.textContent=n;sel.appendChild(o)})}
  $('savePreset')?.addEventListener('click',()=>{
    const name=$('presetName').value.trim();if(!name){alert('Enter a preset name.');return}
    const p=presets(),data={};settingIds.forEach(id=>{const e=$(id);if(e)data[id]=e.type==='checkbox'?e.checked:e.value});
    p[name]=data;localStorage.setItem(PRESET_KEY,JSON.stringify(p));refreshPresets();
  });
  $('loadPreset')?.addEventListener('click',()=>{
    const p=presets(),data=p[$('presetSelect').value];if(!data)return;
    Object.entries(data).forEach(([id,v])=>{const e=$(id);if(e){if(e.type==='checkbox')e.checked=!!v;else e.value=v;e.dispatchEvent(new Event('change'))}});
    $('layout')?.dispatchEvent(new Event('change'));$('sequenceMode')?.dispatchEvent(new Event('change'));
  });
  $('deletePreset')?.addEventListener('click',()=>{
    const p=presets(),n=$('presetSelect').value;if(!n)return;delete p[n];localStorage.setItem(PRESET_KEY,JSON.stringify(p));refreshPresets();
  });
  refreshPresets();

  // PDF Toolkit state and helpers.
  let pdfFiles=[];
  $('toolkitFiles')?.addEventListener('change',e=>{
    pdfFiles=Array.from(e.target.files||[]);
    $('toolkitFileInfo').textContent=pdfFiles.length?pdfFiles.map(f=>`${f.name} (${(f.size/1048576).toFixed(2)} MB)`).join(' · '):'No PDF files selected';
    $('toolkitStatus').textContent=pdfFiles.length?`${pdfFiles.length} PDF file(s) ready.`:'';
  });
  function toolStatus(msg,kind=''){const el=$('toolkitStatus');if(el){el.textContent=msg;el.className='status '+kind}}
  function progress(v){const w=$('toolkitProgress'),b=$('toolkitProgressBar');if(w)w.classList.remove('hidden');if(b)b.style.width=Math.max(0,Math.min(100,v))+'%'}
  function requireFiles(){if(!pdfFiles.length)throw new Error('Select at least one PDF file first.')}
  async function firstPdf(){requireFiles();return PDFLib.PDFDocument.load(await pdfFiles[0].arrayBuffer())}
  function parsePageList(input,max){
    const out=[];
    input.split(',').map(s=>s.trim()).filter(Boolean).forEach(part=>{
      const m=part.match(/^(\d+)\s*-\s*(\d+)$/);
      if(m){let a=+m[1],b=+m[2];if(a>b)[a,b]=[b,a];for(let n=a;n<=b;n++)out.push(n-1)}
      else if(/^\d+$/.test(part))out.push(+part-1);
      else throw new Error('Invalid page range. Use a format such as 1-3, 5, 8-10.');
    });
    if(!out.length||out.some(n=>n<0||n>=max))throw new Error(`Page numbers must be between 1 and ${max}.`);
    if(new Set(out).size!==out.length)throw new Error('A page number appears more than once.');
    return out;
  }
  async function savePdf(doc,name){
    const bytes=await doc.save({useObjectStreams:true});
    const blob=new Blob([bytes],{type:'application/pdf'}),url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
    toolStatus(`Created ${name} (${(bytes.length/1048576).toFixed(2)} MB).`,'ok');
  }
  async function runTool(label,fn){
    try{toolStatus(label+'…');progress(8);await fn();progress(100)}
    catch(err){console.error(err);toolStatus(err.message||'The operation failed.','error')}
  }
  $('toolMerge')?.addEventListener('click',()=>runTool('Merging PDFs',async()=>{
    requireFiles();const out=await PDFLib.PDFDocument.create();
    for(let i=0;i<pdfFiles.length;i++){progress(10+80*(i/pdfFiles.length));const src=await PDFLib.PDFDocument.load(await pdfFiles[i].arrayBuffer());const pages=await out.copyPages(src,src.getPageIndices());pages.forEach(p=>out.addPage(p))}
    await savePdf(out,'merged-document.pdf');
  }));
  $('toolExtract')?.addEventListener('click',()=>runTool('Extracting pages',async()=>{
    const src=await firstPdf(),ids=parsePageList($('toolPages').value,src.getPageCount()),out=await PDFLib.PDFDocument.create();
    const pages=await out.copyPages(src,ids);pages.forEach(p=>out.addPage(p));await savePdf(out,'extracted-pages.pdf');
  }));
  $('toolRotate')?.addEventListener('click',()=>runTool('Rotating pages',async()=>{
    const doc=await firstPdf(),deg=Number($('toolRotation').value);
    doc.getPages().forEach(p=>p.setRotation(PDFLib.degrees((p.getRotation().angle+deg)%360)));
    await savePdf(doc,'rotated-document.pdf');
  }));
  $('toolWatermarkBtn')?.addEventListener('click',()=>runTool('Adding watermark',async()=>{
    const doc=await firstPdf(),label=$('toolWatermark').value.trim();if(!label)throw new Error('Enter watermark text.');
    const font=await doc.embedFont(PDFLib.StandardFonts.Helvetica);
    doc.getPages().forEach(p=>{const {width,height}=p.getSize();p.drawText(label,{x:width*.12,y:height*.48,size:Math.max(18,Math.min(width,height)*.055),font,color:PDFLib.rgb(.65,.68,.72),opacity:.32,rotate:PDFLib.degrees(-35)})});
    await savePdf(doc,'watermarked-document.pdf');
  }));
  $('toolQuality')?.addEventListener('input',()=>{$('qualityValue').textContent=$('toolQuality').value+'%'});
  $('toolCompress')?.addEventListener('click',()=>runTool('Rasterizing PDF pages',async()=>{
    const file=pdfFiles[0];requireFiles();
    const bytes=await file.arrayBuffer(),pdf=await pdfjsLib.getDocument({data:bytes}).promise;
    const out=await PDFLib.PDFDocument.create(),quality=Number($('toolQuality').value)/100;
    for(let i=1;i<=pdf.numPages;i++){
      progress(5+85*(i/pdf.numPages));
      const page=await pdf.getPage(i),viewport=page.getViewport({scale:1.5}),canvas=document.createElement('canvas');
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
      const jpg=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
      const image=await out.embedJpg(await jpg.arrayBuffer()),p=out.addPage([page.view[2]-page.view[0],page.view[3]-page.view[1]]);
      p.drawImage(image,{x:0,y:0,width:p.getWidth(),height:p.getHeight()});
      canvas.width=canvas.height=1;
    }
    await savePdf(out,'compressed-rasterized.pdf');
  }));
  $('toolImages')?.addEventListener('click',()=>runTool('Exporting page images',async()=>{
    requireFiles();if(!window.JSZip)throw new Error('ZIP library unavailable. Reload while online and retry.');
    const pdf=await pdfjsLib.getDocument({data:await pdfFiles[0].arrayBuffer()}).promise,zip=new JSZip();
    for(let i=1;i<=pdf.numPages;i++){progress(5+85*(i/pdf.numPages));const page=await pdf.getPage(i),vp=page.getViewport({scale:1.5}),c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;const blob=await new Promise(r=>c.toBlob(r,'image/png'));zip.file(`page-${String(i).padStart(3,'0')}.png`,blob);c.width=c.height=1}
    const blob=await zip.generateAsync({type:'blob'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='pdf-pages-png.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);toolStatus('PNG pages exported to ZIP.','ok');
  }));
  $('toolOCR')?.addEventListener('click',()=>runTool('Running OCR',async()=>{
    requireFiles();if(!window.Tesseract)throw new Error('OCR engine is unavailable. Connect to the internet and reload.');
    const pdf=await pdfjsLib.getDocument({data:await pdfFiles[0].arrayBuffer()}).promise,lines=[];
    const worker=await Tesseract.createWorker($('ocrLanguage').value);
    for(let i=1;i<=pdf.numPages;i++){progress(5+85*(i/pdf.numPages));const page=await pdf.getPage(i),vp=page.getViewport({scale:1.5}),c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;const result=await worker.recognize(c);lines.push(`--- Page ${i} ---\\n${result.data.text}`);c.width=c.height=1}
    await worker.terminate();const blob=new Blob([lines.join('\\n\\n')],{type:'text/plain'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ocr-extracted-text.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);toolStatus('OCR text exported.','ok');
  }));


  $('toolCalibration')?.addEventListener('click',()=>{
    try{
      const doc=PDFLib.PDFDocument.create();
      doc.then(async d=>{
        const page=d.addPage([595.28,841.89]),font=await d.embedFont(PDFLib.StandardFonts.Helvetica);
        const black=PDFLib.rgb(.12,.16,.22),blue=PDFLib.rgb(.2,.35,.8);
        page.drawText('MICRO MASTER AI · PRINTER CALIBRATION',{x:40,y:795,size:13,font,color:black});
        page.drawText('Print this page at Actual Size / 100%. Disable Fit to page.',{x:40,y:775,size:9,font,color:black});
        const x=40,y=710,scale=72/25.4;
        page.drawLine({start:{x,y},end:{x:x+100*scale,y},thickness:1.2,color:blue});
        for(let mm=0;mm<=100;mm+=5){const xx=x+mm*scale;page.drawLine({start:{x:xx,y:y-((mm%10===0)?9:5)},end:{x:xx,y:y+((mm%10===0)?9:5)},thickness:.8,color:blue});if(mm%10===0)page.drawText(String(mm),{x:xx-4,y:y-22,size:7,font,color:black})}
        page.drawText('The line above must measure exactly 100 mm.',{x:40,y:675,size:9,font,color:black});
        page.drawLine({start:{x:297.64,y:590},end:{x:297.64,y:250},thickness:.6,color:blue});
        page.drawLine({start:{x:120,y:420},end:{x:475,y:420},thickness:.6,color:blue});
        page.drawRectangle({x:40,y:40,width:515.28,height:761.89,borderColor:blue,borderWidth:.6});
        page.drawText('10 mm margin guide',{x:45,y:55,size:7,font,color:black});
        const bytes=await d.save(),blob=new Blob([bytes],{type:'application/pdf'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='printer-calibration-a4.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
        toolStatus('Calibration sheet created. Measure the printed 100 mm line with a ruler.','ok');
      });
    }catch(err){toolStatus(err.message||'Could not create calibration sheet.','error')}
  });

  // Recent project metadata display.
  const recent=getProjects();
  if(recent.length&&workspaceContent){
    const box=document.createElement('div');box.className='card recent-projects';
    box.innerHTML='<h3>Recent activity</h3>'+recent.slice(0,5).map(p=>`<p class="subtle">${new Date(p.updated).toLocaleString()} · ${String(p.label).replace(/[&<>"]/g,'')}</p>`).join('');
    workspaceContent.append(box);
  }
  document.addEventListener('microMaster:projectSaved',e=>saveProjectRecord(e.detail?.label||'PDF project',e.detail?.details||'Local browser project'));
})();
