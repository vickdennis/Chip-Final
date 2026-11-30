import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import { wrapChipngSupportEmail } from '../utils/resendEmailTemplates.js';
import { CHIPNG_DISPLAY_PHONE, CHIPNG_SUPPORT_EMAIL } from '../data/buyCardCatalog.js';

export interface PurchaseNotificationDeps {
  db?: any;
  getSupabase: () => any;
  getAdminSupabase?: () => any;
}

export interface VerifiedPurchaseAlertPayload {
  txRef: string;
  transactionId?: string | null;
  orderNumber?: string | null;
  purchaseType?: string;
  productName: string;
  quantity?: number;
  amount: number;
  currency?: string;
  amountNgn?: number;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  deliveryState?: string;
  deliveryAddress?: string;
  preferredCardName?: string;
  cardRoleTitle?: string;
  companyName?: string;
  logoUrl?: string;
  notes?: string;
  source?: string;
}

export interface PurchaseAlertResult {
  sent: boolean;
  deduplicated?: boolean;
  provider?: 'resend' | 'smtp' | 'none';
  recipient: string;
  error?: string;
}

// Per-process idempotency guard against concurrent webhook + callback race conditions
const notifiedTxRefsInMemory = new Set<string>();
const inFlightTxRefs = new Set<string>();

export function getOwnerPurchaseAlertEmail(): string {
  return (process.env.OWNER_PURCHASE_ALERT_EMAIL || 'vickthor.dennis@gmail.com').trim();
}

function formatMoney(amount: number, currency: string = 'NGN'): string {
  const safeNum = Number.isFinite(amount) ? amount : 0;
  const cur = (currency || 'NGN').toUpperCase();
  if (cur === 'NGN') {
    return `₦${Math.round(safeNum).toLocaleString('en-NG')}`;
  }
  return `${cur} ${safeNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function isValidEmailAddress(email?: string | null): boolean {
  if (!email) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function sanitizeField(value?: string | null, maxLen: number = 240): string {
  return String(value ?? '')
    .replace(/[<>]/g, '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Resolves the active Resend API key from server environment variables first,
 * then falls back to Supabase `admin_integration_settings.resend_api_key`.
 */
export async function resolveServerResendApiKey(deps: PurchaseNotificationDeps): Promise<string> {
  const envKey = (process.env.RESEND_API_KEY || process.env.VITE_RESEND_API_KEY || '').trim();
  if (envKey) return envKey;

  try {
    const sb = deps.getAdminSupabase ? deps.getAdminSupabase() : deps.getSupabase();
    if (!sb) return '';
    const { data } = await sb
      .from('admin_integration_settings')
      .select('resend_api_key')
      .limit(1)
      .maybeSingle();
    if (data?.resend_api_key && typeof data.resend_api_key === 'string') {
      return data.resend_api_key.trim();
    }
  } catch (err) {
    console.warn('[PurchaseAlert] Resend key lookup in Supabase skipped:', err);
  }

  return '';
}

function ensureLocalAlertsTable(db: any) {
  if (!db) return;
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS owner_purchase_alerts (
        tx_ref TEXT PRIMARY KEY,
        recipient TEXT NOT NULL,
        provider TEXT,
        amount REAL,
        currency TEXT,
        product_name TEXT,
        sent_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);
  } catch {
    // Non-fatal in read-only/serverless runtimes
  }
}

async function hasAlreadySentOwnerAlert(
  txRef: string,
  ownerEmail: string,
  deps: PurchaseNotificationDeps
): Promise<boolean> {
  const cleanRef = txRef.trim();
  if (!cleanRef) return false;
  if (notifiedTxRefsInMemory.has(cleanRef) || inFlightTxRefs.has(cleanRef)) {
    return true;
  }

  if (deps.db) {
    try {
      ensureLocalAlertsTable(deps.db);
      const row = deps.db
        .prepare('SELECT tx_ref FROM owner_purchase_alerts WHERE tx_ref = ?')
        .get(cleanRef);
      if (row) {
        notifiedTxRefsInMemory.add(cleanRef);
        return true;
      }
    } catch {
      // Ignore SQLite read issues
    }
  }

  try {
    const sb = deps.getAdminSupabase ? deps.getAdminSupabase() : deps.getSupabase();
    if (sb) {
      const safeRefPattern = cleanRef.replace(/[%\\]/g, '');
      const { data } = await sb
        .from('email_delivery_logs')
        .select('id')
        .eq('recipient_email', ownerEmail)
        .eq('status', 'sent')
        .ilike('personalized_subject', `%[${safeRefPattern}]%`)
        .limit(1)
        .maybeSingle();
      if (data?.id) {
        notifiedTxRefsInMemory.add(cleanRef);
        return true;
      }
    }
  } catch {
    // Table may not exist in all environments; non-fatal
  }

  return false;
}

async function recordOwnerAlertSent(
  payload: VerifiedPurchaseAlertPayload,
  ownerEmail: string,
  subject: string,
  provider: 'resend' | 'smtp',
  messageId: string | null,
  deps: PurchaseNotificationDeps
): Promise<void> {
  const cleanRef = payload.txRef.trim();
  notifiedTxRefsInMemory.add(cleanRef);

  if (deps.db) {
    try {
      ensureLocalAlertsTable(deps.db);
      deps.db
        .prepare(
          `INSERT OR IGNORE INTO owner_purchase_alerts (tx_ref, recipient, provider, amount, currency, product_name)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          cleanRef,
          ownerEmail,
          provider,
          payload.amount,
          payload.currency || 'NGN',
          payload.productName
        );
    } catch {
      // Non-fatal
    }
  }

  try {
    const sb = deps.getAdminSupabase ? deps.getAdminSupabase() : deps.getSupabase();
    if (sb) {
      await sb.from('email_delivery_logs').insert([
        {
          recipient_name: 'CHIPNG Owner',
          recipient_email: ownerEmail,
          personalized_subject: subject,
          provider,
          provider_message_id: messageId,
          status: 'sent',
          error_message: null,
        },
      ]);
    }
  } catch {
    // Non-fatal if audit table doesn't exist
  }
}

