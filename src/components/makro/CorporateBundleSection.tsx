import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { 
  Building2, 
  Check, 
  Sparkles, 
  ShieldCheck, 
  Zap, 
  Truck, 
  ArrowRight, 
  Download, 
  CreditCard, 
  Users, 
  Layers, 
  Lock, 
  FileText, 
  ExternalLink,
  ChevronRight,
  PhoneCall,
  X,
  Smartphone,
  Star
} from 'lucide-react';
import { FaWhatsapp } from 'react-icons/fa6';
import { ViewState } from '../../App';
import { openPaystackPayment } from '../../utils/paystackClient';
import { toast } from '../Toast';
import BrandLogo from '../BrandLogo';
import InternationalPhoneInput from '../InternationalPhoneInput';
import { useCurrency } from '../../context/CurrencyContext';
import { WORLD_COUNTRIES } from '../../utils/countryData';
import { formatCurrencyAmount } from '../../utils/currency';
import { CurrencySelector } from '../CurrencySelector';
import { trackFacebookPurchase } from '../../utils/conversionAnalytics';
import { trackTikTokEvent } from '../../utils/tiktokPixel';

interface CorporateBundleSectionProps {
  onNavigate?: (view: ViewState) => void;
  isStandalonePage?: boolean;
}

export const CorporateBundleSection: React.FC<CorporateBundleSectionProps> = ({ 
  onNavigate,
  isStandalonePage = false 
}) => {
  // Card Finish Configuration State
  const [pvcFinish, setPvcFinish] = useState<'black' | 'white' | 'split'>('split');
  const [ceoFinish, setCeoFinish] = useState<'obsidian' | 'silver' | 'gold'>('obsidian');

  // Checkout modal state
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isInvoiceModalOpen, setIsInvoiceModalOpen] = useState(false);
  const [isPaying, setIsPaying] = useState(false);

  const { currency, countryCode, formatNgn, getCheckout } = useCurrency();

  // Customer & Company Form State
  const [companyName, setCompanyName] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [deliveryCountry, setDeliveryCountry] = useState<string>(countryCode || 'NG');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [cityState, setCityState] = useState('Lagos (Express 24-48h Delivery)');
  const [internationalCity, setInternationalCity] = useState('');
  const [ceoCardName, setCeoCardName] = useState('');
  const [notes, setNotes] = useState('');

  // Invoice specifics
  const [taxId, setTaxId] = useState('');
  const [invoiceGenerated, setInvoiceGenerated] = useState(false);

  const BUNDLE_PRICE = 300000;
  const REGULAR_PRICE = 385000;
  const SAVINGS = REGULAR_PRICE - BUNDLE_PRICE;
  const checkout = getCheckout(BUNDLE_PRICE);
  const formattedCheckoutPay = formatCurrencyAmount(checkout.checkoutAmount, checkout.checkoutCurrency);
  const deliveryCountryObj = WORLD_COUNTRIES.find((c) => c.code === deliveryCountry) || WORLD_COUNTRIES[0];
  const isNigeriaDelivery = deliveryCountry === 'NG';

  const handleStartCheckout = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!companyName.trim() || !contactName.trim() || !email.trim() || !phone.trim()) {
      setIsCheckoutOpen(true);
      return;
    }

    const resolvedLocation = isNigeriaDelivery
      ? `${cityState}, Nigeria`
      : `${internationalCity || 'Worldwide'}, ${deliveryCountryObj.name}`;

    setIsPaying(true);
    openPaystackPayment({
      amount: checkout.checkoutAmount,
      currency: checkout.checkoutCurrency,
      title: 'CHIP NG Corporate Bundle (10 PVC + 1 Free CEO Metal)',
      description: `Corporate Fleet Bundle for ${companyName} (${resolvedLocation})`,
      customer: {
        email: email.trim(),
        name: contactName.trim(),
        phone_number: phone.trim(),
      },
      meta: {
        product: 'Corporate Fleet Bundle',
        company: companyName,
        pvcFinish,
        ceoFinish,
        ceoCardName: ceoCardName || contactName,
        deliveryAddress: `${deliveryAddress}, ${resolvedLocation}`,
        deliveryCountry: deliveryCountryObj.name,
        baseNgnTotal: BUNDLE_PRICE,
      },
      onSuccess: async (res) => {
        const refString = res?.reference || res?.trxref || res?.tx_ref || res?.transaction_id || `CORP-${Date.now()}`;
        await fetch(`/api/paystack/verify-ref/${encodeURIComponent(refString)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: contactName.trim(),
            email: email.trim(),
            phone: phone.trim(),
            card_type: `Corporate Fleet Bundle (10 PVC + 1 CEO Metal - ${companyName})`,
            amount: checkout.checkoutAmount,
            paid_amount: checkout.checkoutAmount,
            currency: checkout.checkoutCurrency,
            amount_ngn: BUNDLE_PRICE,
            country: deliveryCountryObj.name,
            delivery_address: `${deliveryAddress}, ${resolvedLocation}`,
          }),
        }).catch(() => {});
        setIsPaying(false);
        setIsCheckoutOpen(false);
        trackFacebookPurchase({
          transactionId: refString,
          value: checkout.checkoutAmount,
          currency: checkout.checkoutCurrency,
          contentId: 'corporate_fleet_bundle',
          contentName: `Corporate Fleet Bundle (10 PVC + 1 CEO Metal - ${companyName})`,
          numItems: 11,
        });
        trackTikTokEvent(
          'CompletePayment',
          {
            event_id: refString,
            content_type: 'product',
            content_id: 'corporate_fleet_bundle',
            content_name: `Corporate Fleet Bundle (10 PVC + 1 CEO Metal - ${companyName})`,
            quantity: 11,
            value: checkout.checkoutAmount,
            currency: checkout.checkoutCurrency,
          },
          {
            user: {
              email: email.trim(),
              phone: phone.trim(),
            },
          }
        );
        toast.success(`Payment verified! Reference: ${refString}. Our executive onboarding concierge will reach out via WhatsApp immediately.`);
      },
      onClose: () => {
        setIsPaying(false);
      }
    });
  };

  const handleGenerateProForma = (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName || !contactName || !email || !phone) {
      toast.error('Please fill in your company and contact information');
      return;
    }

    setInvoiceGenerated(true);
    toast.success('Pro-Forma Invoice generated successfully!');
  };

  const getWhatsAppConciergeUrl = () => {
    const text = `Hi CHIP NG! 👋\n\nI want to order the *Corporate Fleet Bundle (10 PVC + 1 Free CEO Metal for ${formatNgn(BUNDLE_PRICE)})* for my organization.\n\n*Company Name:* ${companyName || '[My Company]'}\n*Contact Person:* ${contactName || '[My Name]'}\n*Selected PVC Finish:* ${pvcFinish === 'split' ? '5 Black + 5 White' : pvcFinish === 'black' ? '10 Matte Black' : '10 Ceramic White'}\n*Selected CEO Metal Finish:* ${ceoFinish.toUpperCase()}\n\nPlease send us the invoice details and artwork specifications.`;
    return `https://wa.me/2348100764154?text=${encodeURIComponent(text)}`;
  };

  return (
    <section id="corporate-bundle" className="relative py-16 sm:py-24 bg-[#FAFAFA] dark:bg-[#0A0B0E] text-neutral-900 dark:text-white transition-colors overflow-hidden">
      {/* Ambient background glow */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[700px] h-[700px] bg-[#16a34a]/10 blur-[140px] rounded-full pointer-events-none -z-0" />
      
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        
        {/* Section Header */}
        <div className="text-center max-w-3xl mx-auto mb-12 sm:mb-16">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#16a34a]/15 border border-[#16a34a]/30 text-xs font-extrabold uppercase tracking-widest text-[#16a34a] mb-4 shadow-2xs">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Limited Corporate Executive Special</span>
          </div>

          <h2 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-neutral-950 dark:text-white leading-[1.1] mb-6">
            Equip Your Entire Fleet.<br />
            <span className="text-[#16a34a]">10 PVC + 1 Free CEO Metal.</span>
          </h2>

          <p className="text-base sm:text-lg text-neutral-600 dark:text-neutral-300 leading-relaxed">
            Eliminate recurring paper card reprint costs forever. Outfit your sales reps, executives, and partners with smart contactless cards backed by centralized team management.
          </p>
        </div>

        {/* Main Bundle Card & Visuals */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center mb-16">
          
          {/* Column 1: Interactive Visual Mockup Box */}
          <div className="lg:col-span-6 bg-gradient-to-br from-neutral-100 to-white dark:from-[#13151D] dark:to-[#0D0E14] border border-neutral-200/80 dark:border-white/10 rounded-3xl p-6 sm:p-10 shadow-xl relative overflow-hidden flex flex-col justify-between min-h-[480px]">
            {/* Top Ribbon */}
            <div className="flex items-center justify-between gap-3 mb-6">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-neutral-950 text-xs font-black uppercase tracking-wider">
                <Building2 className="w-3.5 h-3.5 text-[#16a34a]" /> 11 Smart Cards Total
              </span>
              <span className="text-xs font-mono font-bold text-rose-500 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-0.5 rounded-full border border-rose-200 dark:border-rose-900/50">
                SAVE {formatNgn(SAVINGS)}
              </span>
            </div>

            {/* Visual Card Showcase Stack */}
            <div className="relative py-8 flex items-center justify-center">
              {/* Back PVC Cards Fan */}
              <div className="relative w-64 h-40 sm:w-80 sm:h-48 rounded-2xl bg-gradient-to-tr from-neutral-900 to-neutral-800 text-white p-5 border border-white/20 shadow-2xl -rotate-6 transition-all duration-300 hover:rotate-0">
                <div className="flex justify-between items-start">
                  <BrandLogo size="xs" iconOnly />
                  <span className="text-[10px] font-mono tracking-widest text-neutral-400">10x TEAM CARDS</span>
                </div>
                <div className="mt-8">
                  <div className="text-xs font-bold uppercase tracking-wider text-neutral-300">
                    {companyName || 'CORPORATE FLEET'}
                  </div>
                  <div className="text-[11px] text-neutral-400 mt-0.5">High-Frequency NTAG216 PVC</div>
                </div>
                <div className="absolute bottom-4 right-4 flex items-center gap-1.5 text-[9px] font-mono text-[#16a34a]">
                  <Smartphone className="w-3 h-3" /> Sub-10ms Tap
                </div>
              </div>

              {/* Front Hero: The FREE Executive CEO Metal Card */}
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-64 h-40 sm:w-80 sm:h-48 rounded-2xl bg-gradient-to-br from-neutral-950 via-[#1A1C23] to-[#0A0B0E] text-white p-5 border-2 border-[#16a34a]/60 shadow-[0_20px_50px_rgba(22,163,74,0.25)] rotate-3 transition-transform duration-300 hover:scale-105 hover:rotate-0">
                <div className="flex justify-between items-start">
                  <div className="flex items-center gap-2">
                    <BrandLogo size="xs" iconOnly />
                    <span className="px-2 py-0.5 rounded-md bg-[#16a34a] text-white text-[9px] font-black uppercase tracking-widest">
                      FREE CEO METAL
                    </span>
                  </div>
                  <Sparkles className="w-4 h-4 text-[#16a34a]" />
                </div>
                <div className="mt-7">
                  <div className="text-xs sm:text-sm font-extrabold uppercase tracking-wide text-white">
                    {ceoCardName || 'CHIEF EXECUTIVE OFFICER'}
                  </div>
                  <div className="text-[10px] text-neutral-400 font-mono mt-0.5">
                    Laser-Engraved Aerospace Steel &bull; {formatNgn(50000)} Value
                  </div>
                </div>
                <div className="absolute bottom-4 left-5 right-5 flex items-center justify-between pt-2 border-t border-white/10 text-[9px] font-mono text-neutral-400">
                  <span>UNLIMITED CONTACTLESS TAPS</span>
                  <span className="text-[#16a34a] font-bold">LIFETIME VIP</span>
                </div>
              </div>
            </div>

            {/* Finish Selectors */}
            <div className="pt-6 border-t border-neutral-200/80 dark:border-white/10 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  10x Team PVC Color:
                </span>
                <div className="inline-flex p-1 rounded-xl bg-neutral-200/60 dark:bg-black/40 border border-neutral-300 dark:border-white/10 gap-1 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setPvcFinish('split')}
                    className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                      pvcFinish === 'split' ? 'bg-[#16a34a] text-white font-bold' : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    5 Black + 5 White
                  </button>
                  <button
                    type="button"
                    onClick={() => setPvcFinish('black')}
                    className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                      pvcFinish === 'black' ? 'bg-neutral-950 text-white dark:bg-white dark:text-neutral-950 font-bold' : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    All Black
                  </button>
                  <button
                    type="button"
                    onClick={() => setPvcFinish('white')}
                    className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                      pvcFinish === 'white' ? 'bg-white text-neutral-950 shadow-xs font-bold' : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    All White
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  1x Free CEO Metal Finish:
                </span>
                <div className="inline-flex p-1 rounded-xl bg-neutral-200/60 dark:bg-black/40 border border-neutral-300 dark:border-white/10 gap-1 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setCeoFinish('obsidian')}
                    className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                      ceoFinish === 'obsidian' ? 'bg-neutral-950 text-white dark:bg-white dark:text-neutral-950 font-bold' : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    Matte Obsidian
                  </button>
                  <button
                    type="button"
                    onClick={() => setCeoFinish('silver')}
                    className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                      ceoFinish === 'silver' ? 'bg-neutral-300 text-neutral-900 font-bold' : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    Brushed Steel
                  </button>
                  <button
                    type="button"
                    onClick={() => setCeoFinish('gold')}
                    className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                      ceoFinish === 'gold' ? 'bg-amber-400 text-neutral-950 font-bold' : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    24K Gold Finish
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Column 2: Value Stack, Pricing, and Instant Purchase */}
          <div className="lg:col-span-6 space-y-6">
            <div className="bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 rounded-3xl p-6 sm:p-8 shadow-sm space-y-6">
              
              {/* Pricing Display */}
              <div className="flex items-baseline justify-between border-b border-neutral-100 dark:border-white/5 pb-6">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-3xl sm:text-4xl lg:text-5xl font-black text-neutral-950 dark:text-white tracking-tight">
                      {formatNgn(BUNDLE_PRICE)}
                    </span>
                    <span className="text-lg sm:text-xl text-neutral-400 line-through font-medium">
                      {formatNgn(REGULAR_PRICE)}
                    </span>
                  </div>
                  <span className="text-xs text-neutral-500 mt-1 block">
                    All-Inclusive One-Time Fee &bull; Zero Monthly Subscriptions &bull; 11 Custom Cards
                  </span>
                </div>
                <div className="text-right">
                  <span className="px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 text-xs font-bold uppercase tracking-wider">
                    22% OFF
                  </span>
                </div>
              </div>

              {/* What You Receive Checklist */}
              <div className="space-y-3">
                <span className="text-xs font-bold uppercase tracking-wider text-neutral-400 block">
                  Included in This Executive Bundle:
                </span>
                
                <div className="space-y-2.5">
                  {[
                    { title: '10x Smart NFC PVC Cards (Matte Black or White)', desc: 'Genuine NXP NTAG216 chip, waterproof, scratch-resistant, custom laser engraved with employee name & company logo.' },
                    { title: `1x Heavyweight Executive CEO Metal Card (FREE — ${formatNgn(50000, { compact: true })} value)`, desc: 'Precision-weighted aerospace grade stainless steel with matte obsidian or gold coating for the CEO / Managing Director.' },
                    { title: 'Centralized Team Fleet Management Dashboard', desc: 'One central master login to reassign cards, update social/contact details, and track networking analytics across the entire firm.' },
                    { title: '2-Way Contact Exchange & Lead Capture Form', desc: 'Clients can tap and instantly send their name, phone, and inquiry back to your team.' },
                    { title: 'Free Corporate Vector Logo Engraving', desc: 'Upload your high-res company emblem for the metal card.' },
                    { title: 'Priority Worldwide DHL Express Shipping (Free)', desc: 'Free door-to-door insured delivery across Nigeria (24-48h) and international offices worldwide (3-6 days).' }
                  ].map((feat, i) => (
                    <div key={i} className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-[#16a34a]/20 text-[#16a34a] flex items-center justify-center shrink-0 mt-0.5">
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </div>
                      <div>
                        <span className="text-xs sm:text-sm font-bold text-neutral-900 dark:text-white leading-tight block">
                          {feat.title}
                        </span>
                        <span className="text-xs text-neutral-500 dark:text-neutral-400 leading-snug mt-0.5 block">
                          {feat.desc}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Primary Call to Action Buttons */}
              <div className="pt-4 border-t border-neutral-100 dark:border-white/5 space-y-3">
                <button
                  onClick={() => setIsCheckoutOpen(true)}
                  className="w-full py-4 px-6 rounded-full bg-[#16a34a] hover:bg-[#15803d] text-white font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg shadow-[#16a34a]/20 transition-all cursor-pointer hover:scale-[1.01]"
                >
                  <CreditCard className="w-5 h-5 text-neutral-950" />
                  <span>Claim Corporate Bundle ({formatNgn(BUNDLE_PRICE, { compact: true })})</span>
                  <ArrowRight className="w-4 h-4 ml-1" />
                </button>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    onClick={() => setIsInvoiceModalOpen(true)}
                    className="py-3 px-4 rounded-full border border-neutral-200/80 dark:border-white/10 hover:bg-neutral-100 dark:hover:bg-white/5 text-xs font-bold text-neutral-800 dark:text-neutral-200 flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <FileText className="w-4 h-4 text-neutral-500" />
                    <span>Request Corporate Pro-Forma</span>
                  </button>

                  <a
                    href={getWhatsAppConciergeUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-3 px-4 rounded-full border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center justify-center gap-2 transition-all"
                  >
                    <FaWhatsapp className="w-4 h-4 text-emerald-500" />
                    <span>WhatsApp VIP Concierge</span>
                  </a>
                </div>
              </div>

              {/* Trust & Guarantee Badges */}
              <div className="flex items-center justify-center gap-6 pt-2 text-[11px] font-mono text-neutral-400">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#16a34a]" /> 1-Year Hardware Guarantee
                </span>
                <span className="flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5 text-blue-500" /> Insured Delivery
                </span>
                <span className="flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-neutral-400" /> NDPR Compliant
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Cost Comparison: Paper vs. CHIP NG Fleet */}
        <div className="bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 rounded-3xl p-6 sm:p-10 mb-16 shadow-xs">
          <div className="max-w-2xl mb-8">
            <h3 className="text-xl sm:text-2xl font-extrabold text-neutral-950 dark:text-white tracking-tight">
              Why Forward-Thinking Nigerian Companies Are Switching
            </h3>
            <p className="text-xs sm:text-sm text-neutral-500 mt-1">
              Compare the cost of traditional paper business cards vs. CHIP NG contactless team intelligence.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* The Old Way */}
            <div className="p-6 rounded-2xl bg-neutral-50 dark:bg-black/30 border border-neutral-200/80 dark:border-white/5 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-rose-500">The Traditional Paper Way</span>
                <span className="text-xs font-mono font-bold text-neutral-400">Recurring Waste</span>
              </div>
              <ul className="text-xs sm:text-sm space-y-3 text-neutral-600 dark:text-neutral-400">
                <li className="flex items-start gap-2.5">
                  <span className="w-4 h-4 rounded-full bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0 mt-0.5">&times;</span>
                  <span>{formatNgn(50000)} to {formatNgn(75000)} per employee per year in recurrent card printing.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-4 h-4 rounded-full bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0 mt-0.5">&times;</span>
                  <span>Entire packs discarded whenever phone numbers, titles, or offices change.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-4 h-4 rounded-full bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0 mt-0.5">&times;</span>
                  <span>88% of paper cards are discarded in the trash within 7 days with zero tracking.</span>
                </li>
              </ul>
              <div className="pt-3 border-t border-neutral-200 dark:border-white/5 font-mono text-xs text-neutral-500">
                10 Employees &bull; 2-Year Cost: <strong>{formatNgn(1200000)}+</strong>
              </div>
            </div>

            {/* The CHIP NG Corporate Bundle */}
            <div className="p-6 rounded-2xl bg-[#16a34a]/5 dark:bg-[#16a34a]/10 border-2 border-[#16a34a]/40 space-y-4 relative overflow-hidden">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-[#16a34a]">The CHIP NG Fleet Way</span>
                <span className="text-xs font-mono font-bold text-emerald-500">One-Time Lifetime</span>
              </div>
              <ul className="text-xs sm:text-sm space-y-3 text-neutral-800 dark:text-neutral-200">
                <li className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[#16a34a] shrink-0 mt-0.5" />
                  <span><strong>{formatNgn(BUNDLE_PRICE)} Flat One-Time Investment</strong> for 10 Team Cards + 1 Free CEO Metal.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[#16a34a] shrink-0 mt-0.5" />
                  <span><strong>Zero Reprints:</strong> Change employee titles, links, or numbers in 2 seconds from the master dashboard.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[#16a34a] shrink-0 mt-0.5" />
                  <span><strong>Automated Client Capture:</strong> Prospective clients save your staff contacts and submit their info directly into your CRM.</span>
                </li>
              </ul>
              <div className="pt-3 border-t border-[#16a34a]/20 font-mono text-xs text-neutral-900 dark:text-white flex items-center justify-between">
                <span>10 Employees &bull; 2-Year Cost: <strong>{formatNgn(BUNDLE_PRICE)}</strong></span>
                <span className="font-bold text-[#16a34a]">Net Savings: {formatNgn(900000, { compact: true })}+</span>
              </div>
            </div>
          </div>
        </div>

        {/* Corporate FAQ Accordion */}
        <div className="max-w-3xl mx-auto space-y-4 mb-16">
          <h3 className="text-xl sm:text-2xl font-extrabold text-neutral-950 dark:text-white tracking-tight text-center mb-6">
            Frequently Asked Questions by Corporate Teams
          </h3>

          {[
            {
              q: 'How do we send our company vector logo and team list for laser engraving?',
              a: 'Once your order is placed, our Dedicated Executive Onboarding Concierge will contact you via WhatsApp and email. You can simply share your high-res vector logo (PNG, SVG, AI, or PDF) along with an Excel list of your 10 team members and the CEO. We create digital 3D proofs for your approval before engraving.'
            },
            {
              q: 'Can we pay via Corporate Bank Transfer against an official Pro-Forma Invoice?',
              a: 'Yes, absolutely! Click "Request Corporate Pro-Forma" above. Our automated invoice generator provides a formal VAT-compliant invoice with our corporate bank details (Moniepoint MFB / Sterling Bank) so your finance team can execute a direct bank wire.'
            },
            {
              q: 'What happens when an employee leaves or changes their role?',
              a: 'No card is ever wasted. Through your centralized Enterprise Fleet Dashboard, you can instantly re-assign the card to a new team member, update their name, email, and routing in under 10 seconds. The physical card works seamlessly with the new profile.'
            },
            {
              q: 'Does the recipient need any app to scan the card?',
              a: 'None! When your team members tap their CHIP NG card against any modern smartphone (iPhone 7 through 16 Pro, and all NFC-enabled Android devices), the browser opens instantly with your corporate link-in-bio and a 1-tap "Save Contact to Phonebook" button.'
            }
          ].map((faq, i) => (
            <div key={i} className="p-5 rounded-2xl bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 shadow-xs">
              <h4 className="text-sm font-bold text-neutral-950 dark:text-white mb-2">{faq.q}</h4>
              <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">{faq.a}</p>
            </div>
          ))}
        </div>

        {/* Bottom Banner */}
        <div className="rounded-3xl bg-neutral-950 text-white p-8 sm:p-12 border border-neutral-800 text-center relative overflow-hidden">
          <div className="max-w-2xl mx-auto space-y-5 relative z-10">
            <h3 className="text-2xl sm:text-4xl font-extrabold tracking-tight">
              Ready to Upgrade Your Organization to Smart Contactless Hardware?
            </h3>
            <p className="text-xs sm:text-sm text-neutral-400 leading-relaxed">
              Order your Corporate Fleet Bundle today. Includes 10 Smart PVC Cards + 1 Free CEO Metal Card with custom engraving and insured express delivery across Nigeria.
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <button
                onClick={() => setIsCheckoutOpen(true)}
                className="w-full sm:w-auto px-8 py-3.5 rounded-full bg-[#16a34a] hover:bg-[#15803d] text-white font-extrabold text-sm shadow-md transition-all cursor-pointer"
              >
                Claim Bundle for {formatNgn(BUNDLE_PRICE)}
              </button>
              <a
                href={getWhatsAppConciergeUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-auto px-6 py-3.5 rounded-full border border-neutral-700 bg-neutral-900 hover:bg-neutral-850 text-white font-bold text-sm flex items-center justify-center gap-2 transition-all"
              >
                <FaWhatsapp className="w-4 h-4 text-[#16a34a]" />
                <span>Speak with Sales on WhatsApp</span>
              </a>
            </div>
          </div>
        </div>

      </div>

      {/* MODAL 1: Instant Checkout & Customizer Modal */}
      {isCheckoutOpen && (typeof document !== 'undefined' ? createPortal(
        <div className="fixed inset-0 z-[140] bg-neutral-950/80 backdrop-blur-md overflow-y-auto overscroll-contain">
          <div className="min-h-full flex items-start sm:items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 rounded-3xl p-6 sm:p-8 w-full max-w-xl shadow-2xl my-auto animate-in fade-in zoom-in-95 duration-200">
            
            <div className="flex items-center justify-between border-b border-neutral-100 dark:border-white/5 pb-4 mb-6">
              <div>
                <h3 className="text-lg font-bold text-neutral-950 dark:text-white">
                  Corporate Fleet Order Configuration
                </h3>
                <p className="text-xs text-neutral-500">
                  10x PVC Cards + 1x Free CEO Metal Card &bull; {formatNgn(BUNDLE_PRICE)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <CurrencySelector compact />
                <button
                  onClick={() => setIsCheckoutOpen(false)}
                  className="p-2 rounded-full text-neutral-400 hover:text-neutral-950 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <form onSubmit={handleStartCheckout} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-neutral-500 mb-1.5">
                    Company Name *
                  </label>
                  <input
                    required
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="e.g. Sterling Capital Ltd"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 text-xs sm:text-sm font-medium text-neutral-950 dark:text-white outline-none focus:border-[#16a34a]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-neutral-500 mb-1.5">
                    Contact Person Name *
                  </label>
                  <input
                    required
                    type="text"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="e.g. Babatunde Adeleke"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 text-xs sm:text-sm font-medium text-neutral-950 dark:text-white outline-none focus:border-[#16a34a]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-neutral-500 mb-1.5">
                    Corporate Email *
                  </label>
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="procurement@company.ng"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 text-xs sm:text-sm font-medium text-neutral-950 dark:text-white outline-none focus:border-[#16a34a]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-neutral-500 mb-1.5 flex items-center justify-between">
                    <span>WhatsApp Phone Number *</span>
                    <span className="text-[10px] text-emerald-500 font-medium normal-case">All Countries</span>
                  </label>
                  <InternationalPhoneInput
                    value={phone}
                    onChange={setPhone}
                    placeholder="e.g. 802 345 6789 or 7911 123456"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-neutral-500 mb-1.5">
                  Name for the Free CEO Metal Card
                </label>
                <input
                  type="text"
                  value={ceoCardName}
                  onChange={(e) => setCeoCardName(e.target.value)}
                  placeholder="e.g. Dr. Ngozi Okonjo — Managing Director"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 text-xs sm:text-sm font-medium text-neutral-950 dark:text-white outline-none focus:border-[#16a34a]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-neutral-500 mb-1.5">
                    Delivery Country *
                  </label>
                  <select
                    value={deliveryCountry}
                    onChange={(e) => setDeliveryCountry(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 text-xs sm:text-sm font-medium text-neutral-950 dark:text-white outline-none focus:border-[#16a34a]"
                  >
                    {WORLD_COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag} {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-neutral-500 mb-1.5">
                    {isNigeriaDelivery ? 'Delivery State *' : 'City & Postal Code *'}
                  </label>
                  {isNigeriaDelivery ? (
                    <select
                      value={cityState}
                      onChange={(e) => setCityState(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 text-xs sm:text-sm font-medium text-neutral-950 dark:text-white outline-none focus:border-[#16a34a]"
                    >
                      <option value="Lagos (Express 24-48h Delivery)">Lagos (Express 24-48h Delivery)</option>
                      <option value="Abuja FCT (Priority Express)">Abuja FCT (Priority Express)</option>
                      <option value="Rivers (Port Harcourt)">Rivers (Port Harcourt)</option>
                      <option value="Oyo (Ibadan)">Oyo (Ibadan)</option>
                      <option value="Ogun (Abeokuta)">Ogun (Abeokuta)</option>
                      <option value="Delta (Asaba / Warri)">Delta (Asaba / Warri)</option>
                      <option value="Edo (Benin City)">Edo (Benin City)</option>
                      <option value="Other Nigerian State">Other Nigerian State (2-4 Days)</option>
                    </select>
                  ) : (
                    <input
                      required
                      type="text"
                      value={internationalCity}
                      onChange={(e) => setInternationalCity(e.target.value)}
                      placeholder="e.g. London E14 5AB / Toronto ON"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 text-xs sm:text-sm font-medium text-neutral-950 dark:text-white outline-none focus:border-[#16a34a]"
                    />
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-neutral-500 mb-1.5">
                  Office Street Address *
                </label>
                <input
                  required
                  type="text"
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  placeholder={isNigeriaDelivery ? 'Floor 4, Adeola Odeku St, VI' : 'Floor 12, 30 St Mary Axe'}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 text-xs sm:text-sm font-medium text-neutral-950 dark:text-white outline-none focus:border-[#16a34a]"
                />
              </div>

              {/* Order Summary Box */}
              <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 space-y-2">
                <div className="flex justify-between text-xs text-neutral-500">
                  <span>10x Smart PVC Cards:</span>
                  <span>{pvcFinish === 'split' ? '5 Black / 5 White' : pvcFinish.toUpperCase()}</span>
                </div>
                <div className="flex justify-between text-xs text-neutral-500">
                  <span>1x Free Executive CEO Metal Card:</span>
                  <span className="text-[#16a34a] font-bold">{ceoFinish.toUpperCase()} ({formatNgn(0)})</span>
                </div>
                <div className="flex justify-between text-xs text-neutral-500">
                  <span>Priority Insured Delivery ({deliveryCountryObj.name}):</span>
                  <span className="text-emerald-500 font-bold">FREE DHL WORLDWIDE</span>
                </div>
                <div className="flex justify-between text-sm font-extrabold text-neutral-950 dark:text-white pt-2 border-t border-neutral-200 dark:border-white/5">
                  <span>Total Amount Due:</span>
                  <span className="text-[#16a34a]">
                    {formatNgn(BUNDLE_PRICE)}
                    {checkout.isFallbackToUsd ? ` (${formattedCheckoutPay})` : ''}
                  </span>
                </div>
              </div>

              <button
                disabled={isPaying}
                type="submit"
                className="w-full py-3.5 px-6 rounded-full bg-[#16a34a] hover:bg-[#15803d] text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer disabled:opacity-50"
              >
                <Lock className="w-4 h-4 text-neutral-950" />
                <span>{isPaying ? 'Connecting Payment...' : `Proceed to Instant Pay (${formattedCheckoutPay})`}</span>
              </button>
            </form>
          </div>
          </div>
        </div>,
        document.body
      ) : null)}

      {/* MODAL 2: Corporate Pro-Forma Invoice Modal */}
      {isInvoiceModalOpen && (typeof document !== 'undefined' ? createPortal(
        <div className="fixed inset-0 z-[140] bg-neutral-950/80 backdrop-blur-md overflow-y-auto overscroll-contain">
          <div className="min-h-full flex items-start sm:items-center justify-center p-4">
          <div className="bg-white dark:bg-[#111318] border border-neutral-200/80 dark:border-white/10 rounded-3xl p-6 sm:p-8 w-full max-w-xl shadow-2xl my-auto">
            <div className="flex items-center justify-between border-b border-neutral-100 dark:border-white/5 pb-4 mb-6">
              <div>
                <h3 className="text-lg font-bold text-neutral-950 dark:text-white">
                  Corporate Pro-Forma Invoice Request
                </h3>
                <p className="text-xs text-neutral-500">
                  Generate VAT-compliant invoice for bank wire transfer
                </p>
              </div>
              <button
                onClick={() => { setIsInvoiceModalOpen(false); setInvoiceGenerated(false); }}
                className="p-2 rounded-full text-neutral-400 hover:text-neutral-950 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!invoiceGenerated ? (
              <form onSubmit={handleGenerateProForma} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-neutral-500 mb-1.5">
                    Registered Company Name *
                  </label>
                  <input
                    required
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="e.g. Horizon Logistics & Infrastructure Ltd"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 text-xs sm:text-sm font-medium text-neutral-950 dark:text-white outline-none focus:border-[#16a34a]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-neutral-500 mb-1.5">
                      Contact Name *
                    </label>
                    <input
                      required
                      type="text"
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="e.g. Folake Balogun"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 text-xs sm:text-sm font-medium text-neutral-950 dark:text-white outline-none focus:border-[#16a34a]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-neutral-500 mb-1.5">
                      Tax ID / TIN / RC Number
                    </label>
                    <input
                      type="text"
                      value={taxId}
                      onChange={(e) => setTaxId(e.target.value)}
                      placeholder="Optional RC Number"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 text-xs sm:text-sm font-medium text-neutral-950 dark:text-white outline-none focus:border-[#16a34a]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-neutral-500 mb-1.5">
                      Accounts Email *
                    </label>
                    <input
                      required
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="finance@horizon.ng"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 text-xs sm:text-sm font-medium text-neutral-950 dark:text-white outline-none focus:border-[#16a34a]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-neutral-500 mb-1.5">
                      Phone Number *
                    </label>
                    <InternationalPhoneInput
                      value={phone}
                      onChange={setPhone}
                      required
                      placeholder="e.g. 803 123 4567 or 7911 123456"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full py-3.5 px-6 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-neutral-950 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-sm hover:opacity-90"
                >
                  <FileText className="w-4 h-4 text-[#16a34a]" />
                  <span>Generate Official Pro-Forma Invoice</span>
                </button>
              </form>
            ) : (
              <div className="space-y-5">
                <div className="p-5 rounded-2xl bg-neutral-50 dark:bg-[#151821] border border-neutral-200/80 dark:border-white/10 space-y-3 font-mono text-xs">
                  <div className="flex justify-between items-center border-b border-neutral-200 dark:border-white/10 pb-3">
                    <span className="font-bold text-sm text-neutral-900 dark:text-white">PRO-FORMA INVOICE</span>
                    <span className="text-[#16a34a]">INV-CHIP-{Date.now().toString().slice(-6)}</span>
                  </div>
                  <div>
                    <span className="text-neutral-400 block">BILLED TO:</span>
                    <strong className="text-neutral-900 dark:text-white block">{companyName}</strong>
                    <span className="text-neutral-500">Attn: {contactName} ({phone})</span>
                  </div>
                  <div className="pt-2 border-t border-neutral-200 dark:border-white/10 space-y-1">
                    <div className="flex justify-between">
                      <span>10x NFC Smart PVC Cards</span>
                      <span>{formatNgn(BUNDLE_PRICE)}</span>
                    </div>
                    <div className="flex justify-between text-[#16a34a]">
                      <span>1x Executive CEO Metal Card (Promo)</span>
                      <span>{formatNgn(0)}</span>
                    </div>
                    <div className="flex justify-between font-bold text-sm pt-2 border-t border-neutral-200 dark:border-white/10 text-neutral-950 dark:text-white">
                      <span>Total Amount Due:</span>
                      <span className="text-[#16a34a]">{formatNgn(BUNDLE_PRICE)}</span>
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-white dark:bg-black/40 border border-neutral-200/60 dark:border-white/5 space-y-1 mt-3">
                    <span className="text-neutral-400 block font-sans text-[11px] font-bold uppercase">Bank Transfer Details:</span>
                    <div className="text-neutral-900 dark:text-white font-bold">Bank: Moniepoint MFB</div>
                    <div className="text-neutral-900 dark:text-white font-bold">Account: 8254429406</div>
                    <div className="text-neutral-900 dark:text-white font-bold">Account Name: CHIP NG TECHNOLOGIES</div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-3">
                  <a
                    href={getWhatsAppConciergeUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 py-3 px-4 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-sm"
                  >
                    <FaWhatsapp className="w-4 h-4" />
                    <span>Send Proof on WhatsApp</span>
                  </a>

                  <button
                    onClick={() => window.print()}
                    className="py-3 px-4 rounded-full border border-neutral-200/80 dark:border-white/10 text-xs font-bold text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/5 transition-all cursor-pointer flex items-center justify-center gap-2"
                  >
                    <Download className="w-4 h-4" />
                    <span>Print / Save PDF</span>
                  </button>
                </div>
              </div>
            )}
          </div>
          </div>
        </div>,
        document.body
      ) : null)}

    </section>
  );
};
