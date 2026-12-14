const api = 'https://leb-eats-collection.raspy-waterfall-454f.workers.dev';
const privateTrial = new URLSearchParams(location.search).get('checkout-test') === '1';
let trialKey = '';
if (privateTrial) {
  const supplied = /^#trial=([a-f0-9]{64})$/.exec(location.hash);
  if (supplied) {
    trialKey = supplied[1];
    try {sessionStorage.setItem('leb.privateTrial',trialKey);} catch {}
    history.replaceState(null,'',location.pathname+location.search);
  } else {
    try {trialKey = sessionStorage.getItem('leb.privateTrial') || '';} catch {}
  }
}
const $ = id => document.getElementById(id);
const money = pence => new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(pence/100);
const time = value => new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'}).format(new Date(value));
const shopDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'});
const dayLabel = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',weekday:'long',day:'numeric',month:'short'});
const slotLabel = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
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
  article,
  featured: document.querySelector('[data-featured="'+article.dataset.item+'"]')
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
  const headers=privateTrial ? {Authorization:'Bearer '+trialKey} : {};
  const res=await fetch(api+(privateTrial?'/private-trial':'')+path,body===undefined?{cache:'no-store',headers,redirect:'error'}:{
    method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',redirect:'error'
  });
  const data=await res.json();
  if(!res.ok) { const error=new Error(data.error || 'Please try again.');error.status=res.status;throw error; }
  return data;
}
let skipStamp=false, stampMember=null, stampLoading=false, stampError=false, stampRevision=0;
function offersStamps() {
  return !privateTrial && menu.open && menu.stampMinimum===750 && location.origin==='https://lebeats.uk';
}
async function refreshStampMember() {
  const revision=++stampRevision;
  stampMember=null; stampError=false; stampLoading=offersStamps();
  if (!stampLoading) return;
  draw();
  try {
    const {member}=await Promise.race([window.api('session'),new Promise((_,reject)=>setTimeout(reject,6000))]);
    if(revision===stampRevision) stampMember=member;
  } catch(e) {
    if(revision===stampRevision) stampError=e?.status!==401;
  } finally {
    if(revision===stampRevision) {stampLoading=false;draw();}
  }
}
function drawStamp(canPay,count,subtotal) {
  const show=offersStamps() && canPay && count>0 && stage==='basket';
  $('stamp-box').hidden=!show;
  $('review').disabled=show && stampLoading;
  $('review').textContent=show && (skipStamp || !stampMember) && !stampLoading ? 'Continue as guest' : 'Continue to payment';
  if(!show) return;
  $('stamp-actions').hidden=stampLoading || Boolean(stampMember);
  $('stamp-guest').hidden=!stampMember;
  $('stamp-guest').textContent=skipStamp?'Use my loyalty card':'Continue without a stamp';
  $('stamp-title').textContent=stampMember ? 'Loyalty card · '+stampMember.name : 'Earn a collection stamp';
  const extra=menu.stampMinimum-subtotal;
  $('stamp-detail').textContent=skipStamp && stampMember ? 'Guest checkout. No stamp will be added.' : stampLoading ? 'Checking your card…' :
    stampError ? 'We couldn’t check your card. Sign in again or continue without a stamp.' :
    !stampMember ? 'Sign in before paying to earn a stamp on £7.50 or more. Guests don’t earn stamps.' :
    extra>0 ? 'Add at least '+money(extra)+' more. Your final total must be £7.50 or more.' :
    'You’ll earn a stamp at pickup if your final total is £7.50 or more.';
}
$('stamp-guest').addEventListener('click',()=>{skipStamp=!skipStamp;draw();});
$('stamp-actions').addEventListener('click',()=>{saveBasket();saveChoices();});
window.addEventListener('pageshow',e=>{if(e.persisted && stage==='basket') refreshStampMember();});
window.addEventListener('storage',e=>{
  if(e.key!=='leb.account.changed') return;
  if(stage==='basket') refreshStampMember();
  else if(stage==='card') edit().then(()=>message('Your sign-in changed. Check your card before paying.'));
});
const measured = new Set();
function measure(event) {
  if(privateTrial) return;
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
const preferences = new Map();
function portions(item) {
  if (!preferences.has(item.key)) preferences.set(item.key, []);
  const units = preferences.get(item.key);
  units.length = quantities[item.key] || 0;
  for (let i = 0; i < units.length; i++) {
    if (!units[i]) units[i] = new Set();
  }
  return units;
}
function lines() {
  return menu.items.filter(item => quantities[item.key] > 0).map(item => ({
    key:item.key, quantity:quantities[item.key],
    selections:portions(item).map(unit => [...unit])
  }));
}
const choicesKey='leb.collection.choices.v1';
try {
  const chosen=JSON.parse(sessionStorage.getItem(choicesKey));
  for(const [key,values] of Object.entries(chosen||{})) {
    if(quantities[key] && Array.isArray(values)) preferences.set(key,values.map(v=>new Set(v)));
  }
} catch {}
function saveChoices(){
  try {sessionStorage.setItem(choicesKey,JSON.stringify(Object.fromEntries(lines().map(l=>[l.key,l.selections]))));} catch {}
}
function optionControls(item, basket) {
  if (!item.groups?.length) return 0;
  let extras = 0;
  const labels = {'Protein Addition':'Extra chicken', 'Mix':'Chips or rice', 'Rice Choice':'Rice',
    'Sauce Seperation':'Sauce serving', 'Drink Choice':'Drink', 'Sauce Choice (Sauce Tubs)':'Sauce'};
  const units = portions(item);
  units.forEach((unit, index) => {
    const panel = el('fieldset', undefined, 'options');
    const heading = units.length > 1 ? item.name+' '+(index+1) : item.name;
    panel.append(el('legend', heading+' options'));
    const mix = item.groups.find(group => group.name === 'Mix');
    const chipsOnly = mix?.options.some(option => option.name === 'Just Chips' && unit.has(option.id));
    for (const group of item.groups) {
      const rice = group.name === 'Rice Choice';
      const skipRice = rice && group.options.find(option => option.name === 'N/A');
      if (skipRice) {
        if (chipsOnly) {
          group.options.forEach(option => unit.delete(option.id));
          unit.add(skipRice.id);
          continue;
        }
        unit.delete(skipRice.id);
      }
      const selected = group.options.filter(option => unit.has(option.id));
      for (const option of selected) extras += option.pence;
      if (stage !== 'basket') {
        if (selected.length) panel.append(el('div',selected.map(option=>option.name).join(', ')));
        continue;
      }
      const label = labels[group.name] || group.name;
      const count = Math.min(group.max,selected.length+1);
      for (let n = 0; n < count; n++) {
        const required = n < group.min;
        const title = group.max > 1 ? 'Sauce '+(n+1) : label;
        const field = el('label', title+(required ? '' : ' (optional)'));
        const select = el('select');
        select.required = required;
        select.id = [item.key,index,item.groups.indexOf(group),n].join('-');
        select.add(new Option(required ? 'Choose…' : 'None',''));
        for (const option of group.options) {
          if (option === skipRice || (unit.has(option.id) && option !== selected[n])) continue;
          const text = option.name.replace('Mayo Saucw','Mayo Sauce').replace('Mayo Sauce Rub','Mayo Sauce Tub');
          select.add(new Option(text+(option.pence ? ' +'+money(option.pence) : ''),option.id));
        }
        select.value = selected[n]?.id || '';
        select.addEventListener('change', () => {
          if (selected[n]) unit.delete(selected[n].id);
          if (select.value) unit.add(select.value);
          message('');
          draw();
          saveChoices();
          $(select.id)?.focus({preventScroll:true});
        });
        field.append(select);
        panel.append(field);
      }
    }
    basket.append(panel);
  });
  return extras;
}
function change(key, delta, fromBasket=false, origin=null) {
  if (stage !== 'basket') return;
  const item = menu.items.find(i => i.key === key);
  const limit = Math.min(item.available ?? 10, 10);
  quantities[key] = Math.max(0, Math.min(limit, (quantities[key] || 0) + delta));
  portions(item);
  if (delta > 0) measure('basket');
  saveBasket();
  message('');
  draw();
  saveChoices();
  if (fromBasket) {
    ($('basket-lines').querySelector('button') || $('basket')).focus({preventScroll:true});
  } else {
    const controls = (origin || item.article).querySelector('.dish-controls');
    const next = controls.querySelector('[data-delta="'+delta+'"]:not(:disabled)') ||
      controls.querySelector('button:not(:disabled)');
    next?.focus({preventScroll:true});
  }
}
function qtyButton(item, delta, label, card) {
  const button = el('button', label);
  button.type = 'button';
  button.dataset.delta = String(delta);
  button.setAttribute('aria-label', (delta > 0 ? 'Add one ' : 'Remove one ') + item.name + (card === item.featured ? ' from best sellers' : ''));
  button.disabled = stage !== 'basket' || (delta > 0 && (quantities[item.key] || 0) >= Math.min(item.available ?? 10, 10));
  button.addEventListener('click', () => change(item.key, delta, false, card));
  return button;
}
function drawDish(item, card, quantity) {
  const controls = card.querySelector('.dish-controls');
  const state = [quantity, stage, item.available, item.phoneOnly].join('/');
  card.querySelector('.dish-price').textContent = money(item.pence);
  if (controls.dataset.state !== state) {
    controls.dataset.state = state;
    controls.replaceChildren();
    if (item.available === 0) {
      controls.append(el('span', 'Sold out', 'phone-only'));
      return;
    }
    if (item.phoneOnly) controls.append(el('span', 'Phone order', 'phone-only'));
    if (quantity) {
      const step = el('div', undefined, 'step');
      step.append(qtyButton(item,-1,'−',card), el('span',String(quantity),'count'), qtyButton(item,1,'+',card));
      controls.append(step);
    } else {
      const button = qtyButton(item,1,'Add',card);
      button.className = 'add';
      controls.append(button);
    }
  }
}
function draw() {
  const basket = $('basket-lines');
  basket.replaceChildren();
  let subtotal = 0, count = 0, needsPhone = false, hasOfferBox = false;
  for (const item of menu.items) {
    const quantity = quantities[item.key] || 0;
    drawDish(item,item.article,quantity);
    if (item.featured) drawDish(item,item.featured,quantity);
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
    const extras = optionControls(item, basket);
    subtotal += extras;
    line.querySelector('strong').textContent = money(quantity*item.pence + extras);
  }
  if (!count) basket.append(el('p','Add something from the menu to start your order.','empty'));
  const quoted = quote && stage !== 'basket';
  $('total-label').textContent = quoted ? 'Order total' : hasOfferBox && (!menu.open || needsPhone) ? 'Regular price subtotal' : 'Subtotal';
  $('offer-help').hidden = stage !== 'basket' || !hasOfferBox || (menu.open && !needsPhone);
  $('total').textContent = money(quoted ? quote.amount : subtotal);
  const hasTimes = $('pickup-time').options.length > 1;
  const hasAvailableDates = hasTimes || $('pickup-date').options.length > 1;
  const canPay = menu.open && hasAvailableDates && !needsPhone && menu.items.some(i => !i.phoneOnly && i.available !== 0);
  drawStamp(canPay,count,subtotal);
  $('collection-time').hidden = stage !== 'basket';
  $('pickup-label').textContent = canPay ? 'Collection time' : 'Preferred collection time';
  const lead = menu.prepMinutes || 30;
  $('pickup-help').textContent = canPay
    ? 'Choose a time at least '+lead+' minutes after payment.'
    : 'Tell the grill your preferred date and time when you call. Allow at least '+lead+' minutes after payment.';
  if (!hasTimes) {
    $('pickup-help').textContent = hasAvailableDates ? 'Choose another date to see collection times.' : 'Call the grill to check collection times.';
  }
  $('order-form').hidden = stage !== 'basket' || !canPay || !hasTimes || !count;
  $('phone-panel').hidden = stage !== 'basket' || Boolean(canPay);
  $('phone-help').textContent = 'Call with your basket to place your order and confirm the price.';
  if (needsPhone && menu.slots.length && menu.items.some(i => !i.phoneOnly && i.available !== 0)) {
    $('phone-help').textContent = 'Call for the whole basket, or remove the items marked “Phone order” to pay online.';
  }
  if (!hasTimes) $('phone-help').textContent += ' Allow at least '+lead+' minutes after payment.';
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
function updateOptions(select, choices) {
  const unchanged = select.options.length === choices.length && choices.every(([value,label],index) =>
    select.options[index].value === value && select.options[index].text === label);
  if (unchanged) return false;
  select.replaceChildren(...choices.map(([value,label]) => new Option(label,value)));
  return true;
}
function refreshTimes() {
  const dateSelect = $('pickup-date'), timeSelect = $('pickup-time');
  const now = nowAtShop(), today = shopDay.format(now);
  dateSelect.disabled = !menu.hasSchedule;
  if (!menu.hasSchedule) {
    const datesChanged = updateOptions(dateSelect,[[today,'Today']]);
    const timesChanged = updateOptions(timeSelect,[['','Call for available times']]);
    timeSelect.disabled = true;
    return datesChanged || timesChanged;
  }
  const threshold = now + (menu.prepMinutes || 30)*60_000 + (menu.paymentWindowSeconds || 0)*1000;
  const byDate = new Map([[today,[]]]);
  for (const slot of menu.slots) {
    const stamp = Date.parse(slot);
    if (!Number.isFinite(stamp) || stamp < threshold) continue;
    const day = shopDay.format(stamp);
    if (!byDate.has(day)) byDate.set(day,[]);
    byDate.get(day).push(slot);
  }
  const savedStamp = Date.parse(preferredPickup);
  const preferredDay = dateSelect.value || (Number.isFinite(savedStamp) ? shopDay.format(savedStamp) : today);
  const selectedDay = byDate.has(preferredDay) ? preferredDay : today;
  const dates = [...byDate].map(([day,slots]) => [day,day === today ? 'Today' : dayLabel.format(Date.parse(slots[0]))]);
  const datesChanged = updateOptions(dateSelect,dates);
  dateSelect.value = selectedDay;
  const slots = byDate.get(selectedDay);
  const placeholder = slots.length ? 'Choose a time' : 'No times available today';
  const times = [['',placeholder],...slots.map(slot => [slot,slotLabel.format(Date.parse(slot))])];
  const timesChanged = updateOptions(timeSelect,times);
  timeSelect.disabled = slots.length === 0;
  if (preferredPickup && !slots.includes(preferredPickup)) {
    rememberPickup('');
    message('Your previous collection time is no longer available. Choose a later time.');
  }
  timeSelect.value = preferredPickup;
  return datesChanged || timesChanged;
}
$('pickup-date').addEventListener('change',() => {
  rememberPickup('');
  message('');
  refreshTimes();
  draw();
});
$('pickup-time').addEventListener('change',event => {rememberPickup(event.target.value);message('');});
function updateTimeChoices() {
  if (stage === 'basket' && refreshTimes()) draw();
}
$('pickup-date').addEventListener('focus',updateTimeChoices);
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
  menu = {...response, open, hasSchedule:Array.isArray(response.slots), slots:response.slots || [], items:dishes.map(dish => {
    const match = open && live.get(dish.key);
    return {...dish, groups:match?.groups, pence:match ? match.pence : dish.pence, available:match?.available, phoneOnly:open && !match};
  })};
  for (const key of Object.keys(quantities)) {
    const item = menu.items.find(i => i.key === key);
    if (!item || item.available === 0 || !Number.isInteger(quantities[key]) || quantities[key] < 1) delete quantities[key];
    else quantities[key] = Math.min(quantities[key], item.available ?? 10, 10);
  }
  saveBasket();
  const status = $('availability');
  status.replaceChildren();
  if (open && menu.slots.length && menu.items.some(i => !i.phoneOnly && i.available !== 0)) {
    status.textContent = menu.items.some(i => i.phoneOnly)
      ? 'Choose your food, customise it in your basket and pay online for collection. Items marked “Phone order” are available by phone only.'
      : 'Choose your food, then pick a collection time at checkout.';
  } else {
    status.append('For collection, build your basket and ');
    const call = el('a','call 0116 360 2334 to order');
    call.href = phone;
    status.append(call,'.');
  }
  refreshTimes();
  refreshStampMember();
  if(!stampLoading) draw();
}
const navigation = document.querySelector('.categories');
const bar = navigation.parentElement;
const sections = Array.from(document.querySelectorAll('.category'));
const links = Array.from(navigation.querySelectorAll('a'));
const featuredList = $('featured-list');
const previousDish = $('featured-prev');
const nextDish = $('featured-next');
function updateRail() {
  const maximum = featuredList.scrollWidth - featuredList.clientWidth;
  previousDish.parentElement.hidden = maximum <= 2;
  previousDish.disabled = featuredList.scrollLeft <= 2;
  nextDish.disabled = featuredList.scrollLeft >= maximum - 2;
}
function moveRail(direction) {
  const first = featuredList.children[0], second = featuredList.children[1];
  const distance = second.offsetLeft - first.offsetLeft;
  featuredList.scrollBy({left:direction * distance,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
}
previousDish.addEventListener('click',() => moveRail(-1));
nextDish.addEventListener('click',() => moveRail(1));
featuredList.addEventListener('scroll',updateRail,{passive:true});
new ResizeObserver(updateRail).observe(featuredList);

const findToggle = $('find-toggle'), searchPanel = $('menu-search'), searchInput = $('find-dish');
findToggle.hidden = false;
function closeSearch() {
  searchPanel.hidden = true;
  findToggle.setAttribute('aria-expanded','false');
}
findToggle.addEventListener('click',() => {
  if (!searchPanel.hidden) return closeSearch();
  searchPanel.hidden = false;
  findToggle.setAttribute('aria-expanded','true');
  searchInput.focus();
});
searchPanel.addEventListener('keydown',event => {
  if (event.key === 'Escape') {closeSearch();findToggle.focus();}
});
searchInput.addEventListener('input',() => {
  const terms = searchInput.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const results = $('dish-matches');
  results.replaceChildren();
  const matches = terms.length ? dishes.filter(dish => {
    const description = dish.article.querySelector('p')?.textContent || '';
    const category = dish.article.closest('section').querySelector('h2').textContent;
    const searchable = [dish.name,description,category].join(' ').toLowerCase();
    return terms.every(term => searchable.includes(term));
  }) : [];
  $('search-count').textContent = !terms.length ? '' : matches.length ? matches.length + (matches.length === 1 ? ' dish found' : ' dishes found') : 'No dishes found. Try another name or ingredient.';
  for (const dish of matches) {
    const result = el('button',dish.name);
    result.type = 'button';
    result.addEventListener('click',() => {
      closeSearch();
      const heading = dish.article.querySelector('h3');
      heading.tabIndex = -1;
      dish.article.scrollIntoView({block:'start'});
      heading.focus({preventScroll:true});
    });
    const row = el('li');
    row.append(result);
    results.append(row);
  }
});
let browsingPosition = null;
const shortcut = $('basket-shortcut');
shortcut.addEventListener('click',() => {
  browsingPosition = window.scrollY;
  $('basket').scrollIntoView({block:'start'});
  $('basket').focus({preventScroll:true});
});
$('back-to-menu').addEventListener('click',() => {
  const link = navigation.querySelector('[aria-current]') || links[0];
  if (browsingPosition === null) {
    const target = sections.find(section => '#'+section.id === location.hash) || sections[0];
    target.scrollIntoView({block:'start'});
  } else {
    window.scrollTo(0,browsingPosition);
  }
  markCategory();
  (navigation.querySelector('[aria-current]') || link).focus({preventScroll:true});
  browsingPosition = null;
});
new IntersectionObserver(entries => {
  shortcut.classList.toggle('at-basket',entries[0].isIntersecting);
},{rootMargin:'0px 0px -64px 0px'}).observe($('basket'));
navigation.addEventListener('click',event => {
  const link = event.target.closest('a');
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  closeSearch();
  const section = document.getElementById(link.hash.slice(1));
  if (location.hash.startsWith('#check=')) {
    event.preventDefault();
    section.scrollIntoView({block:'start'});
  }
  const heading = section.querySelector('h2');
  heading.tabIndex = -1;
  heading.focus({preventScroll:true});
});
let menuNavHeight = 0, scrollQueued = false;
function markCategory() {
  const top = menuNavHeight + 18;
  let active = sections.filter(section => section.getBoundingClientRect().top <= top).pop() || sections[0];
  const atPageEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
  if (atPageEnd) {
    const target = sections.find(section => '#'+section.id === location.hash && section.getBoundingClientRect().top >= top-8);
    active = target || sections.at(-1);
  }
  const basketTop = $('basket').getBoundingClientRect().top;
  const basketIsCurrent = getComputedStyle($('basket')).position === 'static' && (basketTop <= top || (atPageEnd && basketTop < window.innerHeight));
  for (const link of links) {
    if (!basketIsCurrent && link.hash === '#'+active.id) link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  }
  scrollQueued = false;
}
function sizeNavigation() {
  menuNavHeight = getComputedStyle(bar).position === 'sticky' ? bar.offsetHeight : 0;
  document.documentElement.style.setProperty('--menu-nav-height',menuNavHeight+'px');
  markCategory();
}
new ResizeObserver(sizeNavigation).observe(bar);
window.addEventListener('resize',sizeNavigation);
window.addEventListener('hashchange',() => requestAnimationFrame(markCategory));
document.addEventListener('scroll',() => {
  if (!scrollQueued) {scrollQueued=true;requestAnimationFrame(markCategory);}
},{passive:true});
sizeNavigation();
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
  if(stage!=='basket' || stampLoading) return;
  refreshTimes();
  const missing = $('basket-lines').querySelector('select:invalid');
  if (missing) {
    message('Choose your options before continuing.');
    missing.focus();
    missing.reportValidity();
    return;
  }
  const name=$('customer').value.trim(),pickupAt=$('pickup-time').value;
  if(!name){message('Enter your name for collection.');$('customer').focus();return;}
  if(!pickupAt){
    draw();
    const noTimes = $('pickup-time').disabled;
    message(noTimes ? 'Choose another collection date.' : 'Choose a collection time.');
    $(noTimes ? 'pickup-date' : 'pickup-time').focus();
    return;
  }
  measure('review');
  const basket=lines();stage='loading';draw();message('Checking your order total…');
  try {
    const member=offersStamps() && !skipStamp ? stampMember : null;
    const stampPass=member ? (await Promise.race([
      window.api('collection-pass',{memberId:member.id}),
      new Promise((_,reject)=>setTimeout(()=>reject(Error('Card check timed out. Try again or continue without a stamp.')),6000))
    ])).pass : undefined;
    if(member && !stampPass) throw Error('Sign in again to link your card.');
    quote=await request('/quote',{name,pickupAt,items:basket,stampPass});
    if(member && quote.amount>=750 && !quote.stamp) throw Error('Could not link your card. Check your sign-in before paying.');
    quote.name=name;
    $('stamp-summary').hidden=!offersStamps();
    $('stamp-summary').textContent=quote.stamp ? 'One stamp for '+member.name+' after pickup.' :
      quote.amount<750 ? 'Below the £7.50 stamp minimum.' : 'Guest order · no stamp. Edit your order to sign in.';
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
let statusTimer;
async function displayResult(data,id) {
  clearTimeout(statusTimer);
  stage='result';await destroyCard();draw();const after=$('after');after.hidden=false;after.replaceChildren();
  if(data.state==='paid') {
    skipStamp=false;clearPending(true);rememberPickup('');quantities={};preferences.clear();saveBasket();saveChoices();quote={amount:data.amount};draw();
    $('basket-title').textContent='Order confirmed';$('basket-lines').replaceChildren();
    message('Paid '+money(data.amount)+'. Collect from 197 Uppingham Road at '+time(data.pickupAt)+'. Reference '+data.reference+'.');
    if(data.stampState) {
      const note=data.stampState==='credited' ? 'Your collection stamp has been added.' :
        data.stampState==='ineligible' ? 'This order no longer qualifies for a stamp.' :
        'Your card is linked. Show this reference at pickup for your stamp.';
      const link=el('a','View my loyalty card');link.href='/account/';
      after.append(el('p',note),link);
    }
    const home=el('a','Back to LEB EATS');home.href='/';after.append(home);
  } else if(data.state==='failed' || data.state==='quoted') {
    clearPending();message(data.error || (data.state==='failed'?'The payment did not complete. Review your collection time and card details before trying again.':'The payment was not submitted. You can return to your basket.'));
    after.append(action('Return to basket',edit));
  } else {
    message('Checking your payment. Please keep this reference and check the result before placing another order: '+id.slice(0,8).toUpperCase()+'.');
    after.append(action('Check payment status',()=>checkStatus(id)));
    statusTimer = setTimeout(() => checkStatus(id), 20_000);
    const call=el('a','Call the grill');call.href=phone;after.append(call);
  }
}
async function checkStatus(id) {
  clearTimeout(statusTimer);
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
    $($('pickup-time').disabled ? 'pickup-date' : 'pickup-time').focus();return;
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
else if(location.hash==='#basket') $('basket').scrollIntoView({block:'start'});