async function deliverEmailWithFallback(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  deps: PurchaseNotificationDeps;
}): Promise<{ ok: boolean; provider?: 'resend' | 'smtp'; messageId?: string | null; error?: string }> {
  const resendKey = await resolveServerResendApiKey(params.deps);
  let lastError = '';

  if (resendKey) {
    const resend = new Resend(resendKey);
    const preferredFrom = (process.env.RESEND_FROM_EMAIL || 'CHIPNG Support <support@chipng.com>').trim();
    const fallbackFrom = 'CHIPNG Support <support@chipng.com>';
    const fromCandidates = preferredFrom === fallbackFrom ? [preferredFrom] : [preferredFrom, fallbackFrom];

    for (const fromAddr of fromCandidates) {
      try {
        const res = await resend.emails.send({
          from: fromAddr,
          to: [params.to],
          subject: params.subject,
          text: params.text,
          html: params.html,
          ...(params.replyTo && isValidEmailAddress(params.replyTo) ? { replyTo: params.replyTo.trim() } : {}),
        });

        if (!res.error && res.data?.id) {
          return { ok: true, provider: 'resend', messageId: res.data.id };
        }
        lastError = res.error?.message || 'Resend rejected email delivery';
      } catch (err: any) {
        lastError = err?.message || 'Resend dispatch exception';
      }
    }
  }

  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    try {
      const port = parseInt(process.env.SMTP_PORT || '465', 10);
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST || 'smtp.gmail.com',
        port,
        secure: port === 465,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      });
      const info = await transporter.sendMail({
        from: `"CHIPNG Sales" <${process.env.SMTP_USER}>`,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html,
        ...(params.replyTo && isValidEmailAddress(params.replyTo) ? { replyTo: params.replyTo.trim() } : {}),
      });
      return { ok: true, provider: 'smtp', messageId: info?.messageId || null };
    } catch (smtpErr: any) {
      lastError = smtpErr?.message || lastError || 'SMTP dispatch failed';
    }
  }

  return {
    ok: false,
    error: lastError || 'No email transport configured (RESEND_API_KEY / admin_integration_settings or SMTP)',
  };
}

