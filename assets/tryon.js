// NovaCart Virtual Try-On (runs fully in the browser; photos are never uploaded)
(function(){
const cv=document.getElementById('tryCanvas');if(!cv)return;
const $=id=>document.getElementById(id),ctx=cv.getContext('2d'),W=cv.width=600,H=cv.height=800;
let photoHi=null,photo=null,layers=[],active=null,uid=0,drag=null,stream=null;
const wearable=p=>p.cat==='Dresses'||p.cat==='Fashion'||p.cat==='Accessories'||p.id===4;
const preset={1:{x:.5,y:.46,w:.62},2:{x:.76,y:.64,w:.36},4:{x:.5,y:.2,w:.5},5:{x:.5,y:.9,w:.46},7:{x:.5,y:.2,w:.3},9:{x:.5,y:.6,w:.66},10:{x:.5,y:.62,w:.64},11:{x:.5,y:.58,w:.6},12:{x:.5,y:.6,w:.64},13:{x:.5,y:.64,w:.7},14:{x:.5,y:.58,w:.62}};
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));

// ---------- background removal (flood fill from edges) ----------
function cutout(img,tol){
 const s=Math.min(1,500/Math.max(img.naturalWidth,img.naturalHeight)),w=Math.round(img.naturalWidth*s),h=Math.round(img.naturalHeight*s);
 const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(img,0,0,w,h);
 let d;try{d=x.getImageData(0,0,w,h)}catch(e){return{canvas:c,tainted:true}}
 const a=d.data,cor=[0,(w-1)*4,(h-1)*w*4,((h-1)*w+w-1)*4];
 const hasAlpha=cor.every(i=>a[i+3]<20);
 if(tol<=0&&!hasAlpha)return{canvas:c};let br=0,bg=0,bb=0;
 cor.forEach(i=>{br+=a[i];bg+=a[i+1];bb+=a[i+2]});br/=4;bg/=4;bb/=4;
 const t2=tol*tol,near=i=>{const r=a[i]-br,g=a[i+1]-bg,b=a[i+2]-bb;return r*r+g*g+b*b<=t2};
 const seen=new Uint8Array(w*h),st=[];
 const push=p=>{if(!seen[p]&&near(p*4)){seen[p]=1;st.push(p)}};
 if(!hasAlpha){for(let i=0;i<w;i++){push(i);push((h-1)*w+i)}for(let j=0;j<h;j++){push(j*w);push(j*w+w-1)}}
 while(st.length){const p=st.pop(),px=p%w;a[p*4+3]=0;if(px>0)push(p-1);if(px<w-1)push(p+1);if(p>=w)push(p-w);if(p<w*(h-1))push(p+w)}
 x.putImageData(d,0,0);
 let x0=w,y0=h,x1=0,y1=0;for(let j=0;j<h;j++)for(let i=0;i<w;i++)if(a[(j*w+i)*4+3]){if(i<x0)x0=i;if(i>x1)x1=i;if(j<y0)y0=j;if(j>y1)y1=j}
 if(x1<=x0||y1<=y0)return{canvas:c};
 const o=document.createElement('canvas');o.width=x1-x0+1;o.height=y1-y0+1;o.getContext('2d').drawImage(c,x0,y0,o.width,o.height,0,0,o.width,o.height);return{canvas:o};
}

