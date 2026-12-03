(() => {
const $ = id => document.getElementById(id);
const state = { sourceBytes:null, sourceDoc:null, sourcePdfJs:null, outputBytes:null, previewPdf:null, currentPreview:0, outputUrl:null, pageCount:0, placements:null, selectedCell:null, editorRows:0, editorCols:0, editorN:0 };
const PAPER = {
 A4:[595.28,841.89], A3:[841.89,1190.55], A5:[419.53,595.28],
 Letter:[612,792], Legal:[612,1008]
};
if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc =
 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

function say(message,kind='') { $('status').textContent=message; $('status').className='status '+kind; }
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
 if(mode()==='auto') return o;
 return {...o,
   front:parseManual($('frontOrder').value,o.n,$('sequenceMode').value==='linear'?null:1,'Front-side order'),
   back:parseManual($('backOrder').value,o.n,$('sequenceMode').value==='linear'?null:0,'Back-side order')
 };
}
function outputDimensions() {
 let [w,h]=PAPER[$('paper').value];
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
     page.drawPage(src,{x,y,width:cellW,height:cellH});
   } else {
     const scale=Math.min(cellW/sw,cellH/sh);
     const dw=sw*scale,dh=sh*scale;
     page.drawPage(src,{x:x+(cellW-dw)/2,y:y+(cellH-dh)/2,width:dw,height:dh});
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
       ev.stopPropagation();setCell({sheet:sheetIndex,side,index},null);compactPlacements();clearSelection();
       state.currentPreview=Math.min(state.currentPreview,state.placements.length*2-1);
       renderEditor();markEditorDirty();
     });
     cell.appendChild(del);
     const canvas=document.createElement('canvas');canvas.setAttribute('aria-label',`Thumbnail of original PDF page ${sourceIndex+1}`);cell.appendChild(canvas);
     const num=document.createElement('div');num.className='page-number';num.textContent=`PDF page ${sourceIndex+1}`;cell.appendChild(num);
     cell.addEventListener('click',()=>swapOrSelect({sheet:sheetIndex,side,index},cell));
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
   state.sourceDoc=doc;state.pageCount=doc.getPageCount();
   $('fileInfo').textContent=`${files.length} input file(s) · ${state.pageCount} combined page(s) · ${files.reduce((n,f)=>n+f.size,0)/1024/1024|0} MB source`;
   $('generate').disabled=false;say('Files imported and combined. Configure the layout, then generate the preview.','ok');
 }catch(err){
   console.error(err);state.sourceBytes=null;$('generate').disabled=true;
   say(err.message||'One or more files could not be imported.','error');
 }
});
$('layout').addEventListener('change',updateLayoutUI);
$('sequenceMode').addEventListener('change',updateLayoutUI);
$('rows').addEventListener('input',updateLayoutUI);
$('cols').addEventListener('input',updateLayoutUI);
document.querySelectorAll('input[name="duplex"]').forEach(el=>el.addEventListener('change',()=>{
 $('manualFields').classList.toggle('hidden',mode()!=='manual');
}));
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
$('utilization').dispatchEvent(new Event('change'));
})();


/* AdSense integration: configure real IDs before enabling.
   Replace the values below with your AdSense publisher ID and ad slot IDs.
   Do not click your own ads or encourage visitors to click them. */
const MICRO_MASTER_ADSENSE = {
  publisherId: "ca-pub-REPLACE_WITH_YOUR_PUBLISHER_ID",
  headerSlot: "REPLACE_WITH_HEADER_SLOT_ID",
  previewSlot: "REPLACE_WITH_PREVIEW_SLOT_ID"
};

(function setupMicroMasterAds() {
  const cfg = MICRO_MASTER_ADSENSE;
  const validPublisher = /^ca-pub-\d{16}$/.test(cfg.publisherId);
  const validSlot = value => /^\d{6,}$/.test(value);
  if (!validPublisher || !validSlot(cfg.headerSlot) || !validSlot(cfg.previewSlot)) return;

  const loader = document.createElement("script");
  loader.async = true;
  loader.crossOrigin = "anonymous";
  loader.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${cfg.publisherId}`;
  document.head.appendChild(loader);

  document.querySelectorAll("[data-adsense-slot]").forEach(ad => {
    ad.innerHTML = "";
    const ins = document.createElement("ins");
    ins.className = "adsbygoogle";
    ins.style.display = "block";
    ins.style.minHeight = "90px";
    ins.setAttribute("data-ad-client", cfg.publisherId);
    ins.setAttribute("data-ad-slot", ad.dataset.adsenseSlot);
    ins.setAttribute("data-ad-format", "auto");
    ins.setAttribute("data-full-width-responsive", "true");
    ad.appendChild(ins);
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  });
})();
