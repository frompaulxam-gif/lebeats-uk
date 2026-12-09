import { CheckoutError, connection, liveMenu, publicItems, square, unavailable } from './square.mjs';

import { collectionSlots, kitchenLead, minimumPrepMinutes, paymentWindowSeconds, shopHours } from './slots.mjs';

const timeExpired = 'That time is now too close. Choose a later collection time so the grill has at least 30 minutes after payment.';
const sites = new Set(['https://lebeats.uk','https://www.lebeats.uk']);
const minute = 60_000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const safeDeclines = new Set(['CARD_DECLINED','GENERIC_DECLINE','INSUFFICIENT_FUNDS','CARD_EXPIRED',
  'INVALID_EXPIRATION','CVV_FAILURE','ADDRESS_VERIFICATION_FAILURE','CARD_NOT_SUPPORTED','VERIFY_CVV_FAILURE',
  'CARD_DECLINED_VERIFICATION_REQUIRED','PAYMENT_SOURCE_USED','INVALID_CARD_DATA','INVALID_CARD']);
function fail(status,message) { throw new CheckoutError(status,message); }
function storage(env) { return env.DB.withSession ? env.DB.withSession('first-primary') : env.DB; }
async function fullSlots(db, capacity) {
  const {results} = await db.prepare("SELECT pickup_at FROM checkouts WHERE pickup_at >= ? AND state IN ('paying','approved','paid') GROUP BY pickup_at HAVING COUNT(*) >= ?")
    .bind(new Date(Date.now()).toISOString(),capacity).all();
  return new Set(results.map(r => r.pickup_at));
}
function phoneMenu(env) {
  const prepMinutes = kitchenLead(env.PREP_MINUTES) ?? minimumPrepMinutes;
  const serverNow = Date.now();
  return {open:false,items:publicItems(),slots:collectionSlots(shopHours,prepMinutes,serverNow),prepMinutes,serverNow};
}
async function catalogue(env,db,config) {
  if (!config) return phoneMenu(env);
  const [menu,full] = await Promise.all([liveMenu(env,config),fullSlots(db,config.capacity)]);
  return {open:true,prepMinutes:config.prep,paymentWindowSeconds,serverNow:Date.now(),items:publicItems(menu.items),slots:menu.slots.filter(s=>!full.has(s)),
    applicationId:env.SQUARE_APPLICATION_ID,locationId:env.SQUARE_LOCATION_ID,environment:env.SQUARE_ENVIRONMENT};
}
function view(row) {
  return {state:row.state,amount:row.amount,pickupAt:row.pickup_at,reference:row.id.slice(0,8).toUpperCase(),
    ...(row.state==='failed' && Date.parse(row.pickup_at)-Date.now() <= minimumPrepMinutes*minute+paymentWindowSeconds*1000 ? {error:timeExpired} : {})};
}
async function quote(env,db,cfg,body) {
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g,' ') : '';
  if (!name || name.length > 80 || /[\u0000-\u001f]/.test(name)) fail(400,'Enter a name for collection.');
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > cfg.items.length) fail(400,'Check the items in your basket.');
  const [menu,full] = await Promise.all([liveMenu(env,cfg),fullSlots(db,cfg.capacity)]);
  if (!menu.slots.includes(body.pickupAt) || full.has(body.pickupAt)) fail(409,'That collection time is unavailable. Choose another time.');
  const used = new Set();
  const lines = body.items.map(line=>{
    const item = menu.items.find(i=>i.key===line?.key);
    if (!item || used.has(item.key) || !Number.isInteger(line.quantity) || line.quantity < 1 ||
        line.quantity > Math.min(10,item.available ?? 10)) fail(409,'An item or quantity is unavailable. Refresh the menu.');
    used.add(item.key);
    return {catalog_object_id:item.variation,quantity:String(line.quantity)};
  });
  const id=crypto.randomUUID();
  const {order} = await square(env,'/orders',{
    idempotency_key:id,order:{location_id:env.SQUARE_LOCATION_ID,reference_id:id,source:{name:'LEB EATS website'},
      line_items:lines,pricing_options:{auto_apply_taxes:true,auto_apply_discounts:true},
      fulfillments:[{type:'PICKUP',state:'PROPOSED',pickup_details:{schedule_type:'SCHEDULED',
        pickup_at:body.pickupAt,prep_time_duration:'PT'+cfg.prep+'M',recipient:{display_name:name},
        note:'Website collection '+id.slice(0,8).toUpperCase()}}]}
  });
  const amount=order.total_money?.amount;
  if (order.location_id !== env.SQUARE_LOCATION_ID || order.total_money?.currency !== 'GBP' || !Number.isSafeInteger(amount) || amount <= 0) fail(409,'This basket cannot be paid for online.');
  await db.prepare('INSERT INTO checkouts(id,square_order,pickup_at,amount,created_at) VALUES(?,?,?,?,?)')
    .bind(id,order.id,body.pickupAt,amount,Date.now()).run();
  return {id,amount,pickupAt:body.pickupAt,payBy:Date.parse(body.pickupAt)-cfg.prep*minute-paymentWindowSeconds*1000};
}
async function checkoutRow(db,id) {
  if (typeof id !== 'string' || !uuid.test(id)) fail(400,'Invalid order reference.');
  const row=await db.prepare('SELECT * FROM checkouts WHERE id=?').bind(id).first();
  if (!row) fail(404,'Order reference not found.');
  return row;
}
async function settle(env,db,row,payment) {
  if (!payment || payment.order_id !== row.square_order || payment.location_id !== env.SQUARE_LOCATION_ID ||
      payment.amount_money?.amount !== row.amount || payment.amount_money?.currency !== 'GBP') return;
  if (payment.status==='CANCELED' || payment.status==='FAILED') {
    await db.prepare("UPDATE checkouts SET state='failed' WHERE id=? AND state IN ('paying','approved')").bind(row.id).run();
    return;
  }
  if (payment.status==='APPROVED') {
    // Only a recorded approval can capture. A stale authorisation arriving after
    // recovery released this checkout must expire under Square's CANCEL policy.
    const claimed = await db.prepare("UPDATE checkouts SET state='approved',square_payment=? WHERE id=? AND state='paying' AND square_payment IS NULL")
      .bind(payment.id,row.id).run();
    if (!claimed.meta.changes) {
      const latest = await checkoutRow(db,row.id);
      if (latest.state !== 'approved' || latest.square_payment !== payment.id) return;
    }
    const deadline = Date.parse(row.pickup_at) - (kitchenLead(env.PREP_MINUTES) ?? minimumPrepMinutes) * minute;
    const squareExpiry = Date.parse(payment.delayed_until);
    // Square's own expiry bounds completion even if capture is delayed in transit.
    // Reconciliation also goes through this guard; it cannot capture an old hold.
    if (!Number.isFinite(squareExpiry) || payment.delay_action !== 'CANCEL' ||
        squareExpiry > deadline || Date.now() >= Math.min(deadline,squareExpiry)) {
      const canceled = await square(env,'/payments/'+encodeURIComponent(payment.id)+'/cancel',{});
      if (canceled.payment?.id === payment.id && canceled.payment.status === 'CANCELED') {
        await db.prepare("UPDATE checkouts SET state='failed' WHERE id=? AND state IN ('paying','approved')").bind(row.id).run();
      }
      return;
    }
    // A repeat after a lost response uses the same order and the same capture key.
    const captured=await square(env,'/orders/'+encodeURIComponent(row.square_order)+'/pay',{
      idempotency_key:'s-'+row.id,payment_ids:[payment.id]
    });
    if(captured.order?.id!==row.square_order) return;
  } else if (payment.status!=='COMPLETED') return;
  await db.prepare("UPDATE checkouts SET state='paid',square_payment=? WHERE id=? AND state IN ('paying','approved')").bind(payment.id,row.id).run();
}
async function recover(env,db,row) {
  if (row.state!=='paying' && row.state!=='approved') return row;
  if (row.square_payment) {
    const {payment}=await square(env,'/payments/'+encodeURIComponent(row.square_payment));
    await settle(env,db,row,payment);
  } else if (Date.now()-row.started_at > 12_000) {
    // Payment creation may have succeeded before the response reached the Worker.
    // Look up the original attempt; recovery never initiates a second card charge.
    const q=new URLSearchParams({location_id:env.SQUARE_LOCATION_ID,
      begin_time:new Date(row.started_at-minute).toISOString(),
      end_time:new Date(Math.min(Date.now(),row.started_at+15*minute)).toISOString(),limit:'100'});
    let cursor;
    do {
      if(cursor) q.set('cursor',cursor);
      const data=await square(env,'/payments?'+q);
      const match=data.payments?.find(p=>p.order_id===row.square_order && p.reference_id===row.id);
      if(match) { await settle(env,db,row,match); return checkoutRow(db,row.id); }
      cursor=data.cursor;
    } while(cursor);
    // All our card holds have autocomplete disabled and expire within five minutes.
    // Ask Square to void this exact attempt before releasing its slot. An empty
    // search alone is insufficient. A concurrent capture must already own 'approved'.
    if (Date.now()-row.started_at >= 5*minute) {
      const cancellation = await square(env,'/payments/cancel',{idempotency_key:row.id});
      if (!cancellation.errors?.length) {
        await db.prepare("UPDATE checkouts SET state='failed' WHERE id=? AND state='paying' AND square_payment IS NULL")
          .bind(row.id).run();
      }
    }
  }
  return checkoutRow(db,row.id);
}
async function pay(env,db,cfg,body) {
  const row=await checkoutRow(db,body.id);
  if(row.state!=='quoted') return view(await recover(env,db,row));
  if (typeof body.token!=='string' || !body.token || body.token.length>2048) fail(400,'Enter your payment details.');
  const now=Date.now();
  const deadline=Date.parse(row.pickup_at)-cfg.prep*minute;
  if(deadline-now<paymentWindowSeconds*1000) fail(409,timeExpired);
  if(now-row.created_at>8*minute) fail(409,'This checkout expired. Choose a collection time again.');
  const [menu,orderResult]=await Promise.all([liveMenu(env,cfg),square(env,'/orders/'+encodeURIComponent(row.square_order))]);
  const order=orderResult.order;
  if(!menu.slots.includes(row.pickup_at) || order?.location_id!==env.SQUARE_LOCATION_ID ||
      order.total_money?.amount!==row.amount || order.total_money?.currency!=='GBP' ||
      !order.line_items?.length || order.line_items.some(line=>{
        const item=menu.items.find(i=>i.variation===line.catalog_object_id);
        return !item || Number(line.quantity)>(item.available??Infinity);
      })) fail(409,'Availability changed. Please review your basket and collection time.');
  // Conditional UPDATE runs as one D1 write: two buyers cannot take the last slot.
  const locked=await db.prepare("UPDATE checkouts SET state='paying',started_at=? WHERE id=? AND state='quoted' AND (SELECT COUNT(*) FROM checkouts WHERE pickup_at=? AND state IN ('paying','approved','paid')) < ?")
    .bind(now,row.id,row.pickup_at,cfg.capacity).run();
  if(!locked.meta.changes) {
    const current=await checkoutRow(db,row.id);
    if(current.state!=='quoted') return view(current);
    fail(409,'That collection slot has filled. Choose a different time.');
  }
  const remainingSeconds=Math.floor((deadline-Date.now())/1000);
  if(remainingSeconds<paymentWindowSeconds) {
    await db.prepare("UPDATE checkouts SET state='failed' WHERE id=? AND state='paying'").bind(row.id).run();
    fail(409,timeExpired);
  }
  const holdSeconds=Math.min(300,remainingSeconds-5);
  let payment;
  try {
    ({payment}=await square(env,'/payments',{idempotency_key:row.id,source_id:body.token,
      location_id:env.SQUARE_LOCATION_ID,order_id:row.square_order,reference_id:row.id,
      amount_money:{amount:row.amount,currency:'GBP'},autocomplete:false,delay_duration:'PT'+holdSeconds+'S',delay_action:'CANCEL'}));
  } catch (error) {
    if(error.codes?.some(code=>safeDeclines.has(code))) {
      await db.prepare("UPDATE checkouts SET state='failed' WHERE id=? AND state='paying'").bind(row.id).run();
    }
    return view(await checkoutRow(db,row.id));
  }
  await settle(env,db,row,payment);
  return view(await checkoutRow(db,row.id));
}
async function parseBody(request) {
  if(!request.headers.get('Content-Type')?.startsWith('application/json')) fail(415,'Send a JSON request.');
  const reader=request.body?.getReader();
  if(!reader) fail(400,'Empty request.');
  const chunks=[]; let size=0;
  for (;;) {
    const {value,done}=await reader.read(); if(done) break;
    size+=value.byteLength;
    if(size>8192) {await reader.cancel();fail(413,'Request too large.');}
    chunks.push(value);
  }
  try {const data=JSON.parse(await new Blob(chunks).text()); if(!data || typeof data!=='object') throw Error(); return data;}
  catch {fail(400,'Invalid request.');}
}
export default {
  async fetch(request,env) {
    const origin=request.headers.get('Origin');
    const headers={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff'};
    const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
    if (origin && !sites.has(origin)) return response({error:'Origin unavailable.'},403);
    if(origin) Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type'});
    if(request.method==='OPTIONS') return new Response(null,{status:204,headers});
    const path=new URL(request.url).pathname;
    try {
      if(request.method==='POST' && !origin) fail(403,'Open the collection page to continue.');
      const limiter=['/menu','/status','/activity'].includes(path)?env.READ_LIMIT:env.CHECKOUT_LIMIT;
      if(limiter && !(await limiter.limit({key:request.headers.get('CF-Connecting-IP') || 'unknown'})).success) fail(429,'Please wait a moment and try again.');
      const db=storage(env);
      if(path==='/activity' && request.method==='POST') {
        const {event,source}=await parseBody(request);
        if(!['view','basket','review','call'].includes(event) || !['home','menu','direct','other'].includes(source)) fail(400,'Unknown event.');
        await db.prepare("INSERT INTO collection_activity(day,event,source,total) VALUES(date('now'),?,?,1) ON CONFLICT(day,event,source) DO UPDATE SET total=total+1").bind(event,source).run();
        return response({recorded:true});
      }
      if(path==='/abandon' && request.method==='POST') {
        const row=await checkoutRow(db,(await parseBody(request)).id);
        await db.prepare("UPDATE checkouts SET state='failed' WHERE id=? AND state='quoted'").bind(row.id).run();
        return response(view(await checkoutRow(db,row.id)));
      }
      if(path==='/status' && request.method==='POST') {
        const row=await checkoutRow(db,(await parseBody(request)).id);
        return response(view(env.SQUARE_ACCESS_TOKEN?await recover(env,db,row):row));
      }
      const productionHost=new URL(request.url).hostname==='leb-eats-collection.raspy-waterfall-454f.workers.dev';
      const cfg=productionHost && env.SQUARE_ENVIRONMENT!=='production' ? null : connection(env);
      if(path==='/menu' && request.method==='GET') {
        try {return response(await catalogue(env,db,cfg));}
        catch {return response(phoneMenu(env));}
      }
      if(!['/quote','/pay'].includes(path) || request.method!=='POST') fail(404,'Not found.');
      if(!cfg) fail(503,unavailable);
      const body=await parseBody(request);
      return response(path==='/quote'?await quote(env,db,cfg,body):await pay(env,db,cfg,body));
    } catch(error) {return response({error:error instanceof CheckoutError?error.message:'We could not confirm the request. Check your order status.'},error.status||503);}
  },
  async scheduled(_event,env) {
    if(!env.SQUARE_ACCESS_TOKEN) return;
    const db=storage(env);
    {
      const pending=await db.prepare("SELECT * FROM checkouts WHERE state IN ('approved','paying') ORDER BY random() LIMIT 40").all();
      for(const row of pending.results) {try {await recover(env,db,row);} catch {/* Retry at the next reconciliation. */}}
    }
    await db.prepare("DELETE FROM checkouts WHERE state IN ('quoted','failed') AND created_at < ?").bind(Date.now()-86400_000).run();
  }
};
