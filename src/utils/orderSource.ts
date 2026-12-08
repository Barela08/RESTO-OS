// ====================================================================
// RESTO OS - Order Source & Online Website Identification Helpers
// Separates Dine-In Restaurant Table Orders from Public Website Orders
// ====================================================================

export const ONLINE_ORDER_ID_PREFIX = 'ord-web-';
export const ONLINE_WEBSITE_TABLE_ID = 'online-website';

export interface OrderSourceDescriptor {
  id?: string | null;
  order_id?: string | null;
  orderId?: string | null;
  table_id?: string | null;
  tableId?: string | null;
  table_number?: string | null;
  tableNumber?: string | null;
  order_source?: string | null;
  orderSource?: string | null;
  fulfillment_type?: string | null;
  fulfillmentType?: string | null;
  special_notes?: string | null;
  specialNotes?: string | null;
}

export function buildOnlineOrderId(onlineOrderId: string): string {
  return `${ONLINE_ORDER_ID_PREFIX}${onlineOrderId}`;
}

export function extractOnlineOrderId(orderId?: string | null): string | null {
  if (!orderId) return null;
  if (orderId.startsWith(ONLINE_ORDER_ID_PREFIX)) {
    return orderId.slice(ONLINE_ORDER_ID_PREFIX.length) || null;
  }
  return null;
}

export function buildOnlineOrderTableTag(
  fulfillmentType: 'DELIVERY' | 'PICKUP',
  orderCode: string
): string {
  const cleanCode = (orderCode || 'WEB').trim().toUpperCase().slice(0, 28);
  const tag = fulfillmentType === 'PICKUP' ? `WEB-PICKUP-${cleanCode}` : `WEB-DELIVERY-${cleanCode}`;
  return tag.slice(0, 60);
}

export function parseOnlineOrderTableTag(tableNumber?: string | null): {
  isOnline: boolean;
  fulfillmentType: 'DELIVERY' | 'PICKUP' | null;
  orderCode: string | null;
} {
  const raw = String(tableNumber || '').trim();
  if (!raw) {
    return { isOnline: false, fulfillmentType: null, orderCode: null };
  }
  const upper = raw.toUpperCase();
  if (upper.startsWith('WEB-PICKUP-')) {
    return {
      isOnline: true,
      fulfillmentType: 'PICKUP',
      orderCode: raw.slice('WEB-PICKUP-'.length) || null,
    };
  }
  if (upper.startsWith('WEB-DELIVERY-')) {
    return {
      isOnline: true,
      fulfillmentType: 'DELIVERY',
      orderCode: raw.slice('WEB-DELIVERY-'.length) || null,
    };
  }
  if (upper === 'PICKUP' || upper === 'DELIVERY' || upper.startsWith('WEB-')) {
    return {
      isOnline: true,
      fulfillmentType: upper.includes('PICKUP') ? 'PICKUP' : 'DELIVERY',
      orderCode: upper.startsWith('WEB-') ? raw.slice(4) || null : null,
    };
  }
  return { isOnline: false, fulfillmentType: null, orderCode: null };
}

export function isOnlineWebsiteOrderPayload(
  payload?: OrderSourceDescriptor | Record<string, any> | null
): boolean {
  if (!payload) return false;
  const src = String(payload.order_source || payload.orderSource || '').toUpperCase();
  if (src === 'ONLINE_WEBSITE') return true;

  const ordId = String(payload.order_id || payload.orderId || payload.id || '');
  if (ordId.startsWith(ONLINE_ORDER_ID_PREFIX)) return true;

  const tblId = String(payload.table_id || payload.tableId || '');
  if (tblId === ONLINE_WEBSITE_TABLE_ID) return true;

  const tblNum = String(payload.table_number || payload.tableNumber || '').trim();
  if (parseOnlineOrderTableTag(tblNum).isOnline) return true;

  const notes = String(payload.special_notes || payload.specialNotes || '');
  if (notes.includes('[ONLINE_WEBSITE]')) return true;

  return false;
}

export function formatOrderTargetLabel(
  payload?: OrderSourceDescriptor | Record<string, any> | null
): string {
  if (!payload) return 'Table';
  const tblNum = String(payload.table_number || payload.tableNumber || '').trim();
  const parsed = parseOnlineOrderTableTag(tblNum);
  const fType =
    (String(payload.fulfillment_type || payload.fulfillmentType || '').toUpperCase() as
      | 'DELIVERY'
      | 'PICKUP'
      | '') || parsed.fulfillmentType;

  if (isOnlineWebsiteOrderPayload(payload)) {
    const modeLabel = fType === 'PICKUP' ? 'Online Pickup' : 'Online Delivery';
    return parsed.orderCode ? `${modeLabel} (${parsed.orderCode})` : modeLabel;
  }
  return tblNum ? `Table ${tblNum}` : 'Table';
}
