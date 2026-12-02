import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker.mjs';
import {collectionSlots} from '../slots.mjs';

const start=Date.parse('2026-12-02T12:00:00Z');
const slot='2026-12-02T13:00:00.000Z';
const hours=[{day_of_week:'WED',start_local_time:'12:00:00',end_local_time:'22:00:00'}];
function harness(t) {
  const database=new DatabaseSync(':memory:');
  database.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
  const db={prepare(sql){return {bind(...vars){const s=database.prepare(sql);return {
    first:async()=>s.get(...vars),all:async()=>({results:s.all(...vars)}),run:async()=>({meta:s.run(...vars)})
  };}};}};
  const env={DB:db,SQUARE_ACCESS_TOKEN:'fixture',SQUARE_APPLICATION_ID:'fixture',SQUARE_LOCATION_ID:'leicester',
    SQUARE_ITEM_MAP:'{"family-four":"v4"}',SQUARE_ENVIRONMENT:'sandbox',ACCEPT_PAYMENTS:'true',PREP_MINUTES:'15',ORDERS_PER_SLOT:'1'};
  const meter={payments:0,captures:0,soldOut:false,decline:false,lost:false,authorisationLag:0,voids:0};
  const orders=new Map(),payments=new Map();
  let now=start;
  t.mock.method(Date,'now',()=>now);
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const u=new URL(url),p=u.pathname.slice(3),d=init.body?JSON.parse(init.body):{};
    assert.equal(u.hostname,'connect.squareupsandbox.com');
    let result;
    if(p.startsWith('/locations/')) result={location:{status:'ACTIVE',currency:'GBP',country:'GB',capabilities:['CREDIT_CARD_PROCESSING'],business_hours:{periods:hours}}};
    else if(p==='/catalog/batch-retrieve') result={objects:[{id:'v4',item_variation_data:{item_id:'p4',pricing_type:'FIXED_PRICING',price_money:{currency:'GBP',amount:5995},location_overrides:[{location_id:'leicester',sold_out:meter.soldOut}]}}],related_objects:[{id:'p4',item_data:{}}]};
    else if(p==='/orders') {
      const order={...d.order,id:'order-'+orders.size,total_money:{amount:5995,currency:'GBP'}};
      orders.set(order.id,order);result={order};
    } else if(p.startsWith('/orders/') && p.endsWith('/pay')) {
      const payment=payments.get(d.payment_ids[0]);
      assert.ok(Date.parse(payment.delayed_until)<=Date.parse(orders.get(payment.order_id).fulfillments[0].pickup_details.pickup_at)-30*60_000);
      assert.ok(now<Date.parse(payment.delayed_until));payment.status='COMPLETED';meter.captures++;
      result={order:orders.get(payment.order_id)};
    } else if(p.startsWith('/orders/')) result={order:orders.get(p.split('/')[2])};
    else if(p==='/payments' && init.method==='POST') {
      meter.payments++;assert.equal(d.autocomplete,false);
      if(meter.decline) return Response.json({errors:[{code:'CARD_DECLINED'}]},{status:400});
      now+=meter.authorisationLag;
      const seconds=Number(/^PT(\d+)S$/.exec(d.delay_duration)[1]);
      const payment={...d,id:'p-'+meter.payments,status:'APPROVED',delayed_until:new Date(now+seconds*1000).toISOString()};payments.set(payment.id,payment);
      if(meter.lost) throw new Error('Network interrupted after approval');
      result={payment};
    } else if (p.startsWith('/payments/') && p.endsWith('/cancel')) {
      const payment=payments.get(p.split('/')[2]);payment.status='CANCELED';meter.voids++;result={payment};
    } else if(p==='/payments') result={payments:[...payments.values()]};
    else if(p.startsWith('/payments/')) result={payment:payments.get(p.split('/')[2])};
    else throw Error('Unexpected fixture endpoint '+p);
    return Response.json(result);
  });
  t.after(()=>database.close());
  async function request(path,body,origin='https://lebeats.uk') {
    const res=await worker.fetch(new Request('https://test.invalid'+path,{
      method:body===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      ...(body===undefined?{}:{body:JSON.stringify(body)})
    }),env);
    return {status:res.status,...await res.json()};
  }
  const makeQuote=()=>request('/quote',{name:'Test',items:[{key:'family-four',quantity:1}],pickupAt:slot,amount:1});
  return {env,meter,request,makeQuote,orders,advance(ms){now+=ms;}};
}

