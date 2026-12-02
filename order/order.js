const api = 'https://leb-eats-collection.raspy-waterfall-454f.workers.dev';
const $ = id => document.getElementById(id);
const money = pence => new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(pence/100);
const time = value => new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'}).format(new Date(value));
const phone = 'tel:+441163602334';
const basketKey = 'leb.collection.basket.v1';
const pickupKey = 'leb.collection.pickup.v1';
let preferredPickup = '';
try { preferredPickup = sessionStorage.getItem(pickupKey) || ''; } catch {}
let serverTimeOffset = 0;
function nowAtShop() { return Date.now() + serverTimeOffset; }
const dishes = Array.from(document.querySelectorAll('[data-item]'), article => ({
  key: article.dataset.item,
  name: article.querySelector('h3').textContent,
  pence: Number(article.dataset.pence),
  article
}));
let menu = {items:dishes, slots:[], open:false};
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
function change(key, delta, fromBasket=false) {
  if (stage !== 'basket') return;
  const item = menu.items.find(i => i.key === key);
  const limit = Math.min(item.available ?? 10, 10);
  quantities[key] = Math.max(0, Math.min(limit, (quantities[key] || 0) + delta));
  if (delta > 0) measure('basket');
  saveBasket();
  message('');
  draw();
  if (fromBasket) {
    ($('basket-lines').querySelector('button') || $('basket')).focus({preventScroll:true});
  } else {
    const controls = item.article.querySelector('.dish-controls');
    const next = controls.querySelector('[data-delta="'+delta+'"]:not(:disabled)') ||
      controls.querySelector('button:not(:disabled)');
    next?.focus({preventScroll:true});
  }
}
function qtyButton(item, delta, label) {
  const button = el('button', label);
  button.type = 'button';
  button.dataset.delta = String(delta);
  button.setAttribute('aria-label', (delta > 0 ? 'Add one ' : 'Remove one ') + item.name);
  button.disabled = stage !== 'basket' || (delta > 0 && quantities[item.key] >= Math.min(item.available ?? 10, 10));
  button.addEventListener('click', () => change(item.key, delta));
  return button;
}
function draw() {
  const basket = $('basket-lines');
  basket.replaceChildren();
  let subtotal = 0, count = 0, needsPhone = false, hasOfferBox = false;
  for (const item of menu.items) {
    const quantity = quantities[item.key] || 0;
    const controls = item.article.querySelector('.dish-controls');
    const state = [quantity, stage, item.available, item.phoneOnly].join('/');
    item.article.querySelector('.dish-price').textContent = money(item.pence);
    if (controls.dataset.state !== state) {
      controls.dataset.state = state;
      controls.replaceChildren();
      if (item.phoneOnly) controls.append(el('span', 'Phone order', 'phone-only'));
      if (quantity) {
        const step = el('div', undefined, 'step');
        step.append(qtyButton(item,-1,'−'), el('span',String(quantity),'count'), qtyButton(item,1,'+'));
        controls.append(step);
      } else {
        const button = qtyButton(item,1,'Add +');
        button.className = 'add';
        controls.append(button);
      }
    }
    if (!quantity) continue;
    count += quantity;
    subtotal += quantity * item.pence;
    needsPhone ||= item.phoneOnly;
    hasOfferBox ||= /^leb-box-[1-6]$/.test(item.key);
    const line = el('div', undefined, 'basket-line');
    const name = el('span', quantity+' × '+item.name);
    if (item.phoneOnly) name.append(el('small','Phone order','line-status'));
    line.append(name, el('strong', money(quantity*item.pence)));
    if (stage === 'basket') {
      const remove = el('button', '×', 'remove');
      remove.type = 'button';
      remove.setAttribute('aria-label','Remove '+item.name+' from basket');
      remove.addEventListener('click', () => change(item.key,-quantity,true));
      line.append(remove);
    }
    basket.append(line);
  }
  if (!count) basket.append(el('p','Add something from the menu to start your order.','empty'));
  const quoted = quote && stage !== 'basket';
  $('total-label').textContent = quoted ? 'Order total' : hasOfferBox && (!menu.open || needsPhone) ? 'Regular price subtotal' : 'Subtotal';
  $('offer-help').hidden = stage !== 'basket' || !hasOfferBox || (menu.open && !needsPhone);
  $('total').textContent = money(quoted ? quote.amount : subtotal);
  const hasTimes = $('pickup-time').options.length > 1;
  const canPay = menu.open && hasTimes && !needsPhone && menu.items.some(i => !i.phoneOnly);
  $('collection-time').hidden = stage !== 'basket' || !hasTimes;
  $('pickup-label').textContent = canPay ? 'Collection time' : 'Preferred collection time';
  const lead = menu.prepMinutes || 30;
  $('pickup-help').textContent = canPay
    ? 'Choose a time at least '+lead+' minutes after payment.'
    : 'Allow at least '+lead+' minutes after payment. The grill will confirm your time when you call.';
  $('order-form').hidden = stage !== 'basket' || !canPay || !count;
  $('phone-panel').hidden = stage !== 'basket' || Boolean(canPay);
  $('phone-help').textContent = 'Call with your basket to confirm your choices, price and collection time.';
  if (needsPhone && menu.slots.length && menu.items.some(i => !i.phoneOnly)) {
    $('phone-help').textContent = 'Call for the whole basket, or remove the items marked “Phone order” to pay online.';
  }
  $('pay-panel').hidden = stage !== 'card';
  $('basket-count').textContent = String(count);
  $('basket-amount').textContent = money(subtotal);
  $('basket-shortcut').hidden = !count || stage !== 'basket';
  $('back-to-menu').hidden = stage !== 'basket';
}
function rememberPickup(value) {
  preferredPickup = value;
  try {
    if (value) sessionStorage.setItem(pickupKey,value);
    else sessionStorage.removeItem(pickupKey);
  } catch {}
}
function refreshTimes() {
  const select = $('pickup-time');
  const threshold = nowAtShop() + (menu.prepMinutes || 30)*60_000 + (menu.paymentWindowSeconds || 0)*1000;
  const choices = menu.slots.filter(slot => Date.parse(slot) >= threshold);
  const old = preferredPickup;
  const changed = select.options.length !== choices.length+1 || choices.some((slot,i) => select.options[i+1].value !== slot);
  if (changed) {
    select.replaceChildren(new Option('Choose a time',''),...choices.map(slot => new Option(time(slot),slot)));
  }
  const stillAvailable = choices.includes(old);
  select.value = stillAvailable ? old : '';
  if (old && !stillAvailable && Number.isFinite(menu.serverNow)) {
    rememberPickup('');
    message('Your previous collection time is no longer available. Choose a later time.');
  }
  return changed;
}
$('pickup-time').addEventListener('change',event => {rememberPickup(event.target.value);message('');});
function updateTimeChoices() {
  if (stage === 'basket' && menu.slots.length && refreshTimes()) draw();
}
$('pickup-time').addEventListener('focus',updateTimeChoices);
document.addEventListener('visibilitychange',() => {if (!document.hidden) updateTimeChoices();});
setInterval(updateTimeChoices,30_000);
async function loadMenu() {
  let response;
  try { response = await request('/menu'); } catch { response = {}; }
  let open = response.open === true;
  if (open && ['lebeats.uk','www.lebeats.uk'].includes(location.hostname) && response.environment !== 'production') open = false;
  if (Number.isFinite(response.serverNow)) serverTimeOffset = response.serverNow-Date.now();
  const live = new Map((response.items || []).map(item => [item.key,item]));
  menu = {...response, open, slots:response.slots || [], items:dishes.map(dish => {
    const match = open && live.get(dish.key);
    return {...dish, pence:match ? match.pence : dish.pence, available:match?.available, phoneOnly:open && !match};
  })};
  for (const key of Object.keys(quantities)) {
    const item = menu.items.find(i => i.key === key);
    if (!item || !Number.isInteger(quantities[key]) || quantities[key] < 1) delete quantities[key];
    else quantities[key] = Math.min(quantities[key], item.available ?? 10, 10);
  }
  saveBasket();
  const status = $('availability');
  status.replaceChildren();
  if (open && menu.slots.length && menu.items.some(i => !i.phoneOnly)) {
    status.textContent = menu.items.some(i => i.phoneOnly)
      ? 'Items marked “Phone order” can be requested by calling the grill. For other items, choose a collection time at checkout.'
      : 'Choose your food, then pick a collection time at checkout.';
  } else {
    status.append('For collection, ');
    const call = el('a','call 0116 360 2334 to order');
    call.href = phone;
    status.append(call,'.');
  }
  refreshTimes();
  draw();
}
const toolbar = document.querySelector('.menu-tools');
const bar = document.querySelector('.category-bar');
const navigation = $('menu-categories');
const categoryToggle = $('category-toggle');
const query = $('dish-query');
const sections = Array.from(document.querySelectorAll('.category'));
const categoryLinks = Array.from(navigation.querySelectorAll('a'));
const searchable = sections.map(section => ({
  section,
  entries:Array.from(section.querySelectorAll('[data-item]'),article => ({
    article,
    words:[section.querySelector('h2').textContent,article.querySelector('h3').textContent,
      article.querySelector('.dish-copy p')?.textContent || ''].join(' ').toLowerCase()
  }))
}));
toolbar.classList.add('enhanced');
categoryToggle.hidden = false;
$('menu-search').hidden = false;
function closeCategories(restoreFocus=false) {
  if (categoryToggle.getAttribute('aria-expanded') !== 'true') return;
  categoryToggle.setAttribute('aria-expanded','false');
  if (restoreFocus) categoryToggle.focus({preventScroll:true});
}
categoryToggle.addEventListener('click',() => {
  const expanded = categoryToggle.getAttribute('aria-expanded') === 'true';
  categoryToggle.setAttribute('aria-expanded',String(!expanded));
});
document.addEventListener('click',event => {
  if (!navigation.contains(event.target) && !categoryToggle.contains(event.target)) closeCategories();
});
toolbar.addEventListener('focusout',event => {
  if (event.relatedTarget && !navigation.contains(event.relatedTarget) && event.relatedTarget !== categoryToggle) closeCategories();
});
toolbar.addEventListener('keydown',event => {
  if (event.key === 'Escape' && categoryToggle.getAttribute('aria-expanded') === 'true') {
    event.preventDefault();closeCategories(true);
  }
});
function filterMenu(scrollToResults=true) {
  const words = query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  let count = 0;
  for (const group of searchable) {
    let inSection = 0;
    for (const {article,words:description} of group.entries) {
      const match = words.every(word => description.includes(word));
      article.hidden = !match;
      if (match) inSection++;
    }
    group.section.hidden = inSection === 0;
    count += inSection;
  }
  const searching = words.length > 0;
  $('clear-search').hidden = !query.value;
  $('search-feedback').hidden = !searching;
  $('show-menu').hidden = count !== 0;
  $('search-count').textContent = searching ? (count ? count+' '+(count === 1 ? 'dish found' : 'dishes found') : 'No dishes match your search.') : '';
  if (scrollToResults && bar.getBoundingClientRect().top <= 1) {
    (searching ? $('search-feedback') : $('items')).scrollIntoView({block:'start'});
  }
  markCategory();
}
query.addEventListener('input',() => filterMenu());
$('menu-search').addEventListener('submit',event => {
  event.preventDefault();
  query.blur();
  (query.value.trim() ? $('search-feedback') : $('items')).scrollIntoView({block:'start'});
});
function clearSearch() {
  query.value = '';
  filterMenu();
  query.focus({preventScroll:true});
}
$('clear-search').addEventListener('click',clearSearch);
$('show-menu').addEventListener('click',clearSearch);
navigation.addEventListener('click',event => {
  const link = event.target.closest('a');
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (query.value) {query.value='';filterMenu(false);}
  closeCategories();
  const section = document.getElementById(link.hash.slice(1));
  if (location.hash.startsWith('#check=')) {
    event.preventDefault();
    section.scrollIntoView({block:'start'});
  }
  const heading = section.querySelector('h2');
  heading.tabIndex = -1;
  heading.focus({preventScroll:true});
});
window.addEventListener('hashchange',() => {
  if (query.value && sections.some(section => location.hash === '#'+section.id)) {
    query.value='';
    filterMenu(false);
    document.getElementById(location.hash.slice(1)).scrollIntoView({block:'start'});
  }
  requestAnimationFrame(markCategory);
});
let menuPosition = null;
const shortcut = $('basket-shortcut');
shortcut.addEventListener('click',() => {
  menuPosition = window.scrollY;
  closeCategories();
  $('basket').scrollIntoView({block:'start'});
  $('basket').focus({preventScroll:true});
});
$('back-to-menu').addEventListener('click',() => {
  if (menuPosition === null) {
    (query.value.trim() ? $('search-feedback') : $('items')).scrollIntoView({block:'start'});
  } else {
    window.scrollTo(0,menuPosition);
  }
  categoryToggle.focus({preventScroll:true});
  menuPosition = null;
});
new IntersectionObserver(entries => {
  shortcut.classList.toggle('at-basket', entries[0].isIntersecting);
},{rootMargin:'0px 0px -64px 0px'}).observe($('basket'));
let scrollQueued = false;
function markCategory() {
  const top = bar.offsetHeight + 18;
  const visible = sections.filter(section => !section.hidden);
  let active = visible.filter(section => section.getBoundingClientRect().top <= top).pop() || visible[0];
  // A short section near the footer may never reach the sticky navigation.
  if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) {
    const target = visible.find(section => '#'+section.id === location.hash && section.getBoundingClientRect().top >= top-8);
    active = target || visible.at(-1);
  }
  for (const link of categoryLinks) {
    if (active && link.hash === '#'+active.id) link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  }
  scrollQueued = false;
}
document.addEventListener('scroll',() => {
  if (!scrollQueued) {scrollQueued=true;requestAnimationFrame(markCategory);}
},{passive:true});
markCategory();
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
  refreshTimes();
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
    clearPending(true);rememberPickup('');quantities={};saveBasket();quote={amount:data.amount};draw();
    $('basket-title').textContent='Order confirmed';$('basket-lines').replaceChildren();
    message('Paid '+money(data.amount)+'. Collect from 197 Uppingham Road at '+time(data.pickupAt)+'. Reference '+data.reference+'.');
    const home=el('a','Back to LEB EATS');home.href='/';after.append(home);
  } else if(data.state==='failed' || data.state==='quoted') {
    clearPending();message(data.error || (data.state==='failed'?'The payment did not complete. Review your collection time and card details before trying again.':'The payment was not submitted. You can return to your basket.'));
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
  if (Number.isFinite(quote.payBy) && nowAtShop() > quote.payBy) {
    rememberPickup('');await edit();message('Choose a later collection time so the grill has at least 30 minutes after payment.');
    $('pickup-time').focus();return;
  }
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
for(const [key,quantity] of Object.entries(quantities)) {
  if(!dishes.some(item=>item.key===key) || !Number.isInteger(quantity) || quantity<1) delete quantities[key];
  else quantities[key]=Math.min(quantity,10);
}
draw();
await loadMenu();
if(pending) await checkStatus(pending);
