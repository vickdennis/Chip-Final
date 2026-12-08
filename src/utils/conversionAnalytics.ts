import { trackTikTokEvent } from './tiktokPixel';

declare global {
  interface Window {
    gtag?: (...args: any[]) => void;
    fbq?: (...args: any[]) => void;
  }
}

export interface FunnelProductPayload {
  id: string;
  name: string;
  price: number;
  quantity?: number;
  category?: string;
  currency?: string;
}

export const FACEBOOK_PIXEL_ID = '1126149536957489';

const PURCHASE_DEDUP_KEY = 'chipng_tracked_purchases_v1';
const FB_PURCHASE_DEDUP_KEY = 'chipng_tracked_fb_purchases_v1';

function hasTrackedKey(storageKey: string, reference: string): boolean {
  if (typeof window === 'undefined' || !reference) return false;
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    const list: string[] = raw ? JSON.parse(raw) : [];
    return list.includes(reference);
  } catch {
    return false;
  }
}

function markKeyTracked(storageKey: string, reference: string): void {
  if (typeof window === 'undefined' || !reference) return;
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    const list: string[] = raw ? JSON.parse(raw) : [];
    if (!list.includes(reference)) {
      list.push(reference);
      window.sessionStorage.setItem(storageKey, JSON.stringify(list.slice(-30)));
    }
  } catch {
    // Ignore restricted storage environments
  }
}

function hasTrackedPurchase(reference: string): boolean {
  return hasTrackedKey(PURCHASE_DEDUP_KEY, reference);
}

function markPurchaseTracked(reference: string): void {
  markKeyTracked(PURCHASE_DEDUP_KEY, reference);
}

function safeGtag(eventName: string, params: Record<string, any>) {
  try {
    if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
      window.gtag('event', eventName, params);
    }
  } catch {
    // Never block user flows
  }
}

function safeFbqPurchase(params: Record<string, any>, options?: Record<string, any>) {
  try {
    if (typeof window !== 'undefined' && typeof window.fbq === 'function') {
      if (options) {
        window.fbq('track', 'Purchase', params, options);
      } else {
        window.fbq('track', 'Purchase', params);
      }
    }
  } catch {
    // Never block user flows
  }
}

/**
 * Fires Facebook Pixel Purchase event ONLY (per Facebook Pixel configuration: Purchase event only).
 * Deduplicated per transaction reference so refreshes never double-report.
 */
export function trackFacebookPurchase(params: {
  transactionId: string;
  value: number;
  currency?: string;
  contentId?: string;
  contentName?: string;
  numItems?: number;
}): boolean {
  const dedupKey = params.transactionId;
  if (!dedupKey || hasTrackedKey(FB_PURCHASE_DEDUP_KEY, dedupKey)) {
    return false;
  }

  markKeyTracked(FB_PURCHASE_DEDUP_KEY, dedupKey);
  const currency = (params.currency || 'NGN').toUpperCase();
  const value = Number(params.value) || 0;

  safeFbqPurchase(
    {
      value,
      currency,
      ...(params.contentId ? { content_ids: [params.contentId] } : {}),
      ...(params.contentName ? { content_name: params.contentName } : {}),
      content_type: 'product',
      ...(params.numItems ? { num_items: params.numItems } : {}),
    },
    { eventID: dedupKey }
  );

  return true;
}

export function trackBuyCardViewContent(startingPriceNgn = 30000) {
  safeGtag('view_item_list', {
    item_list_id: 'buy_card_catalog',
    item_list_name: 'CHIPNG NFC Business Cards',
    currency: 'NGN',
    value: startingPriceNgn,
  });

  trackTikTokEvent('ViewContent', {
    content_type: 'product',
    content_name: 'CHIPNG NFC Business Cards',
    content_category: 'NFC Smart Business Cards',
    value: startingPriceNgn,
    currency: 'NGN',
  });
}

export function trackSelectProduct(product: FunnelProductPayload) {
  const qty = product.quantity || 1;
  const currency = product.currency || 'NGN';
  const value = Math.round(product.price * qty);

  safeGtag('select_item', {
    currency,
    value,
    items: [
      {
        item_id: product.id,
        item_name: product.name,
        item_category: product.category || 'NFC Smart Card',
        price: product.price,
        quantity: qty,
      },
    ],
  });
}

