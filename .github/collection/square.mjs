import dishes from '../../order/menu.json' with { type: 'json' };
import { collectionSlots, kitchenLead, paymentWindowSeconds } from './slots.mjs';

export class CheckoutError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const unavailable = 'Online payment is unavailable. Please call the grill to order.';
export function connection(env) {
  if (env.ACCEPT_PAYMENTS !== 'true' || !env.SQUARE_ACCESS_TOKEN || !env.SQUARE_APPLICATION_ID ||
      !env.SQUARE_LOCATION_ID || !env.SQUARE_ITEM_MAP) return null;
  const mapping = JSON.parse(env.SQUARE_ITEM_MAP);
  const items = dishes.filter(item => !item.needsChoices && typeof mapping[item.key] === 'string' && mapping[item.key].trim())
    .map(item => ({...item, variation: mapping[item.key]}));
  const prep = kitchenLead(env.PREP_MINUTES), capacity = Number(env.ORDERS_PER_SLOT);
  if (!items.length || new Set(items.map(i => i.variation)).size !== items.length ||
      prep === null || !Number.isInteger(capacity) || capacity < 1) return null;
  return {items,prep,capacity};
}
export async function square(env, path, body) {
  const host = env.SQUARE_ENVIRONMENT === 'sandbox' ? 'connect.squareupsandbox.com' : 'connect.squareup.com';
  const res = await fetch('https://' + host + '/v2' + path, {
    method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(12_000),
    headers: {Authorization:'Bearer ' + env.SQUARE_ACCESS_TOKEN,'Square-Version':'2026-11-18','Content-Type':'application/json'},
    ...(body === undefined ? {} : {body:JSON.stringify(body)})
  });
  const data = await res.json();
  if (!res.ok) {
    const error = new CheckoutError(502, 'Square could not confirm this request. Please try again.');
    error.codes = (data.errors || []).map(e => e.code);
    throw error;
  }
  return data;
}
function present(obj, loc) {
  return obj && !obj.is_deleted && (obj.present_at_location_ids?.includes(loc) ||
    (obj.present_at_all_locations !== false && !obj.absent_at_location_ids?.includes(loc)));
}
export async function liveMenu(env, config) {
  const loc = env.SQUARE_LOCATION_ID;
  const [place, catalog] = await Promise.all([
    square(env, '/locations/' + encodeURIComponent(loc)),
    square(env, '/catalog/batch-retrieve', {object_ids:config.items.map(i => i.variation), include_related_objects:true})
  ]);
  const location = place.location;
  if (location?.status !== 'ACTIVE' || location.currency !== 'GBP' || location.country !== 'GB' ||
      !location.capabilities?.includes('CREDIT_CARD_PROCESSING')) throw new CheckoutError(503, unavailable);
  const variations = new Map((catalog.objects || []).map(o => [o.id,o]));
  const parents = new Map((catalog.related_objects || []).map(o => [o.id,o]));
  const items = [];
  for (const item of config.items) {
    const variation = variations.get(item.variation), data = variation?.item_variation_data;
    const parent = parents.get(data?.item_id);
    if (!data || !present(variation,loc) || !present(parent,loc) || parent.item_data?.is_archived || data.sellable === false) continue;
    // Required catalogue choices need an orderable selection interface.
    const infos = (parent.item_data?.modifier_list_info || []).filter(m => m.enabled !== false);
    if (infos.length) {
      const lists = await square(env,'/catalog/batch-retrieve',{object_ids:infos.map(i => i.modifier_list_id)});
      if (infos.some(info => {
        const list = lists.objects?.find(x => x.id === info.modifier_list_id)?.modifier_list_data;
        if (!list) return true;
        const min = info.min_selected_modifiers >= 0 ? info.min_selected_modifiers : list.min_selected_modifiers;
        return min > 0 || list.selection_type === 'SINGLE' && min === undefined;
      })) continue;
    }
    const override = data.location_overrides?.find(o => o.location_id === loc);
    const money = override?.price_money || data.price_money;
    if (override?.sold_out || (override?.pricing_type || data.pricing_type) !== 'FIXED_PRICING' ||
        money?.currency !== 'GBP' || !Number.isSafeInteger(money.amount) || money.amount <= 0) continue;
    items.push({...item,pence:money.amount,tracked:override?.track_inventory ?? data.track_inventory ?? false});
  }
  const tracked=items.filter(i=>i.tracked);
  if(tracked.length) {
    const inventory=await square(env,'/inventory/counts/batch-retrieve',{
      catalog_object_ids:tracked.map(i=>i.variation),location_ids:[loc],states:['IN_STOCK']
    });
    for(const item of tracked) {
      const count=inventory.counts?.find(x=>x.catalog_object_id===item.variation);
      item.available=Math.max(0,Math.floor(Number(count?.quantity || 0)));
    }
  }
  const slots = collectionSlots(location.business_hours?.periods || [], config.prep, Date.now(), paymentWindowSeconds);
  return {items:items.filter(i=>i.available !== 0),slots};
}
export function publicItems(items = dishes) {
  return items.map(({key,name,description,pence,available}) => ({key,name,description,pence,...(available === undefined ? {} : {available})}));
}
