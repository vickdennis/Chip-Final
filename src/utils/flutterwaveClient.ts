/**
 * CHIP NG - Official Flutterwave Payment Client Utility
 * Handles modern inline Flutterwave checkouts across all customer touchpoints.
 */
import { getFlutterwavePaymentOptions } from './currency';

export const FLUTTERWAVE_PUBLIC_KEY =
  (import.meta as any).env.VITE_FLWPUBK ||
  (import.meta as any).env.VITE_FLUTTERWAVE_PUBLIC_KEY ||
  'FLWPUBK-0cf19429de1ea7b5950898d31a89dcf5-X';

export interface FlutterwaveCheckoutOptions {
  txRef?: string;
  amount: number; // in checkout currency
  currency?: string;
  customer: {
    email: string;
    phone_number?: string;
    name?: string;
  };
  title?: string;
  description?: string;
  meta?: Record<string, any>;
  onSuccess: (response: any) => void;
  onClose?: () => void;
}

/**
 * Dynamically loads Flutterwave inline checkout script if not present
 */
export async function ensureFlutterwaveScript(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if ((window as any).FlutterwaveCheckout) return true;

  return new Promise((resolve) => {
    const existing = document.querySelector('script[src*="flutterwave"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(true));
      setTimeout(() => resolve(!!(window as any).FlutterwaveCheckout), 1500);
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://checkout.flutterwave.com/v3.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => {
      console.warn('Failed to load Flutterwave v3.js script');
      resolve(false);
    };
    document.head.appendChild(script);
  });
}

/**
 * Launches Flutterwave modal using either window.FlutterwaveCheckout or fallback
 */
export async function openFlutterwavePayment(options: FlutterwaveCheckoutOptions): Promise<void> {
  const tx_ref = options.txRef || `CHIP-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const activeCurrency = (options.currency || 'NGN').toUpperCase();
  const paymentOptions = getFlutterwavePaymentOptions(activeCurrency);
  await ensureFlutterwaveScript();

  if (typeof (window as any).FlutterwaveCheckout === 'function') {
    let modalHandle: any = null;
    modalHandle = (window as any).FlutterwaveCheckout({
      public_key: FLUTTERWAVE_PUBLIC_KEY,
      tx_ref,
      amount: options.amount,
      currency: activeCurrency,
      payment_options: paymentOptions,
      customer: {
        email: options.customer.email.trim() || 'customer@chipng.com',
        phone_number: options.customer.phone_number || '',
        name: options.customer.name || 'Valued Customer',
      },
      customizations: {
        title: options.title || 'CHIP NG — Contactless Smart Cards',
        description: options.description || 'Secure contactless NFC card checkout',
        logo: 'https://www.chipng.com/chipng_exact_tile.png',
      },
      meta: {
        ...(options.meta || {}),
        checkout_currency: activeCurrency,
      },
      callback: (data: any) => {
        try {
          if (modalHandle && typeof modalHandle.close === 'function') {
            modalHandle.close();
          }
        } catch {}

        const resolvedData = data || { tx_ref, status: 'unknown', currency: activeCurrency, amount: options.amount };

        // Always notify backend to independently verify with Flutterwave & email owner (deduplicated by tx_ref)
        try {
          const verifiedTxId = resolvedData?.transaction_id || resolvedData?.id || '';
          const verifiedTxRef = resolvedData?.tx_ref || tx_ref;
          const statusLower = String(resolvedData?.status || '').toLowerCase();
          if (verifiedTxId || (verifiedTxRef && statusLower !== 'cancelled' && statusLower !== 'failed')) {
            fetch('/api/purchases/notify-verified', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              keepalive: true,
              body: JSON.stringify({
                transaction_id: verifiedTxId ? String(verifiedTxId) : undefined,
                tx_ref: String(verifiedTxRef),
                item_name: options.title || 'CHIPNG Purchase',
                description: options.description || '',
                amount: options.amount,
                currency: activeCurrency,
                customer_name: options.customer.name || '',
                customer_email: options.customer.email || '',
                customer_phone: options.customer.phone_number || '',
                meta: options.meta || {},
              }),
            }).catch(() => {});
          }
        } catch {}

        options.onSuccess(resolvedData);
      },
      onclose: () => {
        if (options.onClose) options.onClose();
      },
    });
  } else {
    throw new Error('Flutterwave inline checkout could not be initialized. Please check network connection.');
  }
}