export function trackAddToCart(product: FunnelProductPayload) {
  const qty = product.quantity || 1;
  const currency = product.currency || 'NGN';
  const value = Math.round(product.price * qty);

  safeGtag('add_to_cart', {
    currency,
    value,
    items: [
      {
        item_id: product.id,
        item_name: product.name,
        item_category: product.category || 'NFC Smart Card',
        price: product.price,
        quantity: qty,
      },
    ],
  });

  trackTikTokEvent('AddToCart', {
    content_type: 'product',
    content_id: product.id,
    content_name: product.name,
    quantity: qty,
    value,
    currency,
  });
}

export function trackBeginCheckout(product: FunnelProductPayload, userMatch?: { email?: string; phone?: string }) {
  const qty = product.quantity || 1;
  const currency = product.currency || 'NGN';
  const value = Math.round(product.price * qty);

  safeGtag('begin_checkout', {
    currency,
    value,
    items: [
      {
        item_id: product.id,
        item_name: product.name,
        item_category: product.category || 'NFC Smart Card',
        price: product.price,
        quantity: qty,
      },
    ],
  });

  trackTikTokEvent(
    'InitiateCheckout',
    {
      content_type: 'product',
      content_id: product.id,
      content_name: product.name,
      quantity: qty,
      value,
      currency,
    },
    userMatch ? { user: userMatch } : undefined
  );
}

export function trackAddPaymentInfo(product: FunnelProductPayload, paymentGateway = 'paystack') {
  const qty = product.quantity || 1;
  const currency = product.currency || 'NGN';
  const value = Math.round(product.price * qty);

  safeGtag('add_payment_info', {
    currency,
    value,
    payment_type: paymentGateway,
    items: [
      {
        item_id: product.id,
        item_name: product.name,
        item_category: product.category || 'NFC Smart Card',
        price: product.price,
        quantity: qty,
      },
    ],
  });
}

/**
 * Fires Purchase ONLY after verified server-side Paystack confirmation.
 * Deduplicated per transaction reference so refreshes never double-report.
 */
export function trackVerifiedPurchase(params: {
  transactionId: string;
  orderNumber: string;
  productId: string;
  productName: string;
  quantity: number;
  value: number;
  currency?: string;
  userMatch?: { email?: string; phone?: string };
}) {
  const dedupKey = params.transactionId || params.orderNumber;
  if (!dedupKey || hasTrackedPurchase(dedupKey)) {
    return false;
  }

  markPurchaseTracked(dedupKey);
  const currency = (params.currency || 'NGN').toUpperCase();

  safeGtag('purchase', {
    transaction_id: dedupKey,
    currency,
    value: params.value,
    items: [
      {
        item_id: params.productId,
        item_name: params.productName,
        price: params.quantity > 0 ? Math.round(params.value / params.quantity) : params.value,
        quantity: params.quantity,
      },
    ],
  });

  trackFacebookPurchase({
    transactionId: dedupKey,
    value: params.value,
    currency,
    contentId: params.productId,
    contentName: params.productName,
    numItems: params.quantity,
  });

  trackTikTokEvent(
    'CompletePayment',
    {
      event_id: dedupKey,
      content_type: 'product',
      content_id: params.productId,
      content_name: params.productName,
      quantity: params.quantity,
      value: params.value,
      currency,
    },
    {
      force: true,
      ...(params.userMatch ? { user: params.userMatch } : {}),
    }
  );

  return true;
}

export function trackLogoUploaded(productId: string, fileType: string) {
  safeGtag('logo_uploaded', { product_id: productId, file_type: fileType });
}

export function trackWhatsAppSupportClicked(source: string) {
  safeGtag('whatsapp_support_clicked', { source });
}

export function trackFaqOpened(faqId: string, question: string) {
  safeGtag('faq_opened', { faq_id: faqId, question: question.slice(0, 100) });
}

export function trackDesignApprovalRequested(productId: string) {
  safeGtag('design_approval_requested', { product_id: productId });
}

export function trackCheckoutAbandoned(productId: string, step: number, valueNgn: number) {
  safeGtag('checkout_abandoned', { product_id: productId, step, currency: 'NGN', value: valueNgn });
}