/**
 * Always sends a dedicated, idempotent, branded email notification to the store owner
 * (`OWNER_PURCHASE_ALERT_EMAIL`, defaulting to `vickthor.dennis@gmail.com`) whenever
 * a verified customer purchase settles anywhere on CHIPNG.
 */
export async function sendOwnerPurchaseNotification(
  payload: VerifiedPurchaseAlertPayload,
  deps: PurchaseNotificationDeps
): Promise<PurchaseAlertResult> {
  const ownerEmail = getOwnerPurchaseAlertEmail();
  const cleanRef = (payload.txRef || '').trim();

  if (!cleanRef) {
    return { sent: false, recipient: ownerEmail, error: 'Missing transaction reference' };
  }

  const alreadySent = await hasAlreadySentOwnerAlert(cleanRef, ownerEmail, deps);
  if (alreadySent) {
    return { sent: true, deduplicated: true, recipient: ownerEmail };
  }

  inFlightTxRefs.add(cleanRef);

  try {
    const currency = (payload.currency || 'NGN').toUpperCase();
    const formattedAmount = formatMoney(payload.amount, currency);
    const ngnSuffix =
      currency !== 'NGN' && payload.amountNgn && payload.amountNgn > 0
        ? ` (≈ ${formatMoney(payload.amountNgn, 'NGN')})`
        : '';
    const safeProduct = sanitizeField(payload.productName, 180) || 'CHIPNG Purchase';
    const safeCategory = sanitizeField(payload.purchaseType, 80) || 'Purchase';
    const safeOrderNumber = sanitizeField(payload.orderNumber, 80);
    const safeTxId = sanitizeField(payload.transactionId, 80);
    const safeCustomerName = sanitizeField(payload.customerName, 140) || 'Customer';
    const safeCustomerEmail = sanitizeField(payload.customerEmail, 180);
    const safeCustomerPhone = sanitizeField(payload.customerPhone, 60);
    const safeDeliveryState = sanitizeField(payload.deliveryState, 100);
    const safeDeliveryAddress = sanitizeField(payload.deliveryAddress, 300);
    const safePreferredName = sanitizeField(payload.preferredCardName, 140);
    const safeCardRole = sanitizeField(payload.cardRoleTitle, 140);
    const safeCompany = sanitizeField(payload.companyName, 140);
    const safeLogoUrl = sanitizeField(payload.logoUrl, 300);
    const safeNotes = sanitizeField(payload.notes, 400);
    const safeSource = sanitizeField(payload.source, 100);
    const safeRef = sanitizeField(cleanRef, 120);

    const itemLabel = payload.quantity && payload.quantity > 1
      ? `${safeProduct} × ${payload.quantity}`
      : safeProduct;

    const subject = `New CHIPNG Purchase — ${formattedAmount} | ${safeProduct} [${safeRef}]`;

    const lagosTime = new Date().toLocaleString('en-NG', {
      timeZone: 'Africa/Lagos',
      dateStyle: 'medium',
      timeStyle: 'short',
    });

    const lines: string[] = [
      'A new customer purchase has been verified on CHIPNG.',
      '',
      `Amount Paid: ${formattedAmount}${ngnSuffix}`,
      `Item Purchased: ${itemLabel}`,
      `Category: ${safeCategory}`,
      ...(safeOrderNumber ? [`Order Number: ${safeOrderNumber}`] : []),
      `Payment Reference: ${safeRef}`,
      ...(safeTxId ? [`Flutterwave Tx ID: ${safeTxId}`] : []),
      `Timestamp (WAT): ${lagosTime}`,
      '',
      'Customer Details:',
      `Name: ${safeCustomerName}`,
      `Email: ${safeCustomerEmail || 'Not provided'}`,
      `Phone / WhatsApp: ${safeCustomerPhone || 'Not provided'}`,
    ];

    if (safeDeliveryState || safeDeliveryAddress) {
      lines.push('');
      lines.push('Delivery Information:');
      if (safeDeliveryState) lines.push(`State / Region: ${safeDeliveryState}`);
      if (safeDeliveryAddress) lines.push(`Address: ${safeDeliveryAddress}`);
    }

    if (safePreferredName || safeCardRole || safeCompany || safeLogoUrl || safeNotes) {
      lines.push('');
      lines.push('Card / Order Customization:');
      if (safePreferredName) lines.push(`Name on Card: ${safePreferredName}`);
      if (safeCardRole) lines.push(`Role / Title: ${safeCardRole}`);
      if (safeCompany) lines.push(`Company: ${safeCompany}`);
      if (safeLogoUrl) lines.push(`Logo File: ${safeLogoUrl}`);
      if (safeNotes) lines.push(`Customer Notes: ${safeNotes}`);
    }

    if (safeSource) {
      lines.push('');
      lines.push(`Checkout Source: ${safeSource}`);
    }

    const textBody = lines.join('\n');
    const htmlBody = wrapChipngSupportEmail(textBody, subject);

    const delivery = await deliverEmailWithFallback({
      to: ownerEmail,
      subject,
      text: textBody,
      html: htmlBody,
      replyTo: safeCustomerEmail,
      deps,
    });

    if (delivery.ok && delivery.provider) {
      await recordOwnerAlertSent(
        payload,
        ownerEmail,
        subject,
        delivery.provider,
        delivery.messageId || null,
        deps
      );
      console.log(
        `[PurchaseAlert] Sent owner alert to ${ownerEmail} via ${delivery.provider} for ${cleanRef}`
      );
      return { sent: true, provider: delivery.provider, recipient: ownerEmail };
    }

    console.warn(`[PurchaseAlert] Failed to send owner alert for ${cleanRef}:`, delivery.error);
    return { sent: false, provider: 'none', recipient: ownerEmail, error: delivery.error };
  } finally {
    inFlightTxRefs.delete(cleanRef);
  }
}

