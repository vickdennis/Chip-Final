/**
 * CHIP NG - Paystack Inline Payment Integration Utility
 * Safely loads the official Paystack v1 Inline SDK and executes
 * multi-currency payments with server-verified purchase confirmation.
 */

import { getPaystackChannels } from './currency';

declare global {
  interface Window {
    PaystackPop?: {
      setup: (config: Record<string, any>) => {
        openIframe: () => void;
      };
    };
  }
}

const ENV_PUBLIC_KEY =
  (import.meta as any).env?.VITE_PAYSTACK_PUBLIC_KEY ||
  (import.meta as any).env?.VITE_PAYSTACK_PK ||
  '';

export const PAYSTACK_PUBLIC_KEY: string =
  ENV_PUBLIC_KEY && !String(ENV_PUBLIC_KEY).startsWith('sk_') ? String(ENV_PUBLIC_KEY).trim() : '';

let cachedRuntimePublicKey = PAYSTACK_PUBLIC_KEY;
let scriptLoadPromise: Promise<void> | null = null;

export async function resolvePaystackPublicKey(): Promise<string> {
  if (cachedRuntimePublicKey && !cachedRuntimePublicKey.startsWith('sk_')) {
    return cachedRuntimePublicKey;
  }
  try {
    const resp = await fetch('/api/paystack/config');
    if (resp.ok) {
      const json = await resp.json().catch(() => ({}));
      const pk = typeof json?.publicKey === 'string' ? json.publicKey.trim() : '';
      if (pk && !pk.startsWith('sk_')) {
        cachedRuntimePublicKey = pk;
        return pk;
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return '';
}

export function ensurePaystackScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Paystack can only run in browser context.'));
  }
  if (window.PaystackPop && typeof window.PaystackPop.setup === 'function') {
    return Promise.resolve();
  }
  if (scriptLoadPromise) {
    return scriptLoadPromise;
  }

  scriptLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src*="js.paystack.co"]'
    );

    const waitForGlobal = () => {
      let attempts = 0;
      const timer = window.setInterval(() => {
        attempts++;
        if (window.PaystackPop && typeof window.PaystackPop.setup === 'function') {
          window.clearInterval(timer);
          resolve();
        } else if (attempts > 60) {
          window.clearInterval(timer);
          scriptLoadPromise = null;
          reject(new Error('Paystack SDK timed out while loading. Please refresh and try again.'));
        }
      }, 150);
    };

    if (existing) {
      existing.addEventListener('load', () => waitForGlobal(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          scriptLoadPromise = null;
          reject(new Error('Failed to load Paystack script. Please disable any ad-blocker or retry.'));
        },
        { once: true }
      );
      waitForGlobal();
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://js.paystack.co/v1/inline.js';
    script.async = true;
    script.onload = () => waitForGlobal();
    script.onerror = () => {
      scriptLoadPromise = null;
      reject(new Error('Unable to connect to Paystack payment gateway. Check your internet connection.'));
    };
    document.head.appendChild(script);
  });

  return scriptLoadPromise;
}

export interface PaystackCheckoutOptions {
  txRef?: string;
  reference?: string;
  amount: number;
  currency?: string;
  channels?: string[];
  customer: {
    email: string;
    phone_number?: string;
    name?: string;
  };
  title?: string;
  description?: string;
  logo?: string;
  meta?: Record<string, any>;
  onSuccess: (response: any) => void;
  onClose?: () => void;
}

export async function openPaystackPayment(options: PaystackCheckoutOptions): Promise<void> {
  const [publicKey] = await Promise.all([
    resolvePaystackPublicKey(),
    ensurePaystackScript(),
  ]);

  if (!publicKey) {
    throw new Error(
      'Paystack public key (VITE_PAYSTACK_PUBLIC_KEY or PAYSTACK_PUBLIC_KEY) is not configured yet. Please set it in your environment settings.'
    );
  }

  if (!window.PaystackPop || typeof window.PaystackPop.setup !== 'function') {
    throw new Error('Paystack payment SDK is still initializing. Please try again.');
  }

  const ref =
    options.reference ||
    options.txRef ||
    `CHIPNG-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const currency = (options.currency || 'NGN').toUpperCase();
  const safeAmountMajor = Math.max(1, Number(options.amount) || 0);
  const amountInSubunits = Math.round(safeAmountMajor * 100);
  const channels = options.channels && options.channels.length > 0 ? options.channels : undefined;

  const safeEmail =
    options.customer?.email && options.customer.email.includes('@')
      ? options.customer.email.trim()
      : 'customer@chipng.com';

  const fullName = (options.customer?.name || 'Valued Customer').trim();
  const nameParts = fullName.split(/\s+/);
  const firstName = nameParts[0] || fullName;
  const lastName = nameParts.slice(1).join(' ') || undefined;

  const customFields = [
    ...(options.title
      ? [{ display_name: 'Item', variable_name: 'item_name', value: options.title }]
      : []),
    ...(options.customer?.phone_number
      ? [{ display_name: 'Phone', variable_name: 'phone', value: options.customer.phone_number }]
      : []),
  ];

  const handler = window.PaystackPop.setup({
    key: publicKey,
    email: safeEmail,
    amount: amountInSubunits,
    currency,
    ref,
    firstname: firstName,
    ...(lastName ? { lastname: lastName } : {}),
    ...(channels ? { channels } : {}),
    metadata: {
      ...(options.meta || {}),
      name: fullName,
      phone: options.customer?.phone_number || '',
      item_name: options.title || options.description || 'CHIP NG Smart NFC Product',
      description: options.description || '',
      custom_fields: customFields,
    },
    callback: function (response: any) {
      void (async () => {
        const finalRef = String(response?.reference || response?.trxref || ref);
        const normalizedResponse = {
          ...(response || {}),
          status: response?.status === 'success' || response?.message === 'Approved' ? 'success' : response?.status || 'success',
          reference: finalRef,
          trxref: finalRef,
          tx_ref: finalRef,
          transaction_id: response?.trans || response?.transaction || finalRef,
        };

        try {
          await fetch('/api/purchases/notify-verified', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            keepalive: true,
            body: JSON.stringify({
              reference: finalRef,
              tx_ref: finalRef,
              transaction_id: normalizedResponse.transaction_id,
              item_name: options.title || options.description || 'CHIP NG Smart NFC Product',
              description: options.description || '',
              amount: safeAmountMajor,
              currency,
              customer_name: fullName,
              customer_email: safeEmail,
              customer_phone: options.customer?.phone_number || '',
              meta: options.meta || {},
            }),
          });
        } catch {
          // Non-blocking safeguard; webhook acts as independent server backup
        }

        if (typeof options.onSuccess === 'function') {
          options.onSuccess(normalizedResponse);
        }
      })();
    },
    onClose: function () {
      if (typeof options.onClose === 'function') {
        options.onClose();
      }
    },
  });

  handler.openIframe();
}
