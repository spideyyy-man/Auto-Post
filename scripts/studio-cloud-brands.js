// Loaded after studio-cloud-remind.js: separate brands in the app on this computer.
const pageFetch=window.fetch;
// Every request says which brand this tab shows, so two tabs never write into each other.
if(pageFetch)window.fetch=(url,options={})=>pageFetch(url,window.cosBrand&&window.cosBrand!=='main'&&String(url).startsWith('/api/')?{...options,headers:{...options.headers,'x-brand':window.cosBrand}}:options);
const brandUrl=(url)=>window.cosBrand&&window.cosBrand!=='main'?url+(url.includes('?')?'&':'?')+'brand='+window.cosBrand:url;
let brandList=[];
const brandName=()=>brandList.find(b=>b.id===(window.cosBrand||'main'))?.name||'Main brand';
function drawBrandButton(){
 const actions=document.querySelector('.top .actions');if(!window.cosLocal||!actions)return;
 let b=$('brand-switch');
 if(!b){b=document.createElement('button');b.type='button';b.id='brand-switch';b.className='iconbutton';b.dataset.act='brands';b.setAttribute('aria-haspopup','dialog');actions.prepend(b)}
 b.replaceChildren(Object.assign(document.createElement('span'),{textContent:brandName()}));b.setAttribute('aria-label','Brand: '+brandName()+'. Switch or add a brand');
}
async function brandRequest(body){
 const r=await fetch('/api/brands',body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed.');
 brandList=data.brands;drawBrandButton();return data;
}
const brandHref=id=>id==='main'?'/':'/?brand='+encodeURIComponent(id);
function openBrands(){
 const current=window.cosBrand||'main';
 openDialog(closeHead('Brands')+'<p class="muted">Each brand has its own accounts, content, plans, media and backup. The AI connection is shared.</p><ul class="targets">'+
  brandList.map(b=>'<li>'+(b.id===current?'<strong>'+esc(b.name)+' <span class="tag good">Open</span></strong>':'<a class="brand-link" href="'+brandHref(b.id)+'">Switch to '+esc(b.name)+'</a>')+'</li>').join('')+'</ul>'+
  '<form class="stack" data-brand-form="rename"><label>Rename this brand<input name="name" maxlength="40" required value="'+esc(brandName())+'"></label><div class="row"><button type="submit">Rename</button></div></form>'+
  '<form class="stack" data-brand-form="create"><label>New brand<input name="name" maxlength="40" required placeholder="Brand name"></label><div class="row"><button type="submit" class="primary">Create and open</button></div></form><p id="dialog-error" role="alert"></p>','brands');
}
document.addEventListener('click',e=>{
 if(e.target.closest('button')?.dataset.act!=='brands')return;
 e.preventDefault();e.stopImmediatePropagation();openBrands();
},true);
document.addEventListener('submit',async e=>{
 const kind=e.target.dataset?.brandForm;if(!kind)return;
 e.preventDefault();e.stopImmediatePropagation();
 try{
  const data=await brandRequest({action:kind,id:window.cosBrand||'main',name:e.target.elements.name.value});
  if(kind==='create')return window.location.assign(brandHref(data.brand.id));
  openBrands();notify('Brand renamed.');
 }catch(err){$('dialog-error').textContent=err.message}
},true);
// Phones find it under More as well.
const moreBeforeBrands=openMore;
openMore=()=>{moreBeforeBrands();if(window.cosLocal)$('dialog-content').querySelector('.command-list')?.insertAdjacentHTML('beforeend','<button type="button" data-act="brands">Brands</button>')};
const studioBeforeBrands=window.startCloudStudio;
window.startCloudStudio=async()=>{
 const result=await studioBeforeBrands();
 if(window.cosLocal)await brandRequest().catch(()=>notify('The list of brands could not be loaded.'));
 return result;
};
