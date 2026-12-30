import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { ViewState } from '../App';
import { ExternalLink, Mail, Link as LinkIcon, Share, Globe, Phone, MapPin, UserPlus, X, Copy, QrCode, ShoppingCart, UserCheck, Play, Crown } from 'lucide-react';
import { supabase } from '../supabaseClient';
import { SOCIAL_PLATFORMS } from './UserDashboard';
import { SocialMediaIconBadge, SocialIconStyle } from '../components/social/SocialMediaIconBadge';
import { openPaystackPayment } from '../utils/paystackClient';
import { QRCodeSVG } from 'qrcode.react';
import BrandLogo from '../components/BrandLogo';
import chipngExactTile from '../assets/images/chipng_exact_tile.png';
import { LeadExchangeModal } from '../components/LeadExchangeModal';
import { ContactVCardModal } from '../components/ContactVCardModal';
import { toast } from '../components/Toast';
import { recordProfileView, recordProfileClick as trackTelemetryClick } from '../utils/telemetryClient';
import { Helmet } from 'react-helmet-async';
import { downloadVCardClient } from '../utils/vcardGenerator';
import { extractUsernameFromPath } from '../utils/usernameHelper';
import { formatToInternationalE164 } from '../utils/countryData';
import IntroVideoInterstitial from '../components/IntroVideoInterstitial';
import UniversalVideoPlayer from '../components/UniversalVideoPlayer';
import { useCurrency } from '../context/CurrencyContext';
import { formatCurrencyAmount } from '../utils/currency';
import HolographicGalleryShowcase from '../components/HolographicGalleryShowcase';
import { trackFacebookPurchase } from '../utils/conversionAnalytics';
import LeafletMapView, { DEFAULT_LAGOS_CENTER } from '../components/LeafletMapView';