test('unconnected shop offers phone collection and does not create orders',async t=>{
  const h=harness(t);h.env.ACCEPT_PAYMENTS='false';
  const menu=await h.request('/menu');
  assert.equal(menu.open,false);assert.equal(menu.prepMinutes,30);
  assert.equal(menu.slots[0],'2026-12-02T12:30:00.000Z');
  assert.ok(menu.slots.every(time=>Date.parse(time)>=start+30*60_000));
  assert.equal((await h.makeQuote()).status,503);
  assert.equal((await h.request('/pay',{token:'test'})).status,503);
  assert.equal(h.meter.payments,0);assert.equal(h.orders.size,0);
});
test('paid itemised Square pickup uses authoritative total and cannot be submitted twice',async t=>{
  const h=harness(t),q=await h.makeQuote();
  assert.equal(q.amount,5995);
  const order=[...h.orders.values()][0];
  assert.equal(order.fulfillments[0].type,'PICKUP');assert.equal(order.fulfillments[0].pickup_details.recipient.display_name,'Test');
  assert.equal(order.fulfillments[0].pickup_details.prep_time_duration,'PT30M');
  assert.equal(order.fulfillments[0].pickup_details.pickup_at,slot);assert.equal(order.line_items[0].catalog_object_id,'v4');
  const pay=()=>h.request('/pay',{id:q.id,token:'fixture'});
  await Promise.all([pay(),pay()]);
  assert.equal((await h.request('/status',{id:q.id})).state,'paid');
  assert.equal((await pay()).state,'paid');assert.equal(h.meter.payments,1);assert.equal(h.meter.captures,1);
});
test('two buyers cannot take the last place in the same slot',async t=>{
  const h=harness(t),[a,b]=await Promise.all([h.makeQuote(),h.makeQuote()]);
  const results=await Promise.all([a,b].map(q=>h.request('/pay',{id:q.id,token:'fixture'})));
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);assert.equal(h.meter.payments,1);
  assert.ok(!(await h.request('/menu')).slots.includes(slot));
});
test('sold out items, expired quotes, declined cards and abandoned attempts do not charge again',async t=>{
  const h=harness(t),q=await h.makeQuote();
  h.meter.soldOut=true;assert.equal((await h.request('/pay',{id:q.id,token:'fixture'})).status,409);
  h.meter.soldOut=false;h.meter.decline=true;
  assert.equal((await h.request('/pay',{id:q.id,token:'fixture'})).state,'failed');
  assert.ok((await h.request('/menu')).slots.includes(slot));assert.equal(h.meter.captures,0);
  const r=await h.makeQuote();assert.equal((await h.request('/abandon',{id:r.id})).state,'failed');
  assert.equal((await h.request('/pay',{id:r.id,token:'fixture'})).state,'failed');
  const exp=await h.makeQuote();h.advance(9*60_000);assert.equal((await h.request('/pay',{id:exp.id,token:'fixture'})).status,409);
});
test('lost authorisation reply recovers the same payment and capture',async t=>{
  const h=harness(t),q=await h.makeQuote();
  h.meter.lost=true;assert.equal((await h.request('/pay',{id:q.id,token:'fixture'})).state,'paying');
  h.advance(20_000);assert.equal((await h.request('/status',{id:q.id})).state,'paid');
  assert.equal(h.meter.payments,1);assert.equal(h.meter.captures,1);
});
test('invalid basket and pickup choices rejected, wrong origin rejected',async t=>{
  const h=harness(t);
  assert.equal((await h.request('/quote',{name:'Test',items:[{key:'family-four',quantity:-1}],pickupAt:slot})).status,409);
  assert.equal((await h.request('/quote',{name:'Test',items:[{key:'family-four',quantity:1}],pickupAt:'2026-12-02T10:00:00Z'})).status,409);
  assert.equal((await h.request('/menu',undefined,'https://example.org')).status,403);
  assert.equal(h.meter.payments,0);
});
test('opening hours and prep lead use Leicester local time across GMT and BST',()=>{
  assert.equal(collectionSlots(hours,15,start)[0],'2026-12-02T12:30:00.000Z');
  assert.equal(collectionSlots(hours,15,Date.parse('2026-07-01T08:00:00Z'))[0],'2026-07-01T11:30:00.000Z');
});