// ---------- drawing ----------
function base(){
 if(photo){ctx.drawImage(photo,0,0);return}
 const g=ctx.createLinearGradient(0,0,0,H);g.addColorStop(0,'#f4f8ef');g.addColorStop(1,'#d5e4cf');ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
 ctx.fillStyle='#c9d9c4';ctx.beginPath();ctx.arc(W/2,250,78,0,7);ctx.fill();
 ctx.beginPath();ctx.ellipse(W/2,560,185,230,0,Math.PI,0);ctx.lineTo(W/2+185,H);ctx.lineTo(W/2-185,H);ctx.fill();
 ctx.fillStyle='#176b4b';ctx.textAlign='center';ctx.font='700 22px Inter,Arial';ctx.fillText('Add your photo to start',W/2,95);
 ctx.fillStyle='#68756e';ctx.font='15px Inter,Arial';ctx.fillText('Stand straight, face the camera, plain background',W/2,125);
}
function drawLayer(l){
 const w=l.w*W,h=w*l.ar;ctx.save();ctx.translate(l.x,l.y);ctx.rotate(l.rot*Math.PI/180);ctx.scale(l.flip?-1:1,1);
 ctx.globalAlpha=l.op;if(l.mult)ctx.globalCompositeOperation='multiply';else{ctx.shadowColor='rgba(0,0,0,.28)';ctx.shadowBlur=16;ctx.shadowOffsetY=6}ctx.drawImage(l.c,-w/2,-h/2,w,h);ctx.restore();
}
function render(exp){
 ctx.clearRect(0,0,W,H);base();layers.forEach(drawLayer);
 if(!exp&&active){const w=active.w*W,h=w*active.ar;ctx.save();ctx.translate(active.x,active.y);ctx.rotate(active.rot*Math.PI/180);
  ctx.strokeStyle='#176b4b';ctx.lineWidth=2;ctx.setLineDash([7,5]);ctx.strokeRect(-w/2,-h/2,w,h);ctx.restore()}
}


