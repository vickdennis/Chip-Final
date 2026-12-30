import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, 
  Check, 
  ShieldCheck, 
  Truck, 
  Sparkles, 
  CreditCard, 
  Building2, 
  Copy, 
  ArrowRight, 
  Lock, 
  Loader2, 
  Zap, 
  CheckCircle2, 
  QrCode,
  Smartphone,
  ExternalLink
} from 'lucide-react';
import { FaWhatsapp } from 'react-icons/fa6';
import { ShopProduct } from './MakroShop';
import { trackTikTokEvent } from '../../utils/tiktokPixel';
import { trackFacebookPurchase } from '../../utils/conversionAnalytics';
import { toast } from '../Toast';
import { openPaystackPayment } from '../../utils/paystackClient';
import InternationalPhoneInput from '../InternationalPhoneInput';
import { useCurrency } from '../../context/CurrencyContext';
import { WORLD_COUNTRIES } from '../../utils/countryData';
import { formatCurrencyAmount, getInternationalShippingNgn } from '../../utils/currency';
import { CurrencySelector } from '../CurrencySelector';

interface MakroProductCheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  product: ShopProduct;
  onNavigate?: (view: any) => void;
}

const NIGERIAN_STATES = [
  'Lagos (Express 24-48h Delivery)',
  'Abuja FCT (Priority Express)',
  'Rivers (Port Harcourt)',
  'Ogun (Abeokuta / Sagamu)',
  'Oyo (Ibadan)',
  'Delta (Asaba / Warri)',
  'Edo (Benin City)',
  'Anambra (Awka / Onitsha)',
  'Enugu',
  'Kaduna',
  'Kano',
  'Akwa Ibom (Uyo)',
  'Cross River (Calabar)',
  'Imo (Owerri)',
  'Kwara (Ilorin)',
  'Ondo (Akure)',
  'Osun (Osogbo)',
  'Abia (Umuahia / Aba)',
  'Plateau (Jos)',
  'Other Nigerian State'
];