test('collection shows the whole menu while choices cannot be silently submitted to Square',async t=>{
  const h=harness(t);
  h.env.ACCEPT_PAYMENTS='false';
  const published=(await h.request('/menu')).items;
  assert.equal(published.length,31);
  assert.equal(published.find(i=>i.key==='leb-box-1').pence,1095);
  h.env.ACCEPT_PAYMENTS='true';
  h.env.SQUARE_ITEM_MAP=JSON.stringify({'leb-box-1':'box','family-four':'v4'});
  assert.deepEqual((await h.request('/menu')).items.map(i=>i.key),['family-four']);
  const rejected=await h.request('/quote',{name:'Test',pickupAt:slot,items:[{key:'leb-box-1',quantity:1}]});
  assert.equal(rejected.status,409);
  assert.equal(h.orders.size,0);
});

test('every storefront price and photograph agrees with the collection catalogue',()=>{
  const catalogue = JSON.parse(readFileSync(new URL('../../../order/menu.json',import.meta.url),'utf8'));
  const page = readFileSync(new URL('../../../order/index.html',import.meta.url),'utf8');
  const articles = [...page.matchAll(/<article\b([^>]+)>([\s\S]*?)<\/article>/g)];
  assert.equal(articles.length,catalogue.length);
  articles.forEach(([,attributes,body],index)=>{
    const dish = catalogue[index];
    assert.ok(attributes.includes('data-item="'+dish.key+'"'));
    assert.ok(attributes.includes('data-pence="'+dish.pence+'"'));
    assert.ok(body.includes('£'+(dish.pence/100).toFixed(2)+'</strong>'));
    const image = body.match(/<img\b[^>]*\bsrc="([^"]+)"/)?.[1];
    assert.equal(image,dish.image);
    if (image) assert.ok(readFileSync(new URL('../../../'+image.slice(1),import.meta.url)).length);
  });
});

test('short or missing configuration always leaves 30 minutes, while a longer kitchen lead is honoured',async t=>{
  const h=harness(t);
  delete h.env.PREP_MINUTES;
  assert.equal((await h.request('/menu')).prepMinutes,30);
  h.env.PREP_MINUTES='45';
  assert.equal((await h.request('/menu')).prepMinutes,45);
  await h.makeQuote();
  assert.equal([...h.orders.values()][0].fulfillments[0].pickup_details.prep_time_duration,'PT45M');
});
test('a slot that ages out after review is refused before any card authorisation',async t=>{
  const h=harness(t);h.advance(28*60_000);
  const q=await h.makeQuote();assert.equal(q.status,200);
  h.advance(2*60_000+1);
  assert.equal((await h.request('/pay',{id:q.id,token:'fixture'})).status,409);
  assert.equal(h.meter.payments,0);
});
test('a Square hold created too late is voided before capture',async t=>{
  const h=harness(t);h.advance(28*60_000);
  const q=await h.makeQuote();h.meter.authorisationLag=7_000;
  const paid=await h.request('/pay',{id:q.id,token:'fixture'});
  assert.equal(paid.state,'failed');assert.equal(h.meter.voids,1);assert.equal(h.meter.captures,0);
});
test('late recovery of an approved payment cannot consume the kitchen buffer',async t=>{
  const h=harness(t);h.advance(27*60_000);
  const q=await h.makeQuote();h.meter.lost=true;
  assert.equal((await h.request('/pay',{id:q.id,token:'fixture'})).state,'paying');
  h.advance(3*60_000+1);
  assert.equal((await h.request('/status',{id:q.id})).state,'failed');
  assert.equal(h.meter.captures,0);assert.equal(h.meter.voids,1);
});
test('near-cutoff checkout caps Square expiry at the pickup time minus the preparation lead',async t=>{
  const h=harness(t);h.advance(28*60_000);
  const q=await h.makeQuote();
  assert.equal((await h.request('/pay',{id:q.id,token:'fixture'})).state,'paid');
  assert.equal(h.meter.captures,1);
});