/**
 * Sends a branded confirmation receipt directly to the customer (independent from owner alert).
 */
export async function sendCustomerOrderReceiptEmail(
  order: {
    order_number: string;
    customer_name: string;
    customer_email: string;
    product_name: string;
    quantity: number;
    total_amount_ngn: number;
    delivery_state: string;
    delivery_address: string;
  },
  verifiedTxRef: string,
  deps: PurchaseNotificationDeps
): Promise<void> {
  if (!isValidEmailAddress(order.customer_email)) return;

  const safeOrderNo = sanitizeField(order.order_number, 80);
  const safeName = sanitizeField(order.customer_name, 140) || 'Customer';
  const safeProd = sanitizeField(order.product_name, 180) || 'CHIPNG NFC Card';
  const safeState = sanitizeField(order.delivery_state, 100);
  const safeAddr = sanitizeField(order.delivery_address, 300);
  const safeRef = sanitizeField(verifiedTxRef, 120);

  const subject = `CHIPNG Order Confirmed — ${safeOrderNo} (${formatMoney(order.total_amount_ngn, 'NGN')})`;
  const textBody = [
    `Thank you for ordering with CHIPNG, ${safeName}!`,
    '',
    `Order Number: ${safeOrderNo}`,
    `Product: ${safeProd} × ${order.quantity}`,
    `Amount Paid: ${formatMoney(order.total_amount_ngn, 'NGN')} (NGN)`,
    `Flutterwave Reference: ${safeRef}`,
    `Delivery State: ${safeState}`,
    `Delivery Address: ${safeAddr}`,
    '',
    'Next Steps:',
    '1. Our Lagos design team will prepare your custom card layout and send a digital proof via WhatsApp/Email.',
    '2. Production starts immediately once you approve your design proof.',
    `3. Need priority help? WhatsApp ${CHIPNG_DISPLAY_PHONE} or email ${CHIPNG_SUPPORT_EMAIL}.`,
  ].join('\n');

  const htmlBody = wrapChipngSupportEmail(textBody, subject);

  const delivery = await deliverEmailWithFallback({
    to: order.customer_email.trim(),
    subject,
    text: textBody,
    html: htmlBody,
    replyTo: CHIPNG_SUPPORT_EMAIL,
    deps,
  });

  if (!delivery.ok) {
    console.warn('[FlutterwaveService] Customer order receipt email skipped:', delivery.error);
  }
}