export const MakroProductCheckoutModal: React.FC<MakroProductCheckoutModalProps> = ({
  isOpen,
  onClose,
  product,
  onNavigate,
}) => {
  const lowerName = product.name.toLowerCase();
  const isTag =
    lowerName.includes('tag') ||
    lowerName.includes('disc') ||
    lowerName.includes('fob') ||
    lowerName.includes('sticker');
  const isGoogleReviewCard =
    lowerName.includes('google review') ||
    lowerName.includes('review card') ||
    (lowerName.includes('google') && lowerName.includes('review'));
  const hideLiveVisualizer = isTag || isGoogleReviewCard;

  // Determine default finish based on product
  const isMetal = lowerName.includes('metal');
  const isDebit = lowerName.includes('debit');
  const isWhite = lowerName.includes('white');

  const defaultFinish = isDebit
    ? 'gold'
    : isMetal
    ? 'silver'
    : isWhite
    ? 'white'
    : 'black';

  const [selectedFinish, setSelectedFinish] = useState<'silver' | 'black' | 'white' | 'gold'>(defaultFinish);

  // Card Engraving Customization fields
  const [engravedName, setEngravedName] = useState('');
  const [engravedTitle, setEngravedTitle] = useState('');
  const [handle, setHandle] = useState('');

  const { currency, countryCode, formatNgn, getCheckout } = useCurrency();

  // Delivery & Customer Contact Info
  const [customerName, setCustomerName] = useState('');
  const [email, setEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [deliveryCountry, setDeliveryCountry] = useState<string>(countryCode || 'NG');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [selectedState, setSelectedState] = useState('Lagos (Express 24-48h Delivery)');
  const [internationalRegion, setInternationalRegion] = useState('');

  // Add-ons & Payment options
  const [includePhoneTag, setIncludePhoneTag] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'paystack' | 'transfer'>('paystack');
  const [copiedBank, setCopiedBank] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [paymentSuccess, setPaymentSuccess] = useState<any>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Keep delivery country synced if IP detection finishes while modal hasn't been touched
  useEffect(() => {
    if (countryCode && deliveryCountry === 'NG' && countryCode !== 'NG') {
      setDeliveryCountry(countryCode);
    }
  }, [countryCode]);

  // If user switches to non-NGN currency or non-Nigeria destination, prioritize Paystack international cards/Apple Pay
  useEffect(() => {
    if ((currency !== 'NGN' || deliveryCountry !== 'NG') && paymentMethod === 'transfer') {
      setPaymentMethod('paystack');
    }
  }, [currency, deliveryCountry, paymentMethod]);

  const deliveryCountryObj = WORLD_COUNTRIES.find((c) => c.code === deliveryCountry) || WORLD_COUNTRIES[0];
  const isNigeriaDelivery = deliveryCountry === 'NG';

  // Price calculations supporting all homepage products (stored canonically in NGN)
  const getProductBasePrice = () => {
    if (isTag) {
      return Number(product.price || 8000);
    }
    if (isGoogleReviewCard) {
      return Number(product.price || 30000);
    }
    if (isMetal || isDebit) {
      return Number(product.price || (isDebit ? 100000 : 50000));
    }
    // PVC card finish based
    if (selectedFinish === 'black') return 35000;
    if (selectedFinish === 'white') return 30000;
    return lowerName.includes('black') ? 35000 : 30000;
  };

  const resolvedProductLabel = hideLiveVisualizer
    ? product.name
    : isMetal || isDebit
    ? `${product.name} (${selectedFinish === 'gold' ? 'Brushed Gold' : 'Silver'})`
    : selectedFinish === 'black'
    ? 'Black PVC Card (Custom UV Print)'
    : 'White PVC Card (Custom Print)';

  const getPrimaryProductImage = (): string | null => {
    if (!product.image_url) return null;
    try {
      const parsed = JSON.parse(product.image_url);
      if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === 'string') {
        return parsed[0];
      }
      if (typeof parsed === 'string' && parsed) return parsed;
    } catch {
      return product.image_url;
    }
    return null;
  };
  const primaryProductImage = getPrimaryProductImage();

  const basePrice = getProductBasePrice();
  const phoneTagPrice = includePhoneTag ? 7500 : 0;
  const subtotalNgn = basePrice + phoneTagPrice;
  const shippingNgn = getInternationalShippingNgn(deliveryCountry, subtotalNgn);
  const totalPrice = subtotalNgn + shippingNgn;
  const checkout = getCheckout(totalPrice);
  const formattedTotalPay = formatCurrencyAmount(checkout.checkoutAmount, checkout.checkoutCurrency);

  // Sync default finish when product changes
  useEffect(() => {
    setSelectedFinish(
      isDebit ? 'gold' : isMetal ? 'silver' : isWhite ? 'white' : 'black'
    );
  }, [product.id, isDebit, isMetal, isWhite]);

  // Track TikTok InitiateCheckout when checkout modal opens
  useEffect(() => {
    if (isOpen && product) {
      trackTikTokEvent('InitiateCheckout', {
        content_type: 'product',
        content_name: product.name,
        content_id: product.id,
        quantity: 1,
        value: checkout.checkoutAmount,
        currency: checkout.checkoutCurrency,
      });
    }
  }, [isOpen, product, checkout.checkoutAmount, checkout.checkoutCurrency]);

  // Handle ESC key press
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen && !isProcessing) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isProcessing, onClose]);

  // Prevent background scroll when modal is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const resolvedDeliveryDestination = isNigeriaDelivery
    ? `${selectedState}, Nigeria`
    : `${internationalRegion ? `${internationalRegion}, ` : ''}${deliveryCountryObj.name}`;

  const validateForm = () => {
    if (!customerName.trim()) {
      setErrorMessage('Please enter your full name for delivery.');
      return false;
    }
    if (!email.trim() || !email.includes('@')) {
      setErrorMessage('Please enter a valid email address for order receipt.');
      return false;
    }
    if (!whatsapp.trim() || whatsapp.trim().length < 8) {
      setErrorMessage('Please enter a valid WhatsApp phone number for courier updates.');
      return false;
    }
    if (!isNigeriaDelivery && !internationalRegion.trim()) {
      setErrorMessage('Please enter your city, state/province, and postal code for international DHL delivery.');
      return false;
    }
    if (!deliveryAddress.trim()) {
      setErrorMessage('Please provide your street or office delivery address.');
      return false;
    }
    setErrorMessage(null);
    return true;
  };

  const handlePaymentSuccess = async (reference: any) => {
    setIsProcessing(true);
    const refString = reference?.tx_ref || reference?.transaction_id || reference?.reference || reference?.trxref || `CHIP-${Date.now()}`;
    setPaymentSuccess({ ...reference, reference: refString });

    try {
      // 1. Verify and record on backend via Paystack verify endpoint
      await fetch(`/api/paystack/verify-ref/${encodeURIComponent(refString)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: customerName || engravedName,
          email: email.trim(),
          phone: whatsapp,
          card_type: resolvedProductLabel,
          amount: checkout.checkoutAmount,
          paid_amount: checkout.checkoutAmount,
          currency: checkout.checkoutCurrency,
          amount_ngn: totalPrice,
          country: deliveryCountryObj.name,
          delivery_address: `${deliveryAddress}, ${resolvedDeliveryDestination}`,
        }),
      }).catch(() => {});

      // 2. Persist lead as converted
      await fetch('/api/funnel/lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: customerName || engravedName,
          email: email.trim(),
          whatsapp,
          funnel_stage: 'converted',
          order_bumps: includePhoneTag ? ['phone_tag_sticker'] : [],
          estimated_amount: totalPrice,
          delivery_address: `${deliveryAddress}, ${resolvedDeliveryDestination}`,
        }),
      }).catch(() => {});

      // 3. Track TikTok CompletePayment & Facebook Purchase (Purchase only)
      trackTikTokEvent(
        'CompletePayment',
        {
          event_id: refString,
          content_type: 'product',
          content_name: product.name,
          content_id: product.id,
          quantity: 1,
          value: checkout.checkoutAmount,
          currency: checkout.checkoutCurrency,
        },
        {
          user: {
            email: email.trim(),
            phone: whatsapp,
          },
        }
      );

      trackFacebookPurchase({
        transactionId: refString,
        value: checkout.checkoutAmount,
        currency: checkout.checkoutCurrency,
        contentId: product.id,
        contentName: product.name,
        numItems: 1,
      });

      toast.success('Payment verified! Your custom NFC card has entered production.');
    } catch (err) {
      console.error('Error recording payment:', err);
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePaystackCheckout = async () => {
    if (!validateForm()) return;

    setIsProcessing(true);
    setErrorMessage(null);

    const txRef = `CHIP-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    trackTikTokEvent(
      'InitiateCheckout',
      {
        content_type: 'product',
        content_id: product.id,
        content_name: product.name,
        quantity: 1,
        value: checkout.checkoutAmount,
        currency: checkout.checkoutCurrency,
      },
      {
        user: {
          email: email.trim(),
          phone: whatsapp,
        },
      }
    );

    try {
      await openPaystackPayment({
        reference: txRef,
        amount: checkout.checkoutAmount,
        currency: checkout.checkoutCurrency,
        customer: {
          email: email.trim(),
          name: customerName,
          phone_number: whatsapp,
        },
        title: `CHIP NG — ${product.name}`,
        description: `Custom Laser Engraved NFC Card (Ship to: ${resolvedDeliveryDestination})`,
        meta: {
          product_name: resolvedProductLabel,
          card_tier: resolvedProductLabel,
          engraved_name: isTag ? customerName : (engravedName || customerName),
          engraved_title: engravedTitle,
          delivery_address: `${deliveryAddress}, ${resolvedDeliveryDestination}`,
          delivery_country: deliveryCountryObj.name,
          phone_tag_addon: includePhoneTag ? 'Yes' : 'No',
          base_ngn_total: totalPrice,
        },
        onSuccess: (res: any) => {
          setIsProcessing(false);
          handlePaymentSuccess(res || { reference: txRef });
        },
        onClose: () => {
          setIsProcessing(false);
          toast.info('Payment window closed. Your order details are saved.');
        },
      });
    } catch (err: any) {
      setIsProcessing(false);
      console.error('Paystack launch error:', err);
      setErrorMessage(err.message || 'Failed to open Paystack gateway. Please try again.');
    }
  };

  const handleCopyAccount = (accountNumber: string) => {
    navigator.clipboard.writeText(accountNumber);
    setCopiedBank(true);
    toast.success('Account number copied to clipboard!');
    setTimeout(() => setCopiedBank(false), 3000);
  };

  const handleBankTransferWhatsAppProof = () => {
    if (!validateForm()) return;

    const message = encodeURIComponent(
      `Hello CHIP NG Concierge, I just initiated a Direct Bank Transfer order on the homepage:\n\n` +
      `*Product:* ${resolvedProductLabel}\n` +
      `*Amount to Pay:* ₦${totalPrice.toLocaleString()} (${formattedTotalPay})\n` +
      `*Destination Bank:* CHIPNG PREMIER PLATFORM (PALMPAY: 898-8777-578)\n` +
      `*Name on Card:* ${engravedName || customerName}\n` +
      `*Role/Company:* ${engravedTitle || 'N/A'}\n` +
      `*Recipient Name:* ${customerName}\n` +
      `*WhatsApp:* ${whatsapp}\n` +
      `*Delivery Address:* ${deliveryAddress}, ${resolvedDeliveryDestination}\n` +
      `*Add-on Tag:* ${includePhoneTag ? 'Yes' : 'No'}\n\n` +
      `Attaching my payment receipt below for instant priority engraving & dispatch confirmation.`
    );
    window.open(`https://wa.me/2348100764154?text=${message}`, '_blank');
  };

  // Card Preview styling depending on finish
  const getCardStyle = () => {
    if (selectedFinish === 'gold') {
      return 'bg-gradient-to-tr from-[#A8862D] via-[#EBD67A] to-[#C49D3D] text-neutral-950 shadow-2xl border-amber-300/50';
    }
    if (selectedFinish === 'white') {
      return 'bg-gradient-to-tr from-neutral-100 via-white to-neutral-200 text-neutral-950 shadow-2xl border-neutral-300';
    }
    if (selectedFinish === 'silver') {
      return 'bg-gradient-to-tr from-[#C8CDD3] via-[#EEF0F3] to-[#9FA6B0] text-neutral-950 shadow-2xl border-neutral-300/80';
    }
    // Matte black PVC
    return 'bg-gradient-to-tr from-[#000000] via-[#111111] to-[#1a1a1a] text-white shadow-2xl border-white/5';
  };

  const modalMarkup = (
    <div
      className="fixed inset-0 z-[140] bg-black/80 backdrop-blur-md overflow-y-auto overscroll-contain animate-in fade-in duration-200"
      onClick={() => {
        if (!isProcessing) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`Order ${product.name}`}
    >
      <div className="min-h-full flex items-start sm:items-center justify-center p-3 sm:p-6">
        <div
          className="relative w-full max-w-5xl bg-white dark:bg-[#0D0F14] rounded-[28px] sm:rounded-[36px] border border-neutral-200 dark:border-white/15 shadow-[0_25px_90px_rgba(0,0,0,0.65)] my-auto max-h-[calc(100dvh-1.5rem)] sm:max-h-[92dvh] flex flex-col isolate"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Top Header Bar */}
          <div className="relative z-30 shrink-0 px-5 sm:px-8 py-4 sm:py-5 border-b border-neutral-100 dark:border-white/10 flex items-center justify-between rounded-t-[28px] sm:rounded-t-[36px] bg-neutral-50 dark:bg-[#13161F]">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-full bg-[#16a34a] flex items-center justify-center text-neutral-950 font-black text-xs shadow-xs shrink-0">
                <Zap className="w-4 h-4 fill-neutral-950" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-mono font-bold uppercase tracking-wider text-[#16a34a] dark:text-[#16a34a]">
                    CHIP NG Express Checkout
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold font-mono">
                    VERIFIED NTAG216
                  </span>
                </div>
                <h2 className="text-base sm:text-xl font-extrabold text-neutral-950 dark:text-white tracking-tight truncate">
                  {product.name}
                </h2>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
              <CurrencySelector compact />
              <button
                type="button"
                onClick={onClose}
                className="w-9 h-9 rounded-full bg-neutral-200/80 hover:bg-neutral-300 dark:bg-neutral-800 dark:hover:bg-neutral-700 flex items-center justify-center text-neutral-700 dark:text-neutral-200 transition-colors cursor-pointer"
                aria-label="Close checkout"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Modal Scrollable Body */}
          <div className="flex-1 overflow-y-auto overscroll-contain p-5 sm:p-8 rounded-b-[28px] sm:rounded-b-[36px] bg-white dark:bg-[#0D0F14]">
          {paymentSuccess ? (
            /* ================= SUCCESS STATE ================= */
            <div className="text-center py-10 max-w-xl mx-auto space-y-6">
              <div className="w-20 h-20 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/30 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-10 h-10" />
              </div>

              <div className="space-y-2">
                <span className="text-xs font-mono font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Payment Confirmed & Verified
                </span>
                <h3 className="text-2xl sm:text-3xl font-extrabold text-neutral-950 dark:text-white">
                  Your Card is Headed to Production!
                </h3>
                <p className="text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  Thank you, <strong className="text-neutral-950 dark:text-white">{customerName || engravedName}</strong>. Your custom laser engraving order for <strong className="text-neutral-950 dark:text-white">{product.name}</strong> has been transmitted to our Lagos workshop.
                </p>
              </div>

              {/* Order Metadata Box */}
              <div className="p-5 rounded-2xl bg-neutral-100 dark:bg-white/5 border border-neutral-200/80 dark:border-white/10 text-left space-y-3 font-mono text-xs">
                <div className="flex justify-between border-b border-neutral-200 dark:border-white/10 pb-2">
                  <span className="text-neutral-500">Order Reference</span>
                  <span className="font-bold text-neutral-950 dark:text-white">{paymentSuccess.reference}</span>
                </div>
                <div className="flex justify-between border-b border-neutral-200 dark:border-white/10 pb-2">
                  <span className="text-neutral-500">
                    {isTag ? 'Selected Hardware' : isGoogleReviewCard ? 'Business / Profile' : 'Engraved Name'}
                  </span>
                  <span className="font-bold text-neutral-950 dark:text-white">
                    {isTag ? product.name : (engravedName || customerName)}
                  </span>
                </div>
                <div className="flex justify-between border-b border-neutral-200 dark:border-white/10 pb-2">
                  <span className="text-neutral-500">Delivery Destination</span>
                  <span className="font-bold text-neutral-950 dark:text-white">{resolvedDeliveryDestination}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-500">Total Paid</span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">{formattedTotalPay}</span>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <a
                  href={`https://wa.me/2348100764154?text=${encodeURIComponent(`Hi CHIP NG! I just completed order ${paymentSuccess.reference} for ${product.name}. My name is ${customerName}.`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 py-3 px-5 rounded-full bg-emerald-600 text-white font-bold text-xs flex items-center justify-center gap-2 hover:bg-emerald-700 transition-colors shadow-md"
                >
                  <FaWhatsapp className="w-4 h-4" />
                  <span>WhatsApp Concierge Tracking</span>
                </a>
                <button
                  onClick={() => {
                    onClose();
                    if (onNavigate) onNavigate('user-dashboard');
                  }}
                  className="flex-1 py-3 px-5 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-neutral-950 font-bold text-xs flex items-center justify-center gap-2 hover:opacity-90 transition-opacity cursor-pointer shadow-md"
                >
                  <span>Open Your Digital Dashboard</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            /* ================= CHECKOUT MAIN LAYOUT ================= */
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              
              {/* LEFT COLUMN: Live Card Visualizer (business cards only) OR clean product summary + Guarantees */}
              <div className="lg:col-span-5 space-y-6">
                {!hideLiveVisualizer ? (
                  <>
                    <div>
                      <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-2">
                        Live Hardware Visualizer
                      </h3>
                      <p className="text-xs text-neutral-600 dark:text-neutral-300">
                        Preview your custom laser-engraved details in real time.
                      </p>
                    </div>

                    {/* 3D-Look Live Card Surface */}
                    <div className={`relative aspect-[1.586/1] rounded-2xl p-6 flex flex-col justify-between border transition-all duration-300 shadow-xl overflow-hidden ${getCardStyle()}`}>
                      {/* Subtle Light reflection overlay */}
                      <div className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/10 to-transparent pointer-events-none" />

                      {/* Top Bar of Card */}
                      <div className="relative z-10 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-md bg-white/20 backdrop-blur-md flex items-center justify-center font-black text-[10px] tracking-tight">
                            NG
                          </div>
                          <span className="font-extrabold text-xs tracking-wider uppercase opacity-90">
                            CHIP
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 opacity-80">
                          <Zap className="w-4 h-4 text-[#16a34a]" />
                          <span className="text-[10px] font-mono tracking-widest font-bold">NTAG216</span>
                        </div>
                      </div>

                      {/* Center Contactless Wave Icon */}
                      <div className="relative z-10 flex justify-end pr-2 opacity-50">
                        <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M8.5 16.5a5 5 0 0 1 0-9" />
                          <path d="M12 19a8.5 8.5 0 0 0 0-14" />
                          <path d="M15.5 21.5a12 12 0 0 0 0-19" />
                        </svg>
                      </div>

                      {/* Bottom Engraved Name & Role */}
                      <div className="relative z-10 space-y-0.5">
                        <div className="text-base sm:text-lg font-black tracking-tight uppercase truncate drop-shadow-xs">
                          {engravedName.trim() || 'YOUR NAME HERE'}
                        </div>
                        <div className="text-[11px] font-mono opacity-80 truncate uppercase tracking-wider">
                          {engravedTitle.trim() || 'FOUNDER & MANAGING DIRECTOR'}
                        </div>
                      </div>
                    </div>

                    {/* Material / Finish Selector */}
                    {isMetal || isDebit ? (
                      <div className="space-y-2.5 pt-1">
                        <label className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 block">
                          Choose Metal Finish
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedFinish('silver')}
                            className={`p-2.5 rounded-xl border text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
                              selectedFinish === 'silver'
                                ? 'border-neutral-400 bg-neutral-200 text-neutral-950 dark:bg-neutral-800 dark:text-white dark:border-neutral-300'
                                : 'border-neutral-200 dark:border-white/10 hover:border-neutral-400'
                            }`}
                          >
                            <span className="w-3.5 h-3.5 rounded-full bg-gradient-to-tr from-neutral-400 via-neutral-200 to-neutral-100 border border-neutral-400 shrink-0" />
                            <span className="truncate">Silver</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedFinish('gold')}
                            className={`p-2.5 rounded-xl border text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
                              selectedFinish === 'gold'
                                ? 'border-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                : 'border-neutral-200 dark:border-white/10 hover:border-neutral-400'
                            }`}
                          >
                            <span className="w-3.5 h-3.5 rounded-full bg-gradient-to-tr from-amber-600 via-amber-300 to-amber-500 border border-amber-600 shrink-0" />
                            <span className="truncate">Brushed Gold</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2.5 pt-1">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 block">
                            Choose PVC Card Style
                          </label>
                          <span className="text-[11px] font-mono text-[#16a34a] font-bold">
                            {selectedFinish === 'black' ? `${formatNgn(35000)} (UV Print)` : `${formatNgn(30000)} (Custom Print)`}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            onClick={() => setSelectedFinish('black')}
                            className={`p-3 rounded-2xl border text-xs font-bold flex flex-col gap-1 transition-all cursor-pointer ${
                              selectedFinish === 'black'
                                ? 'border-[#16a34a] bg-[#16a34a]/15 text-neutral-950 dark:text-white shadow-sm ring-1 ring-[#16a34a]'
                                : 'border-neutral-200 dark:border-white/10 hover:border-neutral-400 bg-neutral-50 dark:bg-white/5'
                            }`}
                          >
                            <div className="flex items-center justify-between w-full">
                              <div className="flex items-center gap-1.5">
                                <span className="w-3.5 h-3.5 rounded-full bg-neutral-950 border border-neutral-700 shrink-0" />
                                <span className="truncate">Black PVC</span>
                              </div>
                              <span className="text-[10px] font-mono font-bold text-[#16a34a]">{formatNgn(35000)}</span>
                            </div>
                            <span className="text-[10px] text-neutral-500 dark:text-neutral-400 text-left font-normal">
                              Tactile UV Print • VIP
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedFinish('white')}
                            className={`p-3 rounded-2xl border text-xs font-bold flex flex-col gap-1 transition-all cursor-pointer ${
                              selectedFinish === 'white'
                                ? 'border-[#16a34a] bg-[#16a34a]/15 text-neutral-950 dark:text-white shadow-sm ring-1 ring-[#16a34a]'
                                : 'border-neutral-200 dark:border-white/10 hover:border-neutral-400 bg-neutral-50 dark:bg-white/5'
                            }`}
                          >
                            <div className="flex items-center justify-between w-full">
                              <div className="flex items-center gap-1.5">
                                <span className="w-3.5 h-3.5 rounded-full bg-white border border-neutral-300 shrink-0" />
                                <span className="truncate">White PVC</span>
                              </div>
                              <span className="text-[10px] font-mono font-bold text-[#16a34a]">{formatNgn(30000)}</span>
                            </div>
                            <span className="text-[10px] text-neutral-500 dark:text-neutral-400 text-left font-normal">
                              Crisp Full-Color Print
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="rounded-2xl overflow-hidden border border-neutral-200/80 dark:border-white/10 bg-neutral-50 dark:bg-white/[0.03]">
                    {primaryProductImage && (
                      <div className="aspect-[16/10] w-full overflow-hidden bg-neutral-100 dark:bg-neutral-900">
                        <img
                          src={primaryProductImage}
                          alt={product.name}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                    <div className="p-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-neutral-950 dark:text-white">
                          {product.name}
                        </span>
                        <span className="text-xs font-mono font-bold text-[#16a34a]">
                          {formatNgn(basePrice)}
                        </span>
                      </div>
                      {product.description && (
                        <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                          {product.description}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* Built-in Guarantees Banner */}
                <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-white/[0.03] border border-neutral-200/80 dark:border-white/5 space-y-2.5 text-xs">
                  <div className="flex items-center gap-2 text-neutral-700 dark:text-neutral-300 font-medium">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span><strong>Sub-10ms NFC Response:</strong> Zero battery, zero apps required.</span>
                  </div>
                  <div className="flex items-center gap-2 text-neutral-700 dark:text-neutral-300 font-medium">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span><strong>Global DHL Express Shipping:</strong> 24-48h Nigeria, 3-6 days worldwide.</span>
                  </div>
                  <div className="flex items-center gap-2 text-neutral-700 dark:text-neutral-300 font-medium">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span><strong>12-Month Hardware Guarantee:</strong> Free replacement on chip failure.</span>
                  </div>
                  <div className="flex items-center gap-2 text-neutral-700 dark:text-neutral-300 font-medium">
                    <Sparkles className="w-4 h-4 text-[#16a34a] dark:text-[#16a34a] shrink-0" />
                    <span><strong>Bonus Included:</strong> Free 3 Months Pro Analytics Dashboard.</span>
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN: Customer Details, Delivery & Instant Payment */}
              <div className="lg:col-span-7 space-y-5">
                
                {errorMessage && (
                  <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-400 text-xs font-semibold flex items-center gap-2">
                    <span>⚠</span>
                    <span>{errorMessage}</span>
                  </div>
                )}

                {/* SECTION 1: Card Engraving or Google Review Business Details (skipped for Smart Tags) */}
                {!isTag && (
                  <div className="space-y-3 pb-4 border-b border-neutral-200/80 dark:border-white/10">
                    <span className="text-xs font-mono font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 block">
                      {isGoogleReviewCard
                        ? '1. Google Review Business Details'
                        : '1. Card Surface Engraving Details'}
                    </span>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1 block">
                          {isGoogleReviewCard ? 'Business Name *' : 'Name on Card *'}
                        </label>
                        <input
                          type="text"
                          placeholder={isGoogleReviewCard ? "e.g. Bella's Lounge Lekki" : 'e.g. Victor Dennis'}
                          value={engravedName}
                          onChange={(e) => setEngravedName(e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-medium text-neutral-950 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1 block">
                          {isGoogleReviewCard ? 'Google Review Link / Location' : 'Title / Company on Card'}
                        </label>
                        <input
                          type="text"
                          placeholder={isGoogleReviewCard ? 'e.g. g.page/r/... or Lekki Phase 1' : 'e.g. Founder & CEO'}
                          value={engravedTitle}
                          onChange={(e) => setEngravedTitle(e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-medium text-neutral-950 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* SECTION 2: Recipient Contact & Delivery Address */}
                <div className="space-y-3 pb-4 border-b border-neutral-200/80 dark:border-white/10">
                  <span className="text-xs font-mono font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 block">
                    {isTag ? '1. Recipient & Global Dispatch' : '2. Recipient & Global Dispatch'}
                  </span>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1 block">
                        Your Full Name *
                      </label>
                      <input
                        type="text"
                        placeholder="Receiver's name"
                        value={customerName}
                        onChange={(e) => {
                          setCustomerName(e.target.value);
                          if (!engravedName) setEngravedName(e.target.value);
                        }}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-medium text-neutral-950 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1 block">
                        WhatsApp Phone Number (All Countries) *
                      </label>
                      <InternationalPhoneInput
                        value={whatsapp}
                        onChange={setWhatsapp}
                        placeholder="e.g. 810 000 0000 or 7911 123456"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1 block">
                        Email Address (for order receipt & dashboard) *
                      </label>
                      <input
                        type="email"
                        placeholder="yourname@gmail.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-medium text-neutral-950 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1 block">
                        Delivery Country *
                      </label>
                      <select
                        value={deliveryCountry}
                        onChange={(e) => setDeliveryCountry(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 dark:border-white/10 bg-white dark:bg-neutral-900 text-xs font-medium text-neutral-950 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a] cursor-pointer"
                      >
                        {WORLD_COUNTRIES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.flag} {c.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1 block">
                        {isNigeriaDelivery ? 'Delivery State (Nigeria) *' : 'City / State & Postal Code *'}
                      </label>
                      {isNigeriaDelivery ? (
                        <select
                          value={selectedState}
                          onChange={(e) => setSelectedState(e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 dark:border-white/10 bg-white dark:bg-neutral-900 text-xs font-medium text-neutral-950 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a] cursor-pointer"
                        >
                          {NIGERIAN_STATES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          placeholder="e.g. London SW1A 1AA / New York, NY 10001"
                          value={internationalRegion}
                          onChange={(e) => setInternationalRegion(e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-medium text-neutral-950 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]"
                        />
                      )}
                    </div>

                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1 block">
                        Street Address / Landmark / Office *
                      </label>
                      <input
                        type="text"
                        placeholder={isNigeriaDelivery ? 'e.g. 15 Admiralty Way, Lekki Phase 1, Lagos' : 'e.g. 221B Baker Street, Flat 4'}
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 dark:border-white/10 bg-white dark:bg-white/5 text-xs font-medium text-neutral-950 dark:text-white outline-none focus:ring-2 focus:ring-[#16a34a]"
                      />
                    </div>
                  </div>
                </div>

                {/* SECTION 3: 1-Click Order Bump Add-on */}
                <div 
                  onClick={() => setIncludePhoneTag(!includePhoneTag)}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                    includePhoneTag
                      ? 'border-[#16a34a] bg-[#16a34a]/10 dark:bg-[#16a34a]/5'
                      : 'border-neutral-200 dark:border-white/10 hover:border-neutral-300'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className={`w-5 h-5 rounded-md mt-0.5 flex items-center justify-center border transition-colors ${
                      includePhoneTag
                        ? 'bg-[#16a34a] border-[#16a34a] text-neutral-950'
                        : 'border-neutral-400 bg-white dark:bg-white/10'
                    }`}>
                      {includePhoneTag && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-neutral-950 dark:text-white">
                          Add Backup Phone Tap NFC Sticker
                        </span>
                        <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 uppercase">
                          Save 40%
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                        Stick on the back of your smartphone for effortless backup contact sharing.
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-bold text-neutral-950 dark:text-white font-mono">+{formatNgn(7500)}</div>
                    <div className="text-[10px] text-neutral-400 line-through font-mono">{formatNgn(12000)}</div>
                  </div>
                </div>

                {/* SECTION 4: Payment Method Selection */}
                <div className="space-y-3">
                  <span className="text-xs font-mono font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 block">
                    {isTag ? `2. Select Payment Method (${checkout.checkoutCurrency})` : `3. Select Payment Method (${checkout.checkoutCurrency})`}
                  </span>

                  <div className={`grid gap-2.5 ${isNigeriaDelivery && currency === 'NGN' ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('paystack')}
                      className={`p-3 rounded-2xl border text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        paymentMethod === 'paystack'
                          ? 'border-emerald-500 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 shadow-xs'
                          : 'border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-400 hover:border-neutral-400'
                      }`}
                    >
                      <CreditCard className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>
                        {currency === 'NGN'
                          ? 'Paystack (Cards / Bank / USSD / Apple Pay)'
                          : `Pay in ${checkout.checkoutCurrency} (Visa / Mastercard / Apple Pay)`}
                      </span>
                    </button>

                    {isNigeriaDelivery && currency === 'NGN' && (
                      <button
                        type="button"
                        onClick={() => setPaymentMethod('transfer')}
                        className={`p-3 rounded-2xl border text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                          paymentMethod === 'transfer'
                            ? 'border-[#16a34a] bg-[#16a34a]/15 text-neutral-950 dark:text-[#16a34a] shadow-xs'
                            : 'border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-400 hover:border-neutral-400'
                        }`}
                      >
                        <Building2 className="w-4 h-4 text-[#16a34a] dark:text-[#16a34a]" />
                        <span>Direct Bank Transfer (NGN Only)</span>
                      </button>
                    )}
                  </div>

                  {paymentMethod === 'transfer' && isNigeriaDelivery && currency === 'NGN' && (
                    <div className="p-4 rounded-2xl bg-neutral-100 dark:bg-white/5 border border-neutral-200 dark:border-white/10 space-y-3 text-xs">
                      <div className="flex items-center justify-between pb-2 border-b border-neutral-200 dark:border-white/10">
                        <span className="text-neutral-500 font-mono">Bank Name</span>
                        <span className="font-bold text-neutral-950 dark:text-white flex items-center gap-1.5">
                          <span>PALMPAY</span>
                        </span>
                      </div>
                      <div className="flex items-center justify-between pb-2 border-b border-neutral-200 dark:border-white/10">
                        <span className="text-neutral-500 font-mono">Account Name</span>
                        <span className="font-bold text-neutral-950 dark:text-white tracking-wide">CHIPNG PREMIER PLATFORM</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="text-neutral-500 font-mono text-[11px]">Account Number</div>
                          <div className="text-base sm:text-lg font-extrabold text-neutral-950 dark:text-white font-mono tracking-wider">
                            898-8777-578
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyAccount('8988777578')}
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-xs font-semibold flex items-center gap-1.5 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-50 cursor-pointer shadow-2xs"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>{copiedBank ? 'Copied!' : 'Copy'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* SECTION 5: Order Breakdown & Primary Payment CTA */}
                <div className="pt-3 border-t border-neutral-200/80 dark:border-white/10 space-y-3">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-neutral-500">Subtotal ({product.name}):</span>
                    <span className="font-bold text-neutral-950 dark:text-white">{formatNgn(basePrice)}</span>
                  </div>

                  {includePhoneTag && (
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-neutral-500">Phone Tap Sticker Add-on:</span>
                      <span className="font-bold text-neutral-950 dark:text-white">+{formatNgn(7500)}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-neutral-500">
                      {isNigeriaDelivery
                        ? 'Nationwide Express Delivery (DHL/GIG):'
                        : `DHL Express Worldwide (${deliveryCountryObj.name}):`}
                    </span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      {shippingNgn === 0 ? '-' : formatNgn(shippingNgn)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-neutral-200 dark:border-white/10 gap-3">
                    <div>
                      <span className="text-[10px] uppercase font-mono tracking-wider text-neutral-400 block">Total Due</span>
                      <span className="text-2xl sm:text-3xl font-black font-mono text-neutral-950 dark:text-white tabular-nums">
                        {formatNgn(totalPrice)}
                      </span>
                      {checkout.isFallbackToUsd && (
                        <span className="text-[10px] font-mono text-neutral-500 block">
                          Settled as {formattedTotalPay} USD
                        </span>
                      )}
                    </div>

                    {paymentMethod === 'paystack' ? (
                      <button
                        type="button"
                        onClick={handlePaystackCheckout}
                        disabled={isProcessing}
                        className="group flex items-center gap-2 px-6 sm:px-8 py-3.5 rounded-full bg-[#16a34a] text-white font-black text-xs sm:text-sm hover:opacity-95 active:scale-95 transition-all shadow-lg cursor-pointer disabled:opacity-50"
                      >
                        {isProcessing ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Launching Paystack...</span>
                          </>
                        ) : (
                          <>
                            <Lock className="w-4 h-4" />
                            <span>Pay {formattedTotalPay} with Paystack</span>
                            <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                          </>
                        )}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleBankTransferWhatsAppProof}
                        className="group flex items-center gap-2 px-6 sm:px-8 py-3.5 rounded-full bg-emerald-600 text-white font-black text-xs sm:text-sm hover:bg-emerald-700 active:scale-95 transition-all shadow-lg cursor-pointer"
                      >
                        <FaWhatsapp className="w-4 h-4" />
                        <span>Send Transfer Proof on WhatsApp</span>
                      </button>
                    )}
                  </div>

                  {/* Security Trust Badges */}
                  <div className="pt-2 flex items-center justify-center gap-4 text-[11px] text-neutral-400 font-mono">
                    <span className="flex items-center gap-1">
                      <Lock className="w-3 h-3 text-emerald-500" /> 256-Bit SSL Encrypted
                    </span>
                    <span>&bull;</span>
                    <span className="flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-emerald-500" /> Paystack Verified Merchant
                    </span>
                    <span>&bull;</span>
                    <span className="flex items-center gap-1">
                      <Truck className="w-3 h-3 text-emerald-500" /> Tracked Dispatch
                    </span>
                  </div>
                </div>

              </div>

            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalMarkup, document.body) : modalMarkup;
};
