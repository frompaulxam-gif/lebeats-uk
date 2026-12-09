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
  const candidates = [];
  for (const item of config.items) {
    const variation = variations.get(item.variation);
    const data = variation?.item_variation_data;
    const parent = parents.get(data?.item_id);
    if (!data || !present(variation,loc) || !present(parent,loc) || parent.item_data?.is_archived || data.sellable === false) continue;
    const override = data.location_overrides?.find(o => o.location_id === loc);
    const money = override?.price_money || data.price_money;
    const fixedPrice = (override?.pricing_type || data.pricing_type) === 'FIXED_PRICING' &&
      money?.currency === 'GBP' && Number.isSafeInteger(money.amount) && money.amount > 0;
    candidates.push({...item, pence:fixedPrice ? money.amount : item.pence, fixedPrice,
      available:override?.sold_out ? 0 : undefined, tracked:override?.track_inventory ?? data.track_inventory ?? false,
      modifiers:(parent.item_data?.modifier_list_info || []).filter(info => info.enabled !== false)});
  }

  const tracked = candidates.filter(item => item.tracked && item.available !== 0);
  if (tracked.length) {
    const counts = new Map();
    let cursor;
    do {
      const inventory = await square(env,'/inventory/counts/batch-retrieve',{
        catalog_object_ids:tracked.map(item => item.variation),location_ids:[loc],states:['IN_STOCK'],
        ...(cursor ? {cursor} : {})
      });
      for (const count of inventory.counts || []) counts.set(count.catalog_object_id, Number(count.quantity));
      cursor = inventory.cursor;
    } while (cursor);
    for (const item of tracked) {
      const quantity = counts.get(item.variation);
      item.available = Number.isFinite(quantity) ? Math.max(0,Math.floor(quantity)) : 0;
    }
  }

  const selectable = candidates.filter(item => item.fixedPrice && item.available !== 0);
  const listIds = [...new Set(selectable.flatMap(item => item.modifiers.map(info => info.modifier_list_id)).filter(Boolean))];
  const modifierLists = new Map();
  for (let start = 0; start < listIds.length; start += 1000) {
    const batch = await square(env,'/catalog/batch-retrieve',{object_ids:listIds.slice(start,start+1000)});
    for (const list of batch.objects || []) {
      if (present(list,loc)) modifierLists.set(list.id,list.modifier_list_data);
    }
  }
  const items = candidates.filter(item => item.available === 0 || (item.fixedPrice && item.modifiers.every(info => {
    const list = modifierLists.get(info.modifier_list_id);
    if (!list) return false;
    const min = info.min_selected_modifiers >= 0 ? info.min_selected_modifiers : list.min_selected_modifiers;
    return !(min > 0 || list.selection_type === 'SINGLE' && min === undefined);
  })));
  const slots = collectionSlots(location.business_hours?.periods || [], config.prep, Date.now(), paymentWindowSeconds);
  return {items,slots};
}
export function publicItems(items = dishes) {
  return items.map(({key,name,description,pence,available}) => ({key,name,description,pence,...(available === undefined ? {} : {available})}));
}