// ---------- body detection + auto-fit (MediaPipe Pose, runs in the browser) ----------
let pose=null,poseP=null;
const status=s=>{const e=$('poseStatus');if(e)e.textContent=s};
function loadPose(){
 if(poseP)return poseP;
 const B='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
 poseP=(async()=>{const m=await import(B+'/vision_bundle.mjs'),fs=await m.FilesetResolver.forVisionTasks(B+'/wasm');
  return m.PoseLandmarker.createFromOptions(fs,{baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'},runningMode:'IMAGE',numPoses:1})})();
 poseP.catch(()=>{poseP=null});return poseP;
}
async function detectBody(){
 pose=null;const ph=photo;if(!ph)return;status('Finding your body…');
 try{const lm=await loadPose(),r=lm.detect(ph);if(ph!==photo)return;const p=r.landmarks&&r.landmarks[0];
  if(!p){status('Could not find a body. Try a full-body photo, or place items by hand.');return}
  pose=p.map(q=>({x:q.x*W,y:q.y*H,v:q.visibility==null?1:q.visibility}));
  status('Body found ✓ Items fit to you automatically.');layers.forEach(fit);render();
 }catch(e){status('Auto-fit needs internet. You can still place items by hand.')}
}
function fit(l){
 if(!pose)return;const P=i=>pose[i],ok=i=>P(i)&&P(i).v>.5;
 if(!ok(11)||!ok(12))return;
 const mid=(a,b)=>({x:(P(a).x+P(b).x)/2,y:(P(a).y+P(b).y)/2}),dist=(a,b)=>Math.hypot(P(a).x-P(b).x,P(a).y-P(b).y);
 const tl=(a,b)=>{const A=P(a),B=P(b),[L,R]=A.x<B.x?[A,B]:[B,A];return Math.atan2(R.y-L.y,R.x-L.x)*180/Math.PI};
 const sh=mid(11,12),sw=dist(11,12),tilt=tl(11,12);
 const hip=ok(23)&&ok(24)?mid(23,24):{x:sh.x,y:sh.y+sw*1.5},torso=Math.max(hip.y-sh.y,sw);
 const kn=ok(25)&&ok(26)?mid(25,26):null,an=ok(27)&&ok(28)?mid(27,28):null;
 const id=l.meta.id,cat=(products.find(p=>p.id===id)||{}).cat,set=(x,y,w,r)=>{l.x=x;l.y=y;l.w=clamp(w/W,.1,1.2);l.rot=clamp(r||0,-45,45)};
 if(cat==='Dresses'||id===1){
  const longHem={10:1,13:1}[id];let bottom;
  if(id===1)bottom=hip.y+torso*.2;
  else if(longHem&&an)bottom=an.y-sw*.1;else if(kn)bottom=kn.y+sw*.2;else bottom=hip.y+torso*1.3;
  const t=id===1?.03:.15,h=(bottom-sh.y)/(1-t);set(sh.x,sh.y-t*h+h/2,h/l.ar,tilt);
 }else if(id===7&&ok(2)&&ok(5)){const m=mid(2,5),e=dist(2,5);set(m.x,m.y,e*2.7,tl(2,5))}
 else if(id===4&&ok(7)&&ok(8)){const m=mid(7,8),w=dist(7,8)*1.5;set(m.x,m.y-w*l.ar*.23,w,tl(7,8))}
 else if(id===5&&an){set(an.x,an.y+sw*.05,sw*1.05,0)}
 else if(id===2){const hx=Math.max(P(23).x,P(24).x);set(hx+sw*.3,hip.y+torso*.25,sw*.95,0)}
}

// ---------- photo ----------
function setPhoto(src,sw,sh,mirror){
 const cover=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d'),s=Math.max(w/sw,h/sh),dw=sw*s,dh=sh*s;
  if(mirror){x.translate(w,0);x.scale(-1,1)}x.drawImage(src,(w-dw)/2,(h-dh)/2,dw,dh);return c};
 photo=cover(W,H);photoHi=cover(768,1024);render();detectBody();
}
$('photoInput').addEventListener('change',e=>{const f=e.target.files[0];if(!f)return;const im=new Image();
 im.onload=()=>{setPhoto(im,im.naturalWidth,im.naturalHeight);URL.revokeObjectURL(im.src);toast('Photo added. Now pick an item.')};
 im.onerror=()=>toast('Could not read that image. Try a JPG or PNG.');im.src=URL.createObjectURL(f);e.target.value=''});
function stopCam(){stream?.getTracks().forEach(t=>t.stop());stream=null;$('camBox').style.display='none'}
$('camBtn').addEventListener('click',async()=>{try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user'}});$('camVideo').srcObject=stream;$('camBox').style.display='flex'}catch(e){toast('Camera blocked or unavailable. Upload a photo instead.')}});
$('camShot').addEventListener('click',()=>{const v=$('camVideo');if(!v.videoWidth)return;setPhoto(v,v.videoWidth,v.videoHeight,true);stopCam()});
$('camCancel').addEventListener('click',stopCam);

// ---------- layers ----------
function addLayer(src,meta){
 if(meta.id&&layers.some(l=>l.meta.id===meta.id)){select(layers.find(l=>l.meta.id===meta.id));return}
 const img=new Image(),tried={};img.crossOrigin='anonymous';
 img.onerror=()=>{if(!tried.x){tried.x=1;img.removeAttribute('crossorigin');img.src=src}else toast('Could not load that item')};
 img.onload=()=>{const p=preset[meta.id]||{x:.5,y:.5,w:.45};
  const l={id:++uid,img,meta,tol:(meta.custom||meta.png)?0:40,x:W*p.x,y:H*p.y,w:p.w,rot:0,flip:false,op:1};process(l);fit(l);layers.push(l);select(l);list()};
 img.src=src;
}
function process(l){const r=cutout(l.img,l.tol);l.c=r.canvas;l.ar=l.c.height/l.c.width;l.mult=!!r.tainted||(l.tol===0&&!l.meta.custom&&!l.meta.png)}
function select(l){active=l;sync();render();list()}
function sync(){const on=!!active;['sSize','sRot','sOp','sBg','bFlip','bDel'].forEach(i=>$(i).disabled=!on);
 $('tryHint').style.display=on?'none':'block';if(!on)return;
 $('sSize').value=Math.round(active.w*100);$('sRot').value=active.rot;$('sOp').value=Math.round(active.op*100);$('sBg').value=active.tol;$('bgRow').style.opacity=(active.meta.custom||active.meta.png)?.4:1}
function list(){
 const box=$('tryLayers');let tot=0;
 box.innerHTML=layers.map(l=>{if(l.meta.price)tot+=l.meta.price;return `<div class="tl ${l===active?'on':''}" data-id="${l.id}"><span>${l.meta.name}</span><b>${l.meta.price?money(l.meta.price):'Your item'}</b><button data-del="${l.id}" aria-label="Remove ${l.meta.name}">×</button></div>`}).join('')||'<p class="muted" style="margin:0;font-size:13px">Nothing selected yet.</p>';
 $('tryTotal').textContent=money(tot);$('tryBag').disabled=!layers.some(l=>l.meta.id);
 document.querySelectorAll('.try-item').forEach(b=>b.classList.toggle('on',layers.some(l=>l.meta.id==b.dataset.id)));
}
$('tryLayers').addEventListener('click',e=>{const d=e.target.closest('[data-del]');if(d){remove(+d.dataset.del);return}const r=e.target.closest('[data-id]');if(r)select(layers.find(l=>l.id==r.dataset.id))});
function remove(id){layers=layers.filter(l=>l.id!==id);if(active&&active.id===id)active=layers[layers.length-1]||null;sync();render();list()}

// ---------- items ----------
$('tryItems').innerHTML=products.filter(wearable).map(p=>`<button type="button" class="try-item" data-id="${p.id}"><img src="${p.img}" alt="" loading="lazy"><span>${p.name}</span><b>${money(p.price)}</b></button>`).join('');
$('tryItems').addEventListener('click',e=>{const b=e.target.closest('.try-item');if(!b)return;const p=products.find(x=>x.id==b.dataset.id);addLayer(p.tryon||p.img,{id:p.id,name:p.name,price:p.price,png:!!p.tryon})});
$('itemInput').addEventListener('change',e=>{const f=e.target.files[0];if(!f)return;addLayer(URL.createObjectURL(f),{name:'My item',custom:true});e.target.value=''});

// ---------- controls ----------
const bind=(id,fn)=>$(id).addEventListener('input',()=>{if(!active)return;fn(+$(id).value);render()});
bind('sSize',v=>active.w=v/100);bind('sRot',v=>active.rot=v);bind('sOp',v=>active.op=v/100);
$('sBg').addEventListener('input',()=>{if(!active||active.meta.custom||active.meta.png)return;active.tol=+$('sBg').value;process(active);render()});
$('bFit').addEventListener('click',()=>{if(!pose){detectBody();return}layers.forEach(fit);render()});
$('bFlip').addEventListener('click',()=>{if(active){active.flip=!active.flip;render()}});
$('bDel').addEventListener('click',()=>{if(active)remove(active.id)});
$('bReset').addEventListener('click',()=>{layers=[];active=null;sync();render();list()});

// ---------- drag on canvas ----------
const pos=e=>{const r=cv.getBoundingClientRect();return{x:(e.clientX-r.left)*W/r.width,y:(e.clientY-r.top)*H/r.height}};
function inside(l,p){const dx=p.x-l.x,dy=p.y-l.y,a=-l.rot*Math.PI/180,x=dx*Math.cos(a)-dy*Math.sin(a),y=dx*Math.sin(a)+dy*Math.cos(a),w=l.w*W,h=w*l.ar;return Math.abs(x)<=w/2&&Math.abs(y)<=h/2}
cv.addEventListener('pointerdown',e=>{const p=pos(e),hit=[...layers].reverse().find(l=>inside(l,p));
 if(hit){drag={l:hit,dx:hit.x-p.x,dy:hit.y-p.y};cv.setPointerCapture(e.pointerId);if(active!==hit)select(hit)}else if(active){active=null;sync();render();list()}});
cv.addEventListener('pointermove',e=>{if(!drag)return;const p=pos(e);drag.l.x=p.x+drag.dx;drag.l.y=p.y+drag.dy;render()});
['pointerup','pointercancel'].forEach(t=>cv.addEventListener(t,()=>drag=null));
cv.addEventListener('wheel',e=>{if(!active)return;e.preventDefault();active.w=clamp(active.w*(e.deltaY<0?1.05:.95),.1,1.2);$('sSize').value=Math.round(active.w*100);render()},{passive:false});

// ---------- actions ----------
$('tryBag').addEventListener('click',()=>{const ids=layers.filter(l=>l.meta.id).map(l=>l.meta.id);ids.forEach(id=>{cart[id]=(cart[id]||0)+1});save();openCart();toast(ids.length+' item(s) added to your bag')});
$('tryDownload').addEventListener('click',()=>{render(true);try{const a=document.createElement('a');a.href=cv.toDataURL('image/png');a.download='novacart-tryon.png';a.click()}catch(e){toast('Download blocked for this item image. Use a screenshot instead.')}render()});


// ---------- AI realistic try-on (needs the Node server: npm start) ----------
const box=$('vtBox'),vtBody=$('vtBody');
function showAi(state,msg){
 box.style.display='flex';
 if(state==='loading')vtBody.innerHTML='<div class="vt-spin"></div><p>Creating your look…<br><small>This takes about 20 to 40 seconds.</small></p>';
 else if(state==='error'){vtBody.innerHTML='<p class="vt-err"></p><button class="btn light" id="vtClose" type="button">Close</button>';vtBody.querySelector('.vt-err').textContent=msg;$('vtClose').onclick=()=>box.style.display='none'}
 else{vtBody.innerHTML='<img alt="AI try-on result"><small>AI-generated preview. Real fit may vary.</small><div class="vt-actions"><a class="btn light" id="vtDl" download="novacart-ai-tryon.png">Download</a><button class="btn light" id="vtUse" type="button">Use as my photo</button><button class="btn ghost" id="vtClose" type="button">Close</button></div>';
  const im=vtBody.querySelector('img');im.src=msg;$('vtDl').href=msg;$('vtClose').onclick=()=>box.style.display='none';
  $('vtUse').onclick=()=>{const n=new Image();n.onload=()=>{layers=[];active=null;setPhoto(n,n.naturalWidth,n.naturalHeight);sync();list();box.style.display='none'};n.src=msg}}
}
async function findApi(){for(const b of ['','http://localhost:3000']){try{const r=await fetch(b+'/api/health'),j=await r.json();if(j&&j.ok)return{base:b,ai:j.ai}}catch(e){}}return null}
$('aiBtn').addEventListener('click',async()=>{
 if(!photoHi){toast('Add your photo first');return}
 const items=layers.slice(0,3).map(l=>{if(l.meta.id){const p=products.find(x=>x.id===l.meta.id);return{src:p.img,name:p.name,cat:p.cat}}
  try{return{src:l.c.toDataURL('image/png'),name:l.meta.name,cat:'Clothing'}}catch(e){return null}}).filter(Boolean);
 if(!items.length){toast('Pick an item first');return}
 showAi('loading');const api=await findApi();
 if(!api){showAi('error','The AI server is not running. In the project folder, run: npm start  then open http://localhost:3000');return}
 if(!api.ai){showAi('error','AI key is missing. Add GEMINI_API_KEY to the .env file and restart the server.');return}
 try{const r=await fetch(api.base+'/api/tryon',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({person:photoHi.toDataURL('image/jpeg',.88),items})});
  const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'Try-on failed. Please try again.');showAi('done',j.image)}
 catch(e){showAi('error',e.message)}
});

// open with ?id=
const qid=+new URLSearchParams(location.search).get('id');const q=products.find(p=>p.id===qid);if(q&&wearable(q))addLayer(q.tryon||q.img,{id:q.id,name:q.name,price:q.price,png:!!q.tryon});
sync();list();render();
})();
