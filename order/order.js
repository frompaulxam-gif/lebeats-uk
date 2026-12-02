const api = 'https://leb-eats-collection.raspy-waterfall-454f.workers.dev';
const $ = id => document.getElementById(id);
const money = pence => new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(pence/100);
const time = value => new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'}).format(new Date(value));
const phone = 'tel:+441163602334';
const basketKey = 'leb.collection.basket.v1';
let menu = {items:[],slots:[],open:false};
let quantities = {};
try {
  const saved=JSON.parse(sessionStorage.getItem(basketKey));
  if(saved && typeof saved==='object' && !Array.isArray(saved)) quantities=saved;
} catch {}
let stage = 'basket';
let quote, card, sdkPromise;
const message = text => { $('message').textContent = text; };
function el(tag,text,className) {
  const node=document.createElement(tag);
  if(text !== undefined) node.textContent=text;
  if(className) node.className=className;
  return node;
}
async function request(path, body) {
  const res=await fetch(api+path,body===undefined?{cache:'no-store'}:{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'
  });
  const data=await res.json();
  if(!res.ok) { const error=new Error(data.error || 'Please try again.');error.status=res.status;throw error; }
  return data;
}
const measured = new Set();
function measure(event) {
  if(measured.has(event) || document.visibilityState!=='visible' || navigator.globalPrivacyControl || navigator.doNotTrack==='1') return;
  try { if(localStorage.getItem('lebeats.measurement.off')==='1') return; } catch {return;}
  let source='direct';
  if(document.referrer) {
    const refer=new URL(document.referrer);
    source=refer.origin===location.origin ? ({'/':'home','/menu.html':'menu'}[refer.pathname]||'other') : 'other';
  }
  measured.add(event);
  fetch(api+'/activity',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({event,source}),
    credentials:'omit',referrerPolicy:'no-referrer',keepalive:true}).catch(()=>{});
}
document.addEventListener('visibilitychange',()=>measure('view'));
document.addEventListener('click',event=>{if(event.isTrusted && event.target.closest('a[href^="tel:"]')) measure('call');});
function saveBasket() { try {sessionStorage.setItem(basketKey,JSON.stringify(quantities));} catch {} }
function lines() {return menu.items.filter(i=>quantities[i.key]>0).map(i=>({key:i.key,quantity:quantities[i.key]}));}
function change(key,delta) {
  if(stage!=='basket') return;
  const item=menu.items.find(i=>i.key===key);
  quantities[key]=Math.max(0,Math.min(Math.min(item.available??10,10),(quantities[key]||0)+delta));
  if(delta>0) measure('basket');
  saveBasket();message('');draw();
  const next=$('items').querySelector('[data-key="'+key+'"][data-delta="'+delta+'"]:not(:disabled)') ||
    $('items').querySelector('[data-key="'+key+'"]:not(:disabled)');
  next?.focus({preventScroll:true});
}
function qtyButton(item,delta,label) {
  const b=el('button',label);b.type='button';b.dataset.key=item.key;b.dataset.delta=String(delta);
  b.setAttribute('aria-label',(delta>0?'Add one ':'Remove one ')+item.name);
  b.disabled=stage!=='basket'||(delta>0 && quantities[item.key]>=Math.min(item.available??10,10));
  b.addEventListener('click',()=>change(item.key,delta));return b;
}
function draw() {
  const items=$('items'),basket=$('basket-lines');items.replaceChildren();basket.replaceChildren();
  let subtotal=0;
  for(const item of menu.items) {
    const n=quantities[item.key] || 0;
    const article=el('article',undefined,'dish');
    const foot=el('div',undefined,'dish-foot');
    foot.append(el('strong',money(item.pence)));
    if(n) {
      const step=el('div',undefined,'step');
      step.append(qtyButton(item,-1,'−'),el('span',String(n),'count'),qtyButton(item,1,'+'));
      foot.append(step);
      const line=el('div',undefined,'basket-line');
      line.append(el('span',n+' × '+item.name),el('strong',money(n*item.pence)));
      basket.append(line);subtotal+=n*item.pence;
    } else {
      const b=qtyButton(item,1,'Add +');b.className='add';foot.append(b);
    }
    article.append(el('h3',item.name),el('p',item.description),foot);items.append(article);
  }
  if(!menu.items.length) items.append(el('p','No platters are available for online collection at the moment.'));
  if(!subtotal) basket.append(el('p','Choose a platter to add it here.'));
  $('total-label').textContent=quote&&stage!=='basket'?'Order total':'Subtotal';
  $('total').textContent=money(quote&&stage!=='basket'?quote.amount:subtotal);
  const canOrder=menu.open && menu.slots?.length && menu.items.length;
  $('order-form').hidden=stage!=='basket'||!canOrder||!subtotal;
  $('phone-panel').hidden=stage!=='basket'||Boolean(canOrder);
  $('pay-panel').hidden=stage!=='card';
}
async function loadMenu() {
  try {menu=await request('/menu');}
  catch {
    let items=[];
    try {items=await (await fetch('./menu.json')).json();} catch {}
    menu={open:false,items,slots:[]};
  }
  if(menu.open && ['lebeats.uk','www.lebeats.uk'].includes(location.hostname) && menu.environment!=='production') menu.open=false;
  menu.slots??=[];
  for(const key of Object.keys(quantities)) {
    const item=menu.items.find(i=>i.key===key);
    if(!item||!Number.isInteger(quantities[key])||quantities[key]<1) delete quantities[key];
    else quantities[key]=Math.min(quantities[key],item.available??10,10);
  }
  saveBasket();
  const status=$('availability');status.replaceChildren();
  if(menu.open && menu.slots.length && menu.items.length) status.textContent='Order online and choose an available collection time below.';
  else {
    status.append(menu.open?'Online collection is unavailable at the moment. ':'Online payments are not open yet. ');
    const call=el('a','Call 0116 360 2334 to order');call.href=phone;status.append(call,'.');
  }
  const select=$('pickup-time'),old=select.value;
  select.replaceChildren(new Option('Choose a time',''),...menu.slots.map(s=>new Option(time(s),s)));
  if(menu.slots.includes(old)) select.value=old;
  draw();
}
async function attachCard() {
  if(!sdkPromise) {
    sdkPromise=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src=menu.environment==='sandbox'?'https://sandbox.web.squarecdn.com/v1/square.js':'https://web.squarecdn.com/v1/square.js';
      script.onload=()=>resolve(window.Square);
      script.onerror=()=>{script.remove();sdkPromise=null;reject(new Error('The secure card form could not load. Please try again.'));};
      document.head.append(script);
    });
  }
  const sdk=await sdkPromise;
  card=await sdk.payments(menu.applicationId,menu.locationId).card();
  await card.attach('#card');
}
async function destroyCard() {
  if(card) { try {await card.destroy();} catch {} card=null; }
  $('card').replaceChildren();
}
function setPending(id) {
  try {sessionStorage.setItem('leb.collection.pending',id);} catch {}
  history.replaceState(null,'','#check='+id);
}
function clearPending(keepLink=false) {
  try {sessionStorage.removeItem('leb.collection.pending');} catch {}
  if(!keepLink) history.replaceState(null,'',location.pathname+location.search);
}
function pendingId() {
  const hash=location.hash.match(/^#check=([a-f0-9-]{36})$/i);
  if(hash) return hash[1];
  try {return sessionStorage.getItem('leb.collection.pending');} catch {return null;}
}
async function edit() {
  await destroyCard();quote=null;stage='basket';$('after').hidden=true;message('');await loadMenu();
}
$('edit').addEventListener('click',edit);
$('review').addEventListener('click',async()=>{
  if(stage!=='basket') return;
  const name=$('customer').value.trim(),pickupAt=$('pickup-time').value;
  if(!name){message('Enter your name for collection.');$('customer').focus();return;}
  if(!pickupAt){message('Choose a collection time.');$('pickup-time').focus();return;}
  measure('review');
  const basket=lines();stage='loading';draw();message('Checking your order total…');
  try {
    quote=await request('/quote',{name,pickupAt,items:basket});
    quote.name=name;
    stage='card';draw();$('pay').disabled=true;$('edit').disabled=true;
    $('summary').textContent=name+' · '+time(pickupAt);
    await attachCard();
    $('pay').textContent='Pay '+money(quote.amount);$('pay').disabled=false;$('edit').disabled=false;
    message('');$('pay-panel').scrollIntoView({block:'nearest'});
  } catch(e) {
    await edit();$('edit').disabled=false;message(e.message || 'The card form is unavailable. Please call the grill.');
  }
});
function action(label,fn) {
  const b=el('button',label,'secondary');b.type='button';b.addEventListener('click',fn);return b;
}
async function displayResult(data,id) {
  stage='result';await destroyCard();draw();const after=$('after');after.hidden=false;after.replaceChildren();
  if(data.state==='paid') {
    clearPending(true);quantities={};saveBasket();quote={amount:data.amount};draw();
    $('basket-title').textContent='Order confirmed';$('basket-lines').replaceChildren();
    message('Paid '+money(data.amount)+'. Collect from 197 Uppingham Road at '+time(data.pickupAt)+'. Reference '+data.reference+'.');
    const home=el('a','Back to LEB EATS');home.href='/';after.append(home);
  } else if(data.state==='failed' || data.state==='quoted') {
    clearPending();message(data.state==='failed'?'The payment did not complete. Please check your card details before trying again.':'The payment was not submitted. You can return to your basket.');
    after.append(action('Return to basket',edit));
  } else {
    message('Checking your payment. Please keep this reference and check the result before placing another order: '+id.slice(0,8).toUpperCase()+'.');
    after.append(action('Check payment status',()=>checkStatus(id)));
    const call=el('a','Call the grill');call.href=phone;after.append(call);
  }
}
async function checkStatus(id) {
  const after=$('after');for(const b of after.querySelectorAll('button')) b.disabled=true;
  try {
    let result=await request('/status',{id});
    if(result.state==='quoted') result=await request('/abandon',{id});
    await displayResult(result,id);
  }
  catch {await displayResult({state:'unknown'},id);}
}
$('pay').addEventListener('click',async()=>{
  if(stage!=='card' || !card) return;
  stage='tokenizing';$('pay').disabled=true;$('edit').disabled=true;message('Checking your card…');
  let token;
  try {
    const [givenName,...rest]=quote.name.split(/\s+/);
    const result=await card.tokenize({amount:(quote.amount/100).toFixed(2),currencyCode:'GBP',intent:'CHARGE',
      customerInitiated:true,sellerKeyedIn:false,billingContact:{givenName,...(rest.length?{familyName:rest.join(' ')}:{})}});
    if(result.status!=='OK') throw new Error();
    token=result.token;
  } catch {
    stage='card';$('pay').disabled=false;$('edit').disabled=false;message('Card details were not verified. Check them and try again.');return;
  }
  const id=quote.id;setPending(id);message('Confirming your order…');
  try {await displayResult(await request('/pay',{id,token}),id);}
  catch(e) {
    if(e.status===409) {clearPending();await edit();message(e.message);}
    else await checkStatus(id);
  } finally {$('edit').disabled=false;}
});
const pending=pendingId();
measure('view');
if(pending) stage='result';
await loadMenu();
if(pending) await checkStatus(pending);