export default function PublicProfileView({ onNavigate, username, autoDownloadVCard }: { onNavigate?: (view: ViewState) => void, username?: string | null, autoDownloadVCard?: boolean }) {
  const { formatNgn, getCheckout } = useCurrency();
  const [profile, setProfile] = useState<any>(null);
  const [links, setLinks] = useState<any[]>([]);
  const [socialLinks, setSocialLinks] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<'links' | 'shop'>('links');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isBioModalOpen, setIsBioModalOpen] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [qrMode, setQrMode] = useState<'none' | 'bio' | 'vcard'>('none');
  const [isVcardCopied, setIsVcardCopied] = useState(false);
  const [hasDownloaded, setHasDownloaded] = useState(false);
  const [isExchangeModalOpen, setIsExchangeModalOpen] = useState(false);
  const [isVCardModalOpen, setIsVCardModalOpen] = useState<boolean>(Boolean(autoDownloadVCard));
  const [showIntroVideo, setShowIntroVideo] = useState(false);

  const hasIntroVideo = Boolean(
    profile?.intro_video_url && 
    String(profile.intro_video_url).trim() !== '' && 
    profile.intro_video_enabled !== false
  );

  const isOwnerPro = Boolean(
    profile?.is_pro || 
    profile?.is_admin || 
    profile?.email === 'vickthor.dennis@gmail.com' ||
    profile?.email === 'vickthorden@gmail.com' ||
    profile?.email === 'support@chipng.com' ||
    profile?.contact_email === 'vickthor.dennis@gmail.com' ||
    profile?.contact_email === 'vickthorden@gmail.com' ||
    profile?.contact_email === 'support@chipng.com' ||
    profile?.pro_tier === 'pro' ||
    profile?.pro_tier === 'enterprise' ||
    (typeof window !== 'undefined' && (
      localStorage.getItem(`chipng_pro_${profile?.username}`) === 'true' ||
      localStorage.getItem(`chipng_pro_${profile?.id}`) === 'true'
    ))
  );

  useEffect(() => {
    fetchData();
  }, [username]);

  useEffect(() => {
    if (autoDownloadVCard && profile) {
      setIsVCardModalOpen(true);
      if (!hasDownloaded) {
        setHasDownloaded(true);
        setTimeout(() => {
          downloadVCard(false);
        }, 400);
      }
    }
  }, [profile, autoDownloadVCard, hasDownloaded]);

  // Handle explicit URL deep link requests to open fullscreen intro video
  useEffect(() => {
    if (hasIntroVideo && typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('intro') === 'modal' || params.get('video_modal') === '1') {
        setShowIntroVideo(true);
      }
    }
  }, [hasIntroVideo]);

  const handleCloseIntroVideo = () => {
    setShowIntroVideo(false);
    if (typeof sessionStorage !== 'undefined' && profile) {
      const storageKey = `chipng_intro_dismissed_${profile.username || profile.id}`;
      sessionStorage.setItem(storageKey, String(Date.now()));
    }
  };

  const handleOpenExchange = () => {
    if (!isOwnerPro) {
      toast.info('2-Way Contact Capture is exclusive to CHIP NG Pro cardholders. Upgrade to enable 2-way contact exchange.');
      return;
    }
    setIsExchangeModalOpen(true);
  };



  const fetchData = async () => {
    try {
      setLoading(true);
      setError(null);
      let targetUserId = null;
      let profileData = null;

      // Determine effective username from prop or window URL path
      let effectiveUsername = username;
      if (!effectiveUsername && typeof window !== 'undefined') {
        const extracted = extractUsernameFromPath(window.location.pathname);
        if (extracted && !['login', 'dashboard', 'admin', 'enterprise', 'blog', 'buy-card', 'buycard', 'contact', 'about', 'company', 'updates', 'pricing', 'faq'].includes(extracted.toLowerCase())) {
          effectiveUsername = extracted;
        }
      }

      if (effectiveUsername) {
        let cleanUsername = extractUsernameFromPath(effectiveUsername) || effectiveUsername.trim();
        while (cleanUsername.startsWith('@')) cleanUsername = cleanUsername.slice(1);
        if (cleanUsername.endsWith('/vcard')) cleanUsername = cleanUsername.replace(/\/vcard$/, '');
        if (cleanUsername.endsWith('.vcf')) cleanUsername = cleanUsername.replace(/\.vcf$/, '');
        cleanUsername = cleanUsername.trim();

        // 1. Exact match on cleanUsername
        let { data, error: dbError } = await supabase.from('profiles').select('*').eq('username', cleanUsername).maybeSingle();

        // 2. Exact match on lowercase cleanUsername
        if (!data) {
          const lowerRes = await supabase.from('profiles').select('*').eq('username', cleanUsername.toLowerCase()).maybeSingle();
          if (lowerRes.data) data = lowerRes.data;
        }

        // 3. Case-insensitive ilike match
        if (!data) {
          const ilikeRes = await supabase.from('profiles').select('*').ilike('username', cleanUsername).maybeSingle();
          if (ilikeRes.data) data = ilikeRes.data;
        }

        // 4. Case-insensitive ilike match on lowercase cleanUsername
        if (!data) {
          const ilikeLowerRes = await supabase.from('profiles').select('*').ilike('username', cleanUsername.toLowerCase()).maybeSingle();
          if (ilikeLowerRes.data) data = ilikeLowerRes.data;
        }

        // 5. Resilient search across candidate list ordered by newest created_at desc (new users first)
        if (!data) {
          const { data: candidates } = await supabase
            .from('profiles')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(300);

          if (candidates && candidates.length > 0) {
            const targetClean = cleanUsername.toLowerCase().trim();
            const targetAlpha = targetClean.replace(/[^a-z0-9]/g, '');
            const found = candidates.find(p => {
              if (!p.username) return false;
              const pClean = p.username.toLowerCase().trim();
              const pAlpha = pClean.replace(/[^a-z0-9]/g, '');
              return pClean === targetClean || (targetAlpha.length >= 3 && pAlpha === targetAlpha);
            });
            if (found) data = found;
          }
        }

        // 6. If user is currently authenticated and previewing their own handle
        if (!data) {
          try {
            const { data: authData } = await supabase.auth.getUser();
            if (authData?.user) {
              const { data: myProfile } = await supabase.from('profiles').select('*').eq('id', authData.user.id).maybeSingle();
              if (myProfile) {
                const myUserClean = (myProfile.username || '').toLowerCase().trim();
                const targetClean = cleanUsername.toLowerCase().trim();
                if (myUserClean === targetClean || authData.user.email?.toLowerCase().startsWith(targetClean)) {
                  data = myProfile;
                }
              }
            }
          } catch (authErr) {
            // non-fatal
          }
        }

        if (!data) {
          console.error("Public profile not found in Supabase:", cleanUsername);
          setError('User not found');
          setLoading(false);
          return;
        }

        profileData = data;
        targetUserId = data.id;
      } else {
        // Fetch own profile
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          if (onNavigate) onNavigate('login');
          return;
        }
        targetUserId = user.id;
        const { data } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
        if (!data) {
          setError('User profile not initialized');
          setLoading(false);
          return;
        }
        profileData = { ...data, email: user.email };
      }

      // Check for intro video from local storage or server endpoint if not set on profile row
      if (profileData && (!profileData.intro_video_url || profileData.intro_video_url.trim() === '')) {
        const targetUsername = profileData.username || effectiveUsername || '';
        try {
          const localStored = localStorage.getItem(`chipng_intro_video_${targetUsername}`) || 
                              localStorage.getItem(`chipng_intro_video_${profileData.id}`);
          if (localStored) {
            const parsed = JSON.parse(localStored);
            if (parsed.intro_video_url) {
              profileData.intro_video_url = parsed.intro_video_url;
              profileData.intro_video_enabled = parsed.intro_video_enabled !== false;
            }
          }
        } catch (e) {}

        if (!profileData.intro_video_url && targetUsername) {
          try {
            const vRes = await fetch(`/api/profile/${targetUsername}/intro-video`);
            if (vRes.ok) {
              const vData = await vRes.json();
              if (vData.success && vData.video_url) {
                profileData.intro_video_url = vData.video_url;
                profileData.intro_video_enabled = vData.enabled !== false;
              }
            }
          } catch (e) {}
        }
      }

      // Hydrate saved map coordinates (SQLite endpoint or localStorage fallback)
      if (profileData && (profileData.latitude == null || profileData.longitude == null)) {
        const targetIdOrUser = profileData.id || profileData.username || effectiveUsername;
        try {
          const localLoc =
            localStorage.getItem(`chipng_location_${profileData.id}`) ||
            (profileData.username ? localStorage.getItem(`chipng_location_${String(profileData.username).toLowerCase()}`) : null);
          if (localLoc) {
            const parsedLoc = JSON.parse(localLoc);
            if (typeof parsedLoc?.latitude === 'number' && typeof parsedLoc?.longitude === 'number') {
              profileData.latitude = parsedLoc.latitude;
              profileData.longitude = parsedLoc.longitude;
            }
            if (!profileData.address && parsedLoc?.address) {
              profileData.address = parsedLoc.address;
            }
          }
        } catch {}

        if ((profileData.latitude == null || profileData.longitude == null) && targetIdOrUser) {
          try {
            const locRes = await fetch(`/api/profile/${encodeURIComponent(targetIdOrUser)}/location`);
            if (locRes.ok) {
              const locJson = await locRes.json();
              if (typeof locJson?.latitude === 'number' && typeof locJson?.longitude === 'number') {
                profileData.latitude = locJson.latitude;
                profileData.longitude = locJson.longitude;
              }
              if (!profileData.address && locJson?.address) {
                profileData.address = locJson.address;
              }
            }
          } catch {}
        }
      }

      // Set profile immediately so user header renders reliably
      setProfile(profileData);

      // Fetch links, socials, products in parallel with error isolation
      try {
        const [linksRes, socialsRes, prodsRes] = await Promise.allSettled([
          supabase.from('links').select('*').eq('profile_id', targetUserId).order('position'),
          supabase.from('social_links').select('*').eq('profile_id', targetUserId),
          supabase.from('products').select('*').eq('profile_id', targetUserId).order('created_at', { ascending: false }),
        ]);

        if (linksRes.status === 'fulfilled' && linksRes.value.data) {
          setLinks(linksRes.value.data);
        }
        if (socialsRes.status === 'fulfilled' && socialsRes.value.data) {
          setSocialLinks(socialsRes.value.data);
        }
        if (prodsRes.status === 'fulfilled' && prodsRes.value.data) {
          setProducts(prodsRes.value.data);
        }
      } catch (e) {
        console.warn('Secondary profile data fetch non-fatal error:', e);
      }

      // Enterprise brand fetch (isolated)
      if (profileData.enterprise_id) {
        try {
          const { data: ent } = await supabase.from('enterprises').select('*').eq('id', profileData.enterprise_id).maybeSingle();
          if (ent) {
            setProfile((prev: any) => (prev ? { ...prev, enterprise: ent } : prev));
          }
        } catch (e) {}
      }

      // View analytics tracking (fire & forget, non-blocking, locally and remotely synced)
      if (effectiveUsername && targetUserId) {
        try {
          const params = new URLSearchParams(window.location.search);
          const rawSource = (params.get('source') || params.get('src') || '').toLowerCase();
          let source = 'web';

          if (rawSource === 'nfc' || params.get('tap') === '1' || params.get('nfc') === '1' || params.get('t') === 'nfc') {
            source = 'nfc';
          } else if (rawSource === 'qr' || params.get('qr') === '1' || params.get('scan') === '1' || params.get('s') === 'qr') {
            source = 'qr';
          } else if (rawSource) {
            source = rawSource;
          }

          recordProfileView(targetUserId, effectiveUsername, source);
        } catch (e) {}
      }

    } catch (err: any) {
      console.error('fetchData error:', err);
      setError(err.message || 'Failed to load profile');
    } finally {
      setLoading(false);
    }
  };

  const getContrastColor = (hex: string) => {
    if (!hex) return 'white';
    if (hex.indexOf('#') === 0) hex = hex.slice(1);
    const r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
    const yiq = ((r * 299) + (g * 587) + (b * 114)) / 1000;
    return (yiq >= 128) ? '#000000' : '#ffffff';
  };
  
  const layout = profile?.theme || 'default';
  const customBg = profile?.bg_color || '#09090b';
  const customText = profile?.bg_color ? getContrastColor(profile.bg_color) : '#ffffff';
  const bgStyle = { backgroundColor: customBg };
  const textStyle = { color: customText };
  const cardBgClass = customText === '#000000' ? 'bg-black/5 hover:bg-black/10' : 'bg-white/10 hover:bg-white/20';
  const cardBorderClass = customText === '#000000' ? 'border-black/10' : 'border-white/10';

  if (loading) {
    return (
      <div className="dark min-h-screen w-full flex items-center justify-center bg-[#09090b] text-white p-0 relative overflow-hidden">
        <motion.div 
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 0.3, scale: 1 }}
          transition={{ duration: 2, repeat: Infinity, repeatType: 'reverse', ease: 'easeInOut' }}
          className="absolute w-[400px] h-[400px] bg-white/5 rounded-full blur-[100px] pointer-events-none" 
        />
        
        <div className="relative z-10 flex flex-col items-center gap-10">
          <motion.div 
             initial={{ opacity: 0, y: 20 }}
             animate={{ opacity: 1, y: 0 }}
             transition={{ duration: 0.8, ease: 'easeOut' }}
             className="relative"
          >
            <motion.div 
              animate={{ 
                 boxShadow: ['0px 0px 0px rgba(255,255,255,0)', '0px 0px 50px rgba(255,255,255,0.12)', '0px 0px 0px rgba(255,255,255,0)']
              }}
              transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
              className="w-28 h-28 border border-white/15 bg-white/10 p-2.5 rounded-[2.2rem] backdrop-blur-2xl flex items-center justify-center overflow-hidden shadow-2xl"
            >
               <motion.img 
                  animate={{ scale: [0.96, 1.04, 0.96] }}
                  transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
                  src={chipngExactTile} 
                  alt="CHIPNG 3D Logo" 
                  className="w-full h-full object-contain filter drop-shadow-2xl"
               />
            </motion.div>
          </motion.div>
          
          <motion.div 
             initial={{ opacity: 0 }}
             animate={{ opacity: 1 }}
             transition={{ delay: 0.5, duration: 1 }}
             className="w-40 h-[2px] bg-white/10 rounded-full overflow-hidden"
          >
             <motion.div 
                initial={{ x: '-100%' }}
                animate={{ x: '100%' }}
                transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
                className="w-full h-full bg-gradient-to-r from-transparent via-white/40 to-transparent"
             />
          </motion.div>
        </div>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="dark min-h-screen bg-[#09090b] text-white flex flex-col items-center justify-center text-center p-6">
        <h1 className="font-display text-4xl font-black mb-2 text-white">Profile Not Found</h1>
        <p className="font-sans text-white/60 mb-6">We couldn't find a user with this username.</p>
        <button 
          onClick={() => {
            window.location.href = '/';
          }} 
          className="px-6 py-2.5 bg-white text-black font-mono text-[13px] font-bold rounded-xl uppercase tracking-widest hover:bg-neutral-200 transition-colors cursor-pointer"
        >
          Create your own CHIPNG card
        </button>
      </div>
    );
  }

  const coverUrl = profile?.cover_image_url || "https://lh3.googleusercontent.com/aida-public/AB6AXuDJdZfBp08ThhJkbous1qpSV80_ElD1o9obSt5AOKNYgq32sqShFsY95dnIhjpFH1wxwvT4gzXvFAZ_IpKEl5CpME0qIY6tV53q3N41VoqzAapRX3JGVjV8t0xHFVojZGp54nQM3lEGjPU5Ju0AxqQw_8APH-7H5hG-vaOeYzXj3cEc4Wj1y2Dlzf4vx24Nocz6VRMn5bSHI36NCSzRpkwk1SSi4ZCVsbVNmmrSByG2hDIeGzM3OSF92uHwBeAQqdzi0PE4r_i8nQQ";

  const totalFollowers = socialLinks.reduce((sum, link) => sum + (link.follower_count || 0), 0);
  const enterpriseColor = profile?.enterprise?.brand_color;

  const formatFollowers = (count: number) => {
    if (count >= 1000000) return (count / 1000000).toFixed(1) + 'M';
    if (count >= 1000) return (count / 1000).toFixed(1) + 'K';
    return count.toString();
  };

  const recordClick = (linkTitle: string, linkUrl?: string, clickType: string = 'link', linkId?: string) => {
    const targetId = profile?.id;
    if (!targetId) return;
    try {
      trackTelemetryClick(targetId, linkTitle, linkUrl, clickType, linkId, profile?.username);
    } catch(e) {}
  };

  const downloadVCard = (shouldOpenModal: boolean = false) => {
    if (!profile) return;
    if (shouldOpenModal) {
      setIsVCardModalOpen(true);
    }
    recordClick('Saved Contact to Phone (vCard)', undefined, 'vcard');
    
    const success = downloadVCardClient({
      ...profile,
      social_links: socialLinks,
      enterprise: profile.enterprise
    }, {
      showToast: true,
      onSuccess: () => {
        toast.success(`Saved ${profile.full_name || profile.username}'s contact to phonebook (.vcf)`);
      }
    });

    if (!success && profile.username) {
      window.location.href = `https://www.chipng.com/${encodeURIComponent(profile.username)}/vcard?download=1`;
    }
  };

  const getFontFamily = () => {
    switch (profile?.enterprise?.brand_font) {
      case 'mono': return '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';
      case 'serif': return '"Playfair Display", ui-serif, Georgia, serif';
      default: return '"Hanken Grotesk", "Inter", sans-serif'; // Revert to previous default font on public profile
    }
  };

  const renderSocialLinks = () => {
    const style = (profile?.social_links_style as SocialIconStyle) || 'color-circle';

    return (
      <div className="flex flex-wrap justify-center gap-3 mt-4 px-6 z-10 relative">
        {socialLinks.map((link, i) => (
          <SocialMediaIconBadge
            key={i}
            platform={link.platform}
            style={style}
            size="md"
            href={link.url}
            brandColorOverride={profile?.enterprise?.brand_color}
            onClick={() => recordClick(link.platform || 'Social Link', link.url, 'social', link.id)}
            title={link.platform}
            showHoverEffect={true}
          />
        ))}
      </div>
    );
  };

  


  

  const profileFont = getFontFamily();

  const ogTitle = profile?.full_name 
    ? `${profile.full_name} (@${profile.username}) | Contactless Digital Card & Bio | CHIP NG`
    : 'CHIP NG — Contactless Smart Business Card Profile';
  const ogDesc = profile?.headline 
    ? `${profile.headline}. Connect with ${profile.full_name || profile.username} with one tap on CHIP NG.`
    : 'View verified contactless smart card profile, vCard, social links, and portfolio on CHIP NG.';
  const rawCover = profile?.cover_image_url || profile?.avatar_url || profile?.photo_url || profile?.avatar || profile?.image || profile?.profile_image || profile?.card_image_url;
  const cleanHandle = (profile?.username || '').replace(/^@+/, '');
  const updatedMs = profile?.updated_at ? new Date(profile.updated_at).getTime() : NaN;
  const cacheBust = Number.isFinite(updatedMs) && updatedMs > 0 ? `?v=${updatedMs}` : '';
  const ogImageUrl = rawCover 
    ? (cleanHandle
        ? `https://www.chipng.com/api/cover/${encodeURIComponent(cleanHandle)}${cacheBust}`
        : (typeof rawCover === 'string' && rawCover.startsWith('http') ? rawCover : 'https://www.chipng.com/chipng_3d_logo.jpg'))
    : 'https://www.chipng.com/chipng_3d_logo.jpg';
  let ogImageType: string | undefined;
  if (typeof rawCover === 'string') {
    const dataMatch = rawCover.match(/^data:(image\/[a-zA-Z0-9.+-]+);/i);
    if (dataMatch) {
      const mime = dataMatch[1].toLowerCase();
      ogImageType = mime === 'image/jpg' ? 'image/jpeg' : mime;
    } else {
      const cleanPath = rawCover.split('?')[0].split('#')[0].toLowerCase();
      if (cleanPath.endsWith('.png')) ogImageType = 'image/png';
      else if (cleanPath.endsWith('.webp')) ogImageType = 'image/webp';
      else if (cleanPath.endsWith('.gif')) ogImageType = 'image/gif';
      else if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) ogImageType = 'image/jpeg';
    }
  } else if (!rawCover) {
    ogImageType = 'image/jpeg';
  }
  const canonicalUrl = cleanHandle 
    ? `https://www.chipng.com/@${cleanHandle}` 
    : (typeof window !== 'undefined' ? window.location.href : 'https://www.chipng.com');

  return (
    <>
      <Helmet>
        <title>{ogTitle}</title>
        <meta name="description" content={ogDesc} />
        <link rel="canonical" href={canonicalUrl} />
        
        {/* Open Graph / Facebook / WhatsApp / LinkedIn / iMessage */}
        <meta property="og:type" content="profile" />
        <meta property="og:site_name" content="CHIP NG" />
        <meta property="og:url" content={canonicalUrl} />
        <meta property="og:title" content={ogTitle} />
        <meta property="og:description" content={ogDesc} />
        <meta property="og:image" content={ogImageUrl} />
        <meta property="og:image:secure_url" content={ogImageUrl} />
        {ogImageType && <meta property="og:image:type" content={ogImageType} />}
        {!rawCover && <meta property="og:image:width" content="1200" />}
        {!rawCover && <meta property="og:image:height" content="630" />}
        <meta property="og:image:alt" content={`${profile?.full_name || profile?.username || 'User'} Cover Image`} />
        
        {/* Twitter Card */}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:site" content="@chipng_nfc" />
        <meta name="twitter:creator" content="@chipng_nfc" />
        <meta name="twitter:title" content={ogTitle} />
        <meta name="twitter:description" content={ogDesc} />
        <meta name="twitter:image" content={ogImageUrl} />
        <meta name="twitter:image:alt" content={`${profile?.full_name || profile?.username || 'User'} Cover Image`} />
        <meta property="twitter:card" content="summary_large_image" />
        <meta property="twitter:image" content={ogImageUrl} />
      </Helmet>

      <div 
        className="dark min-h-screen w-full flex items-center justify-center bg-[#09090b] text-current p-0 sm:p-6 md:p-8 relative overflow-x-hidden" 
        style={{ 
          fontFamily: profileFont,
          ['--font-sans' as any]: profileFont,
          ['--font-display' as any]: profileFont
        }}
      >
      {/* Ambient glass blur backdrop on desktop screens matching current theme background */}
      <div className="absolute inset-0 pointer-events-none filter blur-[140px] opacity-25 hidden sm:block">
        <div className={`w-full h-full ${''}`} style={bgStyle}></div>
      </div>
      
      {/* 9:16 Portrait Viewport Frame on Desktop, full screen on mobile */}
      <div 
        className={`w-full min-h-screen sm:min-h-0 sm:h-[780px] md:h-[820px] sm:w-[420px] md:w-[450px] sm:rounded-[36px] sm:shadow-[0_25px_60px_rgba(0,0,0,0.85)] sm:border sm:border-neutral-800/80 overflow-y-auto scrollbar-hide relative flex flex-col ${''} ${''}`} 
        style={{ backgroundColor: '#09090b', color: '#ffffff' }}
      >
        {/* Theme Relating Animation Layer */}
        
        {/* Buttons at Top */}
        <div className="absolute top-4 w-full flex justify-between items-start px-4 z-50 pointer-events-none">
          <div className="flex flex-col gap-2 pointer-events-auto">
            <button 
              onClick={() => setIsBioModalOpen(true)} 
              className={`bg-white/10 hover:bg-white/20 text-white font-mono text-[11px] uppercase font-bold px-4 py-2 rounded-full shadow-lg transition-colors flex items-center gap-2`}
            >
              <LinkIcon className="w-3.5 h-3.5" /> Bio Link
            </button>
            {!username && (
              <button 
                onClick={() => onNavigate && onNavigate('user-dashboard')} 
                className={`bg-white/10 hover:bg-white/20 backdrop-blur-md text-white border border-white/20 font-mono text-[11px] uppercase font-bold px-3 py-1.5 rounded-full shadow-sm transition-colors`}
               >
                Dashboard
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {hasIntroVideo && (
              <button 
                onClick={() => setShowIntroVideo(true)} 
                className="bg-rose-600/90 hover:bg-rose-600 text-white font-mono text-[11px] uppercase font-bold px-3 py-1.5 rounded-full shadow-lg transition-colors flex items-center gap-1.5 cursor-pointer pointer-events-auto"
                title="Watch Intro Video"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>Intro</span>
              </button>
            )}
            <button 
              onClick={handleOpenExchange}
              className={`px-3.5 py-2 ${cardBgClass} text-current rounded-full shadow-lg flex items-center gap-1.5 hover:opacity-90 active:scale-95 transition-all pointer-events-auto text-xs font-bold`}
              title="Exchange Contact"
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Connect</span>
            </button>
            <button 
              onClick={() => downloadVCard(true)}
              className={`w-10 h-10 ${cardBgClass} text-current rounded-full shadow-lg flex items-center justify-center hover:opacity-90 active:scale-95 transition-all pointer-events-auto cursor-pointer`}
              title="Save Contact to Phonebook (vCard)"
            >
              <UserPlus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Bio Link Modal */}
        {isBioModalOpen && (
          <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-4 bg-black/80 backdrop-blur-sm sm:pb-4 pb-12">
            <div className="bg-[#1a1a1a] w-full max-w-[400px] rounded-[32px] overflow-hidden flex flex-col relative animate-in fade-in slide-in-from-bottom-10 sm:slide-in-from-bottom-0 sm:zoom-in-95 duration-200 shadow-2xl border border-[#333]">
              <button 
                onClick={() => setIsBioModalOpen(false)}
                className="absolute top-4 right-4 z-10 w-8 h-8 flex items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
              
              <div className="p-8 flex flex-col items-center">
                <div className="w-32 h-32 md:w-36 md:h-36 rounded-3xl overflow-hidden mb-6 shadow-[0_0_40px_rgba(255,255,255,0.1)] border border-black/10 dark:border-white/10 relative">
                    {qrMode !== 'none' ? (
    <div className="w-full h-full bg-white flex items-center justify-center p-2">
      <QRCodeSVG level="H" 
        value={qrMode === 'bio' ? `https://chipng.com/@${profile.username || ''}?source=qr` : `https://chipng.com/${profile.username || ''}/vcard`}
        size={100} marginSize={1}
        imageSettings={{
          src: profile?.cover_image_url || coverUrl,
          x: undefined,
          y: undefined,
          height: 30,
          width: 30,
          excavate: true,
        }}
      />
    </div>
  ) : (
    <img src={profile?.cover_image_url || coverUrl} alt="Cover" className="w-full h-full object-cover" />
  )}
                </div>
                
                <h2 className="text-2xl font-bold text-current mb-2 text-center">This is your<br/>ChipNG bio link!</h2>
                <p className="opacity-60 text-center text-[13px] mb-6 max-w-[280px]">
                  Share your contactless profile across WhatsApp, Twitter/X, and LinkedIn.
                </p>

                <div className="w-full bg-gray-50 dark:bg-black/50 border border-[#333] rounded-2xl p-1.5 flex items-center justify-between mb-2">
                  <div className="flex items-center gap-3 px-3 overflow-hidden">
                     <div className={`w-6 h-6 rounded-2xl ${cardBgClass} text-current flex items-center justify-center font-bold text-[10px] shrink-0`}>
                       NG
                     </div>
                     <span className="text-current text-[13px] truncate font-medium">chipng.com/@{profile.username}</span>
                  </div>
                  <button 
                    onClick={() => {
                      navigator.clipboard.writeText(`https://www.chipng.com/@${profile.username}`);
                      setIsCopied(true);
                      setTimeout(() => setIsCopied(false), 2000);
                    }}
                    className={`px-4 py-2 ${cardBgClass} hover:bg-[#3a3a3a] text-current rounded-xl text-[13px] font-bold transition-colors shadow-sm cursor-pointer`}
                  >
                    {isCopied ? 'Copied!' : 'Copy'}
                  </button>
                </div>

                <div className="w-full bg-gray-50 dark:bg-black/50 border border-[#333] rounded-2xl p-1.5 flex items-center justify-between mb-3">
                  <div className="flex items-center gap-3 px-3 overflow-hidden">
                     <div className={`w-6 h-6 rounded-2xl ${cardBgClass} text-current flex items-center justify-center font-bold text-[10px] shrink-0`}>
                       VC
                     </div>
                     <span className="text-current text-[13px] truncate font-medium">chipng.com/{profile.username}/vcard</span>
                  </div>
                  <button 
                    onClick={() => {
                      navigator.clipboard.writeText(`https://www.chipng.com/${profile.username}/vcard`);
                      setIsVcardCopied(true);
                      setTimeout(() => setIsVcardCopied(false), 2000);
                    }}
                    className={`px-4 py-2 ${cardBgClass} hover:bg-[#3a3a3a] text-current rounded-xl text-[13px] font-bold transition-colors shadow-sm cursor-pointer`}
                  >
                    {isVcardCopied ? 'Copied!' : 'Copy'}
                  </button>
                </div>

                {/* Direct Save Contact Action */}
                <button
                  onClick={() => downloadVCard(true)}
                  className="w-full py-3 px-4 mb-4 rounded-2xl bg-[#16a34a] hover:bg-[#86d409] text-neutral-950 font-bold text-xs flex items-center justify-center gap-2 transition-transform hover:-translate-y-0.5 active:translate-y-0 cursor-pointer shadow-md"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Download Verified Contact (.vcf)</span>
                </button>

                {/* Instant 1-Click Social Sharing */}
                <div className="grid grid-cols-3 gap-2 w-full mb-4">
                  <a
                    href={`https://api.whatsapp.com/send?text=${encodeURIComponent(`Connect with ${profile.full_name || profile.username} on CHIP NG: https://www.chipng.com/@${profile.username}`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2.5 px-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors shadow-xs"
                  >
                    <span>WhatsApp</span>
                  </a>
                  <a
                    href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(`Connect with ${profile.full_name || profile.username} on @chipng_nfc:`)}&url=${encodeURIComponent(`https://www.chipng.com/@${profile.username}`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2.5 px-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors shadow-xs"
                  >
                    <span>X / Twitter</span>
                  </a>
                  <a
                    href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(`https://www.chipng.com/@${profile.username}`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2.5 px-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors shadow-xs"
                  >
                    <span>LinkedIn</span>
                  </a>
                </div>

                <div className="flex flex-col gap-3 w-full">
                  <div className="flex gap-3">
                    <button 
                      onClick={() => setQrMode(qrMode === 'bio' ? 'none' : 'bio')}
                      className={`flex-1 py-3.5 rounded-2xl text-current font-bold text-[13px] transition-transform hover:-translate-y-0.5 active:translate-y-0 ${cardBgClass} hover:bg-[#3a3a3a] shadow-sm flex flex-col items-center justify-center gap-1 cursor-pointer`}
                    >
                      <QrCode className="w-5 h-5" /> {qrMode === 'bio' ? 'Hide' : 'Bio QR'}
                    </button>
                    
                    <button 
                      onClick={() => setQrMode(qrMode === 'vcard' ? 'none' : 'vcard')}
                      className={`flex-1 py-3.5 rounded-2xl text-current font-bold text-[13px] transition-transform hover:-translate-y-0.5 active:translate-y-0 ${cardBgClass} hover:bg-[#3a3a3a] shadow-sm flex flex-col items-center justify-center gap-1 cursor-pointer`}
                    >
                      <QrCode className="w-5 h-5" /> {qrMode === 'vcard' ? 'Hide' : 'Contact QR'}
                    </button>
                  </div>
                  
                  <button 
                    onClick={() => {
                      const shareUrl = `https://www.chipng.com/@${profile.username}`;
                      if (navigator.share) {
                        navigator.share({
                          title: `${profile.full_name}'s Contactless Profile & Card | CHIP NG`,
                          text: `Connect with ${profile.full_name} on CHIP NG:`,
                          url: shareUrl
                        }).catch(() => {});
                      } else {
                        navigator.clipboard.writeText(shareUrl);
                        toast.success("Profile link copied to clipboard!");
                      }
                    }}
                    className="w-full py-4 rounded-2xl text-white font-bold text-[14px] transition-transform hover:-translate-y-0.5 active:translate-y-0 bg-gradient-to-r from-[#4776e6] to-[#8e54e9] shadow-[0_0_20px_rgba(71,118,230,0.3)] flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Share className="w-4 h-4" /> SHARE BIO LINK
                  </button>

                  <button 
                    onClick={() => setIsBioModalOpen(false)}
                    className="w-full py-3 opacity-60 font-bold text-[14px] hover:text-current transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="flex-grow pb-10 relative z-10 flex flex-col">
          {/* Header Section */}
          {layout === 'minimal' ? (
          <section className="relative w-full flex flex-col items-center pt-16 pb-4">
            <div className="w-24 h-24 rounded-full overflow-hidden border-4 border-current/10 mb-4">
              <img src={profile?.cover_image_url || coverUrl} alt="Profile" className="w-full h-full object-cover" />
            </div>
            <h1 className="font-display text-2xl font-black text-current flex items-center gap-2 px-4 text-center">
                {profile?.full_name || "[Data Placeholder]"}
                {profile?.is_verified && (
                  <svg aria-label="Verified" className="w-[16px] h-[16px] text-[#0095f6]" fill="currentColor" viewBox="0 0 40 40">
                    <path d="M19.998 3.094 14.638 0l-2.972 5.15H5.432v6.354L0 14.64 3.094 20 0 25.359l5.432 3.137v5.905h5.975L14.638 40l5.36-3.094L25.358 40l3.232-5.6h6.162v-6.01L40 25.359 36.905 20 40 14.641l-5.248-3.03v-6.46h-6.419L25.358 0l-5.36 3.094Zm7.415 11.225 2.254 2.287-11.43 11.5-6.835-6.93 2.244-2.258 4.587 4.581 9.18-9.18Z" fillRule="evenodd"></path>
                  </svg>
                )}
            </h1>
            <p className="font-sans text-[14px] opacity-70 font-medium mb-1 px-6">{profile?.headline || ""}</p>
            <p className="font-mono text-[13px] opacity-60 font-bold mb-3 px-6">@{profile?.username || "username"}</p>
          </section>
        ) : layout === 'split' ? (
          <section className="relative w-full flex flex-row items-center pt-16 pb-4 px-6 gap-4">
            <div className="w-20 h-20 rounded-full overflow-hidden border-2 border-current/10 shrink-0">
              <img src={profile?.cover_image_url || coverUrl} alt="Profile" className="w-full h-full object-cover" />
            </div>
            <div className="flex flex-col text-left">
              <h1 className="font-display text-xl font-black text-current flex items-center gap-2">
                  {profile?.full_name || "[Data Placeholder]"}
                  {profile?.is_verified && (
                    <svg aria-label="Verified" className="w-[14px] h-[14px] text-[#0095f6]" fill="currentColor" viewBox="0 0 40 40">
                      <path d="M19.998 3.094 14.638 0l-2.972 5.15H5.432v6.354L0 14.64 3.094 20 0 25.359l5.432 3.137v5.905h5.975L14.638 40l5.36-3.094L25.358 40l3.232-5.6h6.162v-6.01L40 25.359 36.905 20 40 14.641l-5.248-3.03v-6.46h-6.419L25.358 0l-5.36 3.094Zm7.415 11.225 2.254 2.287-11.43 11.5-6.835-6.93 2.244-2.258 4.587 4.581 9.18-9.18Z" fillRule="evenodd"></path>
                    </svg>
                  )}
              </h1>
              <p className="font-sans text-[13px] opacity-70 font-medium mb-1">{profile?.headline || ""}</p>
              <p className="font-mono text-[12px] opacity-60 font-bold mb-2">@{profile?.username || "username"}</p>
            </div>
          </section>
        ) : (
          <section className="relative w-full aspect-square md:aspect-[4/5] bg-black/10">
            <img 
              src={coverUrl}
              alt={profile?.full_name || "Profile"} 
              className="w-full h-full object-cover object-top opacity-85"
            />
            {/* Smooth fade container at top base */}
            <div className="absolute inset-0" style={{ background: `linear-gradient(to top, #09090b 0%, #09090b66 50%, transparent 100%)` }}></div>
            
            <div className="absolute bottom-0 w-full left-0 flex flex-col items-center text-center pb-2">
              <h1 className="font-display text-[32px] font-black text-current leading-tight mb-2 flex items-center gap-2 justify-center flex-wrap px-4">
                {profile?.full_name || "[Data Placeholder]"}
                {profile?.is_verified && (
                  <svg aria-label="Verified" className="w-[18px] h-[18px] lg:w-5 lg:h-5 text-[#0095f6] flex-shrink-0" fill="currentColor" role="img" viewBox="0 0 40 40">
                    <title>Verified</title>
                    <path d="M19.998 3.094 14.638 0l-2.972 5.15H5.432v6.354L0 14.64 3.094 20 0 25.359l5.432 3.137v5.905h5.975L14.638 40l5.36-3.094L25.358 40l3.232-5.6h6.162v-6.01L40 25.359 36.905 20 40 14.641l-5.248-3.03v-6.46h-6.419L25.358 0l-5.36 3.094Zm7.415 11.225 2.254 2.287-11.43 11.5-6.835-6.93 2.244-2.258 4.587 4.581 9.18-9.18Z" fillRule="evenodd"></path>
                  </svg>
                )}
              </h1>
              <p className="font-sans text-[14px] opacity-60 font-medium mb-1 px-6">{profile?.headline || ""}</p>
              <p className="font-mono text-[13px] opacity-60 font-bold mb-3 px-6">@{profile?.username || "username"}</p>
              
              {profile?.show_total_followers && totalFollowers > 0 && (
                <div className="flex items-center gap-1.5 bg-[#1a1a1a] border border-[#333333] px-3 py-1.5 rounded-full mb-2">
                  <Globe className="w-3.5 h-3.5 opacity-60" />
                  <span className="font-mono text-[11px] font-bold text-current uppercase tracking-wider">{formatFollowers(totalFollowers)} Total Followers</span>
                </div>
              )}
            </div>
          </section>)} {renderSocialLinks()}

          <section className="px-6 flex flex-col items-center pt-8">
            <div className="flex flex-col items-center mb-10 w-full">
              <div className="w-full h-px bg-gradient-to-r from-transparent via-[#333] to-transparent my-6"></div>
              
              {profile?.bio && (
                <div className="mb-4 text-center max-w-sm">
                  <p className="font-sans text-[14px] opacity-80 leading-relaxed">{profile.bio}</p>
                </div>
              )}

              {/* Pro Intro Video (Directly Under Bio - PRO USERS ONLY) */}
              {isOwnerPro && hasIntroVideo && (
                <div className="w-full max-w-sm my-3 flex flex-col items-center animate-in fade-in zoom-in-95 duration-200">
                  <div className="w-full rounded-[2rem] overflow-hidden border border-white/15 bg-black shadow-[0_20px_50px_rgba(0,0,0,0.8)] relative group">
                    {/* Header badge inside video */}
                    <div className="absolute top-3 left-3 z-20 flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-[10px] font-bold text-white uppercase tracking-wider shadow-lg pointer-events-none">
                      <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                      <span>Intro Video</span>
                      <span className="text-amber-400 font-extrabold ml-0.5">PRO</span>
                    </div>

                    {/* Expand Fullscreen / Interstitial button */}
                    <button
                      type="button"
                      onClick={() => setShowIntroVideo(true)}
                      className="absolute top-3 right-3 z-20 p-2 rounded-full bg-black/60 hover:bg-black/90 backdrop-blur-md border border-white/15 text-white/80 hover:text-white transition-all cursor-pointer shadow-lg"
                      title="Expand to Fullscreen"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>

                    <div className="w-full aspect-[9/14] sm:aspect-[9/15] bg-black overflow-hidden relative">
                      <UniversalVideoPlayer
                        url={profile.intro_video_url}
                        autoPlay={true}
                        defaultMuted={false}
                        loop={true}
                        showControlsOverlay={true}
                        className="w-full h-full"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className="w-full flex-1 flex flex-col items-center pt-8 pb-8 px-6 rounded-t-[40px] z-10" style={{ ...bgStyle, ...textStyle }}>
            {/* 2-Way Contact Exchange & vCard Download Action Bar */}
            <div className="w-full grid grid-cols-2 gap-2.5 mb-5">
              <button
                onClick={handleOpenExchange}
                className={`py-3.5 px-4 rounded-2xl ${cardBgClass} text-current font-bold text-xs sm:text-sm shadow-md flex items-center justify-center gap-2 hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer`}
              >
                <UserCheck className="w-4 h-4 text-[#3b82f6]" style={{ color: enterpriseColor || undefined }} />
                <span>Exchange Contact</span>
              </button>

              <button
                onClick={() => downloadVCard(true)}
                className={`py-3.5 px-4 rounded-2xl ${cardBgClass} text-current font-bold text-xs sm:text-sm shadow-md flex items-center justify-center gap-2 hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer`}
              >
                <UserPlus className="w-4 h-4 text-emerald-500" />
                <span>Save to Phone</span>
              </button>
            </div>

            {/* Contact/Connect Action Strip */}
            <div className="w-full flex flex-col gap-3 mb-8">
              <a href={`mailto:${profile?.contact_email || profile?.email || 'hello@example.com'}`} onClick={() => recordClick('Email Connect', profile?.contact_email || profile?.email, 'email')} className={`w-full ${cardBgClass} rounded-full p-1.5 flex items-center justify-between shadow-md hover:bg-gray-50 transition-colors`}>
                <div className="pl-5 pr-2 flex-1 overflow-hidden flex items-center">
                  <span className="font-sans text-[19px] text-[#3b82f6] font-medium truncate" style={{ color: enterpriseColor || '#3b82f6' }}>
                    {profile?.contact_email || profile?.email || "your@email.com"}
                  </span>
                </div>
                <div className="bg-[#8c8c8c] rounded-full py-1 pl-5 pr-1.5 flex items-center gap-3 shrink-0" style={{ backgroundColor: enterpriseColor || '#8c8c8c' }}>
                  <span className="text-current font-sans text-[16px] font-bold tracking-tight">Connect with</span>
                  <img src={profile?.cover_image_url || coverUrl} alt="Avatar" className="w-9 h-9 rounded-full object-cover" />
                </div>
              </a>
              {(() => {
                if (!profile?.phone_number) return null;
                let arr = [];
                try {
                  const parsed = JSON.parse(profile.phone_number);
                  if (Array.isArray(parsed)) arr = parsed;
                  else if (profile.phone_number.includes(',')) arr = profile.phone_number.split(',').map(s=>s.trim());
                  else arr = [profile.phone_number];
                } catch(e) {
                  if (profile.phone_number.includes(',')) arr = profile.phone_number.split(',').map(s=>s.trim());
                  else arr = [profile.phone_number];
                }
                arr = arr.filter(Boolean);
                if (arr.length === 0) return null;

                const isWhatsApp = profile.is_whatsapp !== false;

                return arr.map((phone, idx) => {
                  const e164 = formatToInternationalE164(phone, '+234');
                  const cleanPhone = e164.replace(/\D/g, '');
                  const telPhone = e164;
                  const href = isWhatsApp ? `https://wa.me/${cleanPhone}` : `tel:${telPhone}`;
                  const actionLabel = isWhatsApp ? 'WhatsApp connect' : 'Call direct';
                  const clickType = isWhatsApp ? 'whatsapp' : 'phone_call';

                  return (
                    <a 
                      key={idx} 
                      href={href} 
                      target={isWhatsApp ? '_blank' : undefined} 
                      rel={isWhatsApp ? 'noopener noreferrer' : undefined} 
                      onClick={() => recordClick(actionLabel, phone, clickType)} 
                      className={`w-full ${cardBgClass} rounded-full p-1.5 flex items-center justify-between shadow-md hover:bg-gray-50 dark:hover:bg-black/60 transition-colors mt-2 group`}
                    >
                      <div className="pl-5 pr-2 flex-1 overflow-hidden flex items-center gap-2">
                        {isWhatsApp ? (
                          <span className="w-2.5 h-2.5 rounded-full bg-[#25D366] shrink-0" title="WhatsApp Number" />
                        ) : (
                          <span className="w-2.5 h-2.5 rounded-full bg-blue-500 shrink-0" title="Direct Phone Line" />
                        )}
                        <span className="font-sans text-[19px] text-[#3b82f6] font-medium truncate" style={{ color: enterpriseColor || '#3b82f6' }}>
                          {phone}
                        </span>
                      </div>
                      <div className={`rounded-full py-1 pl-5 pr-1.5 flex items-center gap-3 shrink-0 ${isWhatsApp ? 'bg-[#25D366]/90 text-white' : 'bg-[#8c8c8c] text-white'}`} style={{ backgroundColor: enterpriseColor || undefined }}>
                        <span className="text-current font-sans text-[16px] font-bold tracking-tight">{actionLabel}</span>
                        <img src={profile?.cover_image_url || coverUrl} alt="Avatar" className="w-9 h-9 rounded-full object-cover" />
                      </div>
                    </a>
                  );
                });
              })()}
            </div>

            {(() => {
              const galleryImages = links.filter(l => l.size === 'GalleryImage');
              if (galleryImages.length === 0) return null;

              return (
                <HolographicGalleryShowcase
                  images={galleryImages}
                  accentColor={enterpriseColor || '#16a34a'}
                  isLightSurface={customText === '#000000'}
                  onImageInspect={(img) =>
                    recordClick(img.label || 'Portfolio Showcase Image', img.url, 'gallery', img.id ? String(img.id) : undefined)
                  }
                />
              );
            })()}

            {(profile?.address || (typeof profile?.latitude === 'number' && typeof profile?.longitude === 'number')) && (() => {
              const hasCoords =
                typeof profile?.latitude === 'number' &&
                Number.isFinite(profile.latitude) &&
                typeof profile?.longitude === 'number' &&
                Number.isFinite(profile.longitude);
              const displayLat = hasCoords ? Number(profile.latitude) : DEFAULT_LAGOS_CENTER[0];
              const displayLng = hasCoords ? Number(profile.longitude) : DEFAULT_LAGOS_CENTER[1];
              const mapsHref = hasCoords
                ? `https://www.google.com/maps/search/?api=1&query=${displayLat},${displayLng}`
                : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(profile.address)}`;

              return (
                <div className={`w-full ${cardBgClass} ${cardBorderClass} border p-4 flex flex-col gap-3 rounded-xl mb-8`}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-10 h-10 ${cardBgClass} text-current rounded-lg flex items-center justify-center shrink-0`} style={{ backgroundColor: enterpriseColor || undefined }}>
                        <MapPin className="w-4 h-4" />
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className="font-mono text-[10px] uppercase tracking-wider opacity-60 font-bold">Location</span>
                        <span className="font-sans text-[14px] text-current font-semibold break-words">
                          {profile.address || `${displayLat.toFixed(4)}° N, ${displayLng.toFixed(4)}° E`}
                        </span>
                      </div>
                    </div>
                    <a
                      href={mapsHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-current/15 text-[11px] font-bold hover:opacity-80 transition-opacity"
                    >
                      <span>Directions</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>

                  <LeafletMapView
                    latitude={displayLat}
                    longitude={displayLng}
                    zoom={11}
                    height={320}
                    popupTitle={profile.full_name || profile.username || 'Location'}
                    popupSubtitle={profile.address || `${displayLat.toFixed(4)}° N, ${displayLng.toFixed(4)}° E`}
                    className="border-current/10"
                  />
                </div>
              );
            })()}

            {profile?.calendar_link && profile?.show_availability !== false && (
              <a 
                href={profile.calendar_link} 
                target="_blank" 
                rel="noopener noreferrer"
                className={`w-full ${cardBgClass} text-current p-4 flex items-center justify-between rounded-xl cursor-pointer hover:${cardBgClass} transition-colors mb-8 shadow-[0_0_20px_rgba(255,255,255,0.1)]`}
              >
                 <div className="flex items-center gap-3">
                   <div className="flex flex-col">
                     <span className="font-mono text-[10px] uppercase tracking-wider opacity-60 font-bold">{profile.booking_provider || 'Book a session'}</span>
                     <span className="font-sans text-[15px] font-bold flex items-center gap-2">View Availability</span>
                   </div>
                 </div>
                 <ExternalLink className="w-5 h-5 text-current" />
              </a>
            )}

            {products.length > 0 && (
              <div className={`w-full flex ${cardBgClass} ${cardBorderClass} border p-1 rounded-full mb-6`}>
                <button
                  onClick={() => setActiveTab('links')}
                  className={`flex-1 py-2 rounded-full font-mono text-[12px] font-bold transition-colors ${activeTab === 'links' ? 'bg-white dark:bg-[#1a1c1c] text-current' : 'opacity-60 hover:text-current'}`}
                >
                  Links
                </button>
                <button
                  onClick={() => setActiveTab('shop')}
                  className={`flex-1 py-2 rounded-full font-mono text-[12px] font-bold transition-colors ${activeTab === 'shop' ? 'bg-white dark:bg-[#1a1c1c] text-current' : 'opacity-60 hover:text-current'}`}
                >
                  Products
                </button>
              </div>
            )}

            {activeTab === 'links' ? (
              <div className={`w-full ${layout === 'bento' ? 'grid grid-cols-2 gap-3' : layout === 'carousel' ? 'flex overflow-x-auto snap-x snap-mandatory gap-3 pb-4' : 'flex flex-col gap-3'}`}>
                <span className="font-mono text-[11px] font-bold uppercase tracking-widest opacity-60 mb-2 px-1">Featured Links</span>
                {links.filter(l => l.size !== 'GalleryImage').length > 0 ? links.filter(l => l.size !== 'GalleryImage').map((link, i) => {
                  const href = link.url?.startsWith('http') ? link.url : `https://${link.url}`;
                  let iconUrl = link.image_url;
                  if (!iconUrl && link.use_link_icon && link.url) {
                    try { iconUrl = `https://icon.horse/icon/${(link.url.replace(/^https?:\/\//, '').split('/')[0])}`; } catch(e){}
                  }
                  
                  if (link.size === 'Big') {
                    return (
                      <a key={i} href={href} target="_blank" rel="noopener noreferrer"
                         onClick={() => recordClick(link.label, href, 'link', link.id)}
                         className="relative w-full aspect-[4/3] sm:aspect-[2/1] rounded-2xl overflow-hidden flex flex-col items-center justify-center p-4 group border border-black/10 dark:border-white/10 hover:border-black/30 dark:border-white/30 transition-all shadow-md"
                         style={{ 
                           background: iconUrl ? `url('${iconUrl}') center/cover` : 'linear-gradient(135deg, #0c102a 0%, #030614 100%)' 
                         }}>
                         {iconUrl && <div className="absolute inset-0 bg-gray-50 dark:bg-black/40 group-hover:bg-gray-50 dark:bg-black/30 transition-colors z-0"></div>}
                        <div className="absolute inset-0 bg-gray-50 dark:bg-black/20 group-hover:bg-gray-50 dark:bg-black/10 transition-colors z-0"></div>
                        
                        {coverUrl && (
                          <div className="absolute top-4 right-4 w-10 h-10 rounded-full border border-black/20 dark:border-white/20 bg-gray-50 dark:bg-black/50 z-10 shadow-lg overflow-hidden flex items-center justify-center">
                            <img src={coverUrl} alt="Cover" className="w-full h-full object-cover" />
                          </div>
                        )}
                        <h2 className="relative z-10 font-sans text-xl sm:text-2xl font-bold text-current shadow-sm mt-auto w-full text-center truncate px-4 drop-shadow-md">{link.label}</h2>
                      </a>
                    );
                  }
                  
                  if (link.size === 'Medium') {
                    return (
                      <a key={i} href={href} target="_blank" rel="noopener noreferrer"
                         onClick={() => recordClick(link.label, href, 'link', link.id)}
                         className={`relative ${cardBgClass} ${cardBorderClass} border text-current p-4 rounded-2xl shadow-sm hover:border-black/30 dark:border-white/30 hover:bg-[#1a1a1a] transition-colors flex items-center justify-center w-full aspect-[2/1] group overflow-hidden`}
                         style={{ 
                           background: iconUrl ? `url('${iconUrl}') center/cover` : '#141414' 
                         }}>
                         {iconUrl && <div className="absolute inset-0 bg-gray-50 dark:bg-black/40 group-hover:bg-gray-50 dark:bg-black/30 transition-colors z-0"></div>}
                         <h2 className="relative z-10 font-sans text-lg font-bold text-current shadow-sm mt-auto w-full text-center truncate px-4 drop-shadow-md">{link.label}</h2>
                      </a>
                    );
                  }
                  
                  if (link.size === 'Small') {
                    return (
                      <a key={i} href={href} target="_blank" rel="noopener noreferrer"
                         onClick={() => recordClick(link.label, href, 'link', link.id)}
                         className={`relative ${cardBgClass} ${cardBorderClass} border text-current p-3 rounded-xl shadow-sm hover:border-black/30 dark:border-white/30 hover:bg-[#1a1a1a] transition-colors flex items-center justify-center w-full h-24 group overflow-hidden`}
                         style={{ 
                           background: iconUrl ? `url('${iconUrl}') center/cover` : '#141414' 
                         }}>
                         {iconUrl && <div className="absolute inset-0 bg-gray-50 dark:bg-black/40 group-hover:bg-gray-50 dark:bg-black/30 transition-colors z-0"></div>}
                         <h2 className="relative z-10 font-sans text-md font-bold text-current shadow-sm mt-auto w-full text-center truncate px-2 drop-shadow-md">{link.label}</h2>
                      </a>
                    );
                  }

                  // Default Button size
                  return (
                    <a key={i} href={href} target="_blank" rel="noopener noreferrer"
                       onClick={() => recordClick(link.label, href, 'link', link.id)}
                       className={`${cardBgClass} ${cardBorderClass} border text-current p-4 rounded-xl shadow-sm hover:border-black/30 dark:border-white/30 hover:bg-[#1a1a1a] transition-colors flex items-center justify-center w-full group relative`}>
                       <h2 className="font-sans text-[15px] font-medium truncate text-center">{link.label}</h2>
                    </a>
                  );
                }) : (
                   <div className="w-full border-2 border-dashed border-gray-200 dark:border-[#2a2a2a] rounded-xl p-6 flex flex-col items-center justify-center gap-2 mb-3 bg-gray-50 dark:bg-black">
                     <span className="font-mono text-[12px] opacity-60">[Ordered Link Data Placeholder]</span>
                   </div>
                )}
              </div>
            ) : (
              <div className="w-full flex flex-col gap-4">
                <span className="font-mono text-[11px] font-bold uppercase tracking-widest opacity-60 mb-1 px-1">Digital Products</span>
                {products.map((p) => {
                  const baseNgn = Number(p.price) || 0;
                  const totalNgn = baseNgn + 200;
                  const prodCheckout = getCheckout(totalNgn);
                  return (
                  <div key={p.id} className={`${cardBgClass} ${cardBorderClass} border rounded-xl p-4 flex flex-col sm:flex-row gap-4 text-left`}>
                    {p.image_url && <img src={p.image_url} alt={p.name} className="w-full sm:w-24 h-32 sm:h-24 object-cover rounded-lg shrink-0" />}
                    <div className="flex flex-col flex-1">
                      <span className="font-sans font-bold text-current text-[16px] leading-tight mb-1">{p.name}</span>
                      <div className="flex items-center gap-2 mb-2">
                        <span className={`font-mono text-[12px] font-bold text-current ${cardBgClass} px-2 py-1 rounded-xl self-start leading-none`}>{formatNgn(baseNgn)}</span>
                        <span className="text-[10px] opacity-50">+ {formatNgn(200)} fee</span>
                      </div>
                      <p className="text-[13px] opacity-60 mb-4 flex-1 line-clamp-3">{p.description}</p>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const txRef = `PROD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
                            await openPaystackPayment({
                              txRef,
                              amount: prodCheckout.checkoutAmount,
                              currency: prodCheckout.checkoutCurrency,
                              customer: {
                                email: profile?.contact_email || profile?.email || 'guest@chipng.com',
                                name: profile?.name || 'Customer',
                              },
                              title: `CHIP NG — ${p.name}`,
                              description: `Digital product instant download: ${p.name}`,
                              meta: {
                                product_id: p.id,
                                seller_id: p.profile_id,
                                base_ngn_price: baseNgn,
                              },
                              onSuccess: async (response: any) => {
                                const ref = response?.reference || response?.tx_ref || response?.transaction_id || txRef;
                                try {
                                  await supabase.from('purchases').insert({
                                    product_id: p.id,
                                    seller_id: p.profile_id,
                                    buyer_email: 'guest@chipng.com',
                                    amount: baseNgn,
                                    platform_fee: baseNgn * 0.05,
                                    net_earnings: baseNgn * 0.95,
                                    reference: ref,
                                    status: 'success'
                                  });
                                  trackFacebookPurchase({
                                    transactionId: ref,
                                    value: prodCheckout.checkoutAmount,
                                    currency: prodCheckout.checkoutCurrency,
                                    contentId: String(p.id),
                                    contentName: p.name,
                                    numItems: 1,
                                  });
                                  toast.success('Payment complete! Reference: ' + ref + '. Accessing your purchased item...');
                                  if (p.file_url) {
                                    const link = document.createElement('a');
                                    link.href = p.file_url;
                                    link.setAttribute('download', p.name || 'download');
                                    link.setAttribute('target', '_blank');
                                    document.body.appendChild(link);
                                    link.click();
                                    document.body.removeChild(link);
                                  } else {
                                    toast.info('This product does not have a downloadable file attached.');
                                  }
                                } catch(err) {
                                  console.error(err);
                                  toast.error('Error processing purchase.');
                                }
                              },
                            });
                          } catch (e: any) {
                            toast.error(e?.message || 'Failed to open Paystack checkout');
                          }
                        }}
                        className={`w-full ${cardBgClass} text-current hover:bg-gray-200 transition-colors font-mono text-[12px] font-bold py-2.5 rounded-lg flex items-center justify-center gap-2 mt-auto cursor-pointer`}
                      >
                        Buy Now • {formatCurrencyAmount(prodCheckout.checkoutAmount, prodCheckout.checkoutCurrency)}
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}

            {profile?.enterprise && (
              <div className="mt-12 flex items-center gap-2 justify-center opacity-60">
                 {profile.enterprise.logo_url && <img src={profile.enterprise.logo_url} className="w-4 h-4 object-contain grayscale" alt="" />}
                 <span className="font-mono text-[10px] uppercase tracking-wider text-current">Part of {profile.enterprise.name}</span>
              </div>
            )}
            
          </section>
        </div>

        {/* Footer at the bottom of the page */}
        <footer className="w-full bg-gray-50 dark:bg-black/40 backdrop-blur-md border-t border-black/10 dark:border-white/10 px-6 py-5 flex flex-col items-center justify-center gap-3 z-10 shrink-0 mt-auto">
           <div className="flex flex-col sm:flex-row items-center gap-2.5 mb-2">
             <button 
               onClick={() => {
                 if (profile?.username) {
                   try {
                     localStorage.setItem('chipng_referrer', profile.username);
                     document.cookie = `chipng_referrer=${encodeURIComponent(profile.username)}; max-age=${60 * 60 * 24 * 30}; path=/; SameSite=Lax`;
                   } catch(e) {}
                 }
                 const refQuery = profile?.username ? `?ref=${encodeURIComponent(profile.username)}` : '';
                 window.location.href = `/buy-card${refQuery}`;
               }}
               className="bg-[#16a34a] hover:bg-[#15803d] text-white px-6 py-2.5 rounded-full font-mono text-[12px] font-bold shadow-md transition-all cursor-pointer flex items-center gap-2"
             >
               <span>GET YOUR NFC CARD</span>
             </button>
             <button 
               onClick={() => {
                 if (profile?.username) {
                   try {
                     localStorage.setItem('chipng_referrer', profile.username);
                     document.cookie = `chipng_referrer=${encodeURIComponent(profile.username)}; max-age=${60 * 60 * 24 * 30}; path=/; SameSite=Lax`;
                   } catch(e) {}
                 }
                 if (onNavigate) {
                   onNavigate('landing');
                 } else {
                   window.location.href = `/${profile?.username ? `?ref=${encodeURIComponent(profile.username)}` : ''}`;
                 }
               }} 
               className="bg-neutral-200/80 dark:bg-white/10 hover:bg-neutral-300 dark:hover:bg-white/20 text-neutral-900 dark:text-white px-5 py-2.5 rounded-full font-mono text-[12px] font-bold shadow-sm transition-colors cursor-pointer"
             >
               CREATE YOUR BIO
             </button>
           </div>
           {(!profile?.remove_branding || !isOwnerPro) && (
             <a href={`https://chipng.com${profile?.username ? `?ref=${encodeURIComponent(profile.username)}` : ''}`} className="opacity-80 hover:opacity-100 transition-opacity flex items-center gap-2">
               <span className="font-mono text-[10px] uppercase font-semibold text-neutral-500 dark:text-neutral-400">Powered by</span>
               <BrandLogo size="xs" />
             </a>
           )}
           <div className="flex justify-center gap-6">
             <a href="#" className="font-mono text-[11px] font-bold uppercase tracking-wider opacity-60 hover:text-current transition-colors">Privacy Policy</a>
             <a href="#" className="font-mono text-[11px] font-bold uppercase tracking-wider opacity-60 hover:text-current transition-colors">Terms</a>
             <a href="#" className="font-mono text-[11px] font-bold uppercase tracking-wider opacity-60 hover:text-current transition-colors">Report</a>
           </div>
        </footer>

        {/* 2-Way Contact Exchange Modal */}
        <LeadExchangeModal
          isOpen={isExchangeModalOpen}
          onClose={() => setIsExchangeModalOpen(false)}
          profile={profile}
          onVCardDownload={() => downloadVCard(false)}
        />

        {/* Interactive Contact vCard Pop-up Modal */}
        <ContactVCardModal
          isOpen={isVCardModalOpen}
          onClose={() => setIsVCardModalOpen(false)}
          profile={profile}
          onSaveToPhone={() => downloadVCard(false)}
          onOpenExchangeModal={() => setIsExchangeModalOpen(true)}
        />

        {/* Interstitial Intro Video Pop-up */}
        {hasIntroVideo && (
          <IntroVideoInterstitial
            isOpen={showIntroVideo}
            onClose={handleCloseIntroVideo}
            videoUrl={profile.intro_video_url}
            fullName={profile.full_name || profile.username}
            username={profile.username}
            headline={profile.headline || profile.job_title}
            avatarUrl={profile.avatar_url}
            phoneNumber={profile.phone_number || profile.phone}
            onSaveContact={() => downloadVCard(false)}
          />
        )}

        {/* Floating Watch Intro Video Trigger Pill */}
        {hasIntroVideo && !showIntroVideo && (
          <div className="fixed bottom-6 right-6 z-40 animate-in fade-in slide-in-from-bottom-4 duration-300">
            <button
              type="button"
              onClick={() => setShowIntroVideo(true)}
              className="py-2.5 px-4 rounded-full bg-rose-600 hover:bg-rose-500 active:scale-95 text-white text-xs font-bold shadow-2xl flex items-center gap-2 transition-all border border-white/20 cursor-pointer group pointer-events-auto"
              title="Watch Intro Video"
            >
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-white"></span>
              </span>
              <Play className="w-3 h-3 fill-current group-hover:scale-110 transition-transform" />
              <span>Watch Intro Video</span>
            </button>
          </div>
        )}

      </div>
    </div>
    </>
  );
}
