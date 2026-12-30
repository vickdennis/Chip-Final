import express, { Request, Response } from 'express';
import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';
import { applyUniversalSsr } from '../src/utils/universalSsrEngine.js';
import { generateDynamicSitemapXml, generateRobotsTxt, generateLlmsTxt, generateLlmsFullTxt } from '../src/utils/aiDiscovery.js';
import { generateVCardString } from '../src/utils/vcardGenerator.js';
import nodemailer from 'nodemailer';
import { Resend } from 'resend';
import { GoogleGenAI } from '@google/genai';
import { formatResendHtmlEmail, wrapChipngSupportEmail } from '../src/utils/resendEmailTemplates.js';
import { parseCsvText, mapCsvRowsToProfiles, convertGoogleUrlToCsvExport, ParsedFormUser } from '../src/utils/googleFormParser.js';
import { registerPaystackOrderRoutes } from '../src/server/paystackOrderService.js';
import {
  getSuperAdminAnalytics,
  getRealAppDownloadsAnalytics,
  formatViewerIpWithSource,
  parseViewSourceFromViewerIp,
} from '../src/server/adminAnalyticsService.js';

const supabaseUrl = process.env.VITE_SUPABASE_URL || 'https://oxrzkdzcagvmgfuthyjd.supabase.co';
const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable__ZQVU_WSSv7TL28O__vkVw_v77oD0hN';

function getSupabase() {
  return createClient(supabaseUrl, supabaseKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function getSupabaseForRequest(req?: Request) {
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (serviceRoleKey) {
    return createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  const authHeader = req?.headers?.authorization;
  if (authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return createClient(supabaseUrl, supabaseKey, {
      global: {
        headers: {
          Authorization: authHeader,
        },
      },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return getSupabase();
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function extractMissingColumnName(error: any): string | null {
  const msg = String(error?.message || error?.details || error?.hint || '');
  const pgMatch = msg.match(/column\s+["']?([a-zA-Z0-9_]+)["']?\s+(?:of relation\s+["']?posts["']?\s+)?does not exist/i);
  if (pgMatch?.[1]) return pgMatch[1];
  const pgrstMatch = msg.match(/Could not find the ['"]([a-zA-Z0-9_]+)['"] column/i);
  if (pgrstMatch?.[1]) return pgrstMatch[1];
  return null;
}

async function resilientUpsertBlogPost(
  sbClient: any,
  initialPayload: Record<string, any>,
  options: { id?: string; oldSlug?: string } = {}
): Promise<{ data: any; error: any }> {
  const candidatePayload: Record<string, any> = { ...initialPayload };
  const validUuid = options.id && UUID_REGEX.test(String(options.id)) ? String(options.id) : null;
  const optionalCols = ['author', 'category', 'focus_keyword', 'views', 'faq_json', 'product_json'];

  for (let attempt = 0; attempt < 8; attempt++) {
    let result: any = null;

    if (validUuid) {
      result = await sbClient
        .from('posts')
        .update(candidatePayload)
        .eq('id', validUuid)
        .select('*')
        .maybeSingle();

      if (!result.error && !result.data) {
        result = await sbClient
          .from('posts')
          .upsert([{ id: validUuid, ...candidatePayload }], { onConflict: 'slug' })
          .select('*')
          .maybeSingle();
      }
    } else if (options.oldSlug && options.oldSlug !== candidatePayload.slug) {
      result = await sbClient
        .from('posts')
        .update(candidatePayload)
        .eq('slug', options.oldSlug)
        .select('*')
        .maybeSingle();

      if (!result.error && !result.data) {
        result = await sbClient
          .from('posts')
          .upsert([candidatePayload], { onConflict: 'slug' })
          .select('*')
          .maybeSingle();
      }
    } else {
      result = await sbClient
        .from('posts')
        .upsert([candidatePayload], { onConflict: 'slug' })
        .select('*')
        .maybeSingle();
    }

    if (!result.error) {
      return { data: result.data, error: null };
    }

    const code = String(result.error?.code || '');
    const msg = String(result.error?.message || '');
    if (code === '42703' || code === 'PGRST204' || /does not exist|Could not find the/i.test(msg)) {
      const missingCol = extractMissingColumnName(result.error);
      if (missingCol && missingCol in candidatePayload) {
        delete candidatePayload[missingCol];
        continue;
      }
      const nextOptional = optionalCols.find((col) => col in candidatePayload);
      if (nextOptional) {
        delete candidatePayload[nextOptional];
        continue;
      }
    }

    return { data: null, error: result.error };
  }

  return { data: null, error: { message: 'Failed to save post after schema retries.' } };
}

const SUPER_ADMIN_ALLOWLIST = new Set([
  'vickthor.dennis@gmail.com',
  'victhtor.dennis@gmail.com',
  'victor.dennis@gmail.com',
  'vickthorden@gmail.com',
  'support@chipng.com',
]);

const serverlessDisabledAccounts = new Map<string, { user_id: string | null; email: string | null; disabled: boolean; reason: string | null; updated_at: string }>();

const DISABLED_PROFILE_MARKER = '__chipng_account_disabled__';

function hasDisabledMarker(unlockedThemes: unknown): boolean {
  return Array.isArray(unlockedThemes) && unlockedThemes.includes(DISABLED_PROFILE_MARKER);
}

function withDisabledMarker(unlockedThemes: unknown): string[] {
  const list = Array.isArray(unlockedThemes)
    ? unlockedThemes.filter((t): t is string => typeof t === 'string' && t !== DISABLED_PROFILE_MARKER)
    : [];
  return [...list, DISABLED_PROFILE_MARKER];
}

function withoutDisabledMarker(unlockedThemes: unknown): string[] {
  return Array.isArray(unlockedThemes)
    ? unlockedThemes.filter((t): t is string => typeof t === 'string' && t !== DISABLED_PROFILE_MARKER)
    : [];
}

async function isAccountDisabledServerless(
  supabaseClient: any,
  userId?: string | null,
  email?: string | null
): Promise<{ disabled: boolean; reason: string | null }> {
  const cleanId = userId ? String(userId).trim() : '';
  const cleanEmail = email ? String(email).trim().toLowerCase() : '';

  let remoteChecked = false;
  let remoteFoundRow = false;

  // 1. Authoritative check: durable marker in profiles.unlocked_themes
  if (cleanId) {
    try {
      const { data: markerProf, error: mErr } = await supabaseClient
        .from('profiles')
        .select('unlocked_themes')
        .eq('id', cleanId)
        .maybeSingle();
      if (!mErr) {
        remoteChecked = true;
        if (markerProf) {
          remoteFoundRow = true;
          if (hasDisabledMarker(markerProf.unlocked_themes)) {
            return { disabled: true, reason: null };
          }
        }
      }
    } catch {}
  }

  // 2. Native profiles.is_disabled column check (separate try/catch so missing column 42703 never aborts marker check)
  if (cleanId) {
    try {
      const { data: prof, error: pErr } = await supabaseClient
        .from('profiles')
        .select('is_disabled, disabled_reason')
        .eq('id', cleanId)
        .maybeSingle();
      if (!pErr && prof?.is_disabled === true) {
        return { disabled: true, reason: prof.disabled_reason || null };
      }
    } catch {}
  }

  // If Supabase confirmed the profile row exists and is NOT disabled, evict any stale RAM entry
  if (remoteChecked && remoteFoundRow) {
    if (cleanId) serverlessDisabledAccounts.delete(cleanId);
    if (cleanEmail) serverlessDisabledAccounts.delete(cleanEmail);
    return { disabled: false, reason: null };
  }

  // 3. Fallback to short-lived cache only if remote row could not be queried
  if (cleanId) {
    const cached = serverlessDisabledAccounts.get(cleanId);
    if (cached?.disabled) return { disabled: true, reason: cached.reason };
  }
  if (cleanEmail) {
    const cached = serverlessDisabledAccounts.get(cleanEmail);
    if (cached?.disabled) return { disabled: true, reason: cached.reason };
  }
  return { disabled: false, reason: null };
}

async function verifyAdminRequest(req: Request): Promise<{ authorized: boolean; status: number; error: string; userId?: string; email?: string }> {
  const authHeader = req.headers?.authorization;
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return { authorized: false, status: 401, error: 'Authentication required (missing Bearer token).' };
  }
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return { authorized: false, status: 401, error: 'Authentication required (empty Bearer token).' };
  }
  try {
    const supabase = getSupabase();
    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (error || !user) {
      return { authorized: false, status: 401, error: 'Invalid or expired authentication token.' };
    }
    const emailLower = (user.email || '').toLowerCase().trim();
    const disabledCheck = await isAccountDisabledServerless(supabase, user.id, emailLower);
    if (disabledCheck.disabled) {
      return { authorized: false, status: 403, error: 'This account has been disabled by an administrator.' };
    }
    if (SUPER_ADMIN_ALLOWLIST.has(emailLower)) {
      return { authorized: true, status: 200, error: '', userId: user.id, email: emailLower };
    }
    const { data: profile } = await supabase
      .from('profiles')
      .select('is_admin')
      .eq('id', user.id)
      .maybeSingle();
    if (profile?.is_admin) {
      return { authorized: true, status: 200, error: '', userId: user.id, email: emailLower };
    }
    return { authorized: false, status: 403, error: 'Super Admin privileges required.' };
  } catch {
    return { authorized: false, status: 401, error: 'Token verification failed.' };
  }
}

async function requireAdminMiddleware(req: Request, res: Response, next: any) {
  const check = await verifyAdminRequest(req);
  if (!check.authorized) {
    return res.status(check.status).json({ success: false, error: check.error });
  }
  (req as any).adminUserId = check.userId;
  (req as any).adminUserEmail = check.email;
  next();
}

const app = express();
app.use(express.json({
  limit: '50mb',
  verify: (req: any, _res, buf) => {
    req.rawBody = buf;
  },
}));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// CORS headers
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-paystack-signature');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Normalize URL paths for Vercel Serverless Function invocations
app.use((req, res, next) => {
  if (req.url && !req.url.startsWith('/api') && !req.url.startsWith('/?')) {
    req.url = '/api' + (req.url.startsWith('/') ? req.url : '/' + req.url);
  }
  next();
});

// Base HTML loader for Vercel Serverless SSR
let cachedBaseHtml: string | null = null;
function getBaseHtml(): string {
  if (cachedBaseHtml) return cachedBaseHtml;
  try {
    const distHtml = path.join(process.cwd(), 'dist', 'index.html');
    if (fs.existsSync(distHtml)) {
      cachedBaseHtml = fs.readFileSync(distHtml, 'utf-8');
      return cachedBaseHtml;
    }
  } catch (e) {}
  try {
    const rootHtml = path.join(process.cwd(), 'index.html');
    if (fs.existsSync(rootHtml)) {
      cachedBaseHtml = fs.readFileSync(rootHtml, 'utf-8');
      return cachedBaseHtml;
    }
  } catch (e) {}
  return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>CHIP NG — Smart NFC Business Cards &amp; Link-in-Bio Platform</title><meta name="title" content="CHIP NG — Smart NFC Business Cards &amp; Link-in-Bio Platform" /><meta name="description" content="The premier contactless NFC smart business cards and dynamic link-in-bio platform in Nigeria. Sub-10ms NTAG216 response, zero app needed." /><meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" /><link rel="canonical" href="https://www.chipng.com/" /><meta property="og:type" content="website" /><meta property="og:url" content="https://www.chipng.com/" /><meta property="og:title" content="CHIP NG — Smart NFC Business Cards &amp; Link-in-Bio Platform" /><meta property="og:description" content="The premier contactless NFC smart business cards and dynamic link-in-bio platform in Nigeria." /><meta property="og:image" content="https://www.chipng.com/chipng_3d_logo.jpg" /><meta property="og:site_name" content="CHIP NG" /><meta property="twitter:card" content="summary_large_image" /><meta property="twitter:url" content="https://www.chipng.com/" /><meta property="twitter:title" content="CHIP NG" /><meta property="twitter:description" content="Contactless smart NFC business cards in Nigeria." /><meta property="twitter:image" content="https://www.chipng.com/chipng_3d_logo.jpg" /></head><body><div id="root"></div></body></html>';
}

const NOINDEX_PATH_PREFIXES = ['/admin', '/dashboard', '/enterprise', '/settings', '/login', '/checkout', '/onboarding', '/buy-card/payment-status', '/buycard/payment-status'];

// Serverless SSR Handler for Pages, User Profiles, Search Engines & AI Crawlers on Vercel
async function handleServerlessSsr(urlPath: string, req: Request, res: Response) {
  try {
    const supabase = getSupabase();
    let html = getBaseHtml();

    html = await applyUniversalSsr(html, {
      urlPath,
      userAgent: req.headers['user-agent'] as string,
      supabase,
      db: null
    });

    const cleanLower = (urlPath || '/').toLowerCase();
    const isPrivate = NOINDEX_PATH_PREFIXES.some((prefix) => cleanLower === prefix || cleanLower.startsWith(`${prefix}/`));

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', isPrivate ? 'private, no-store' : 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400');
    res.setHeader('X-Robots-Tag', isPrivate ? 'noindex, nofollow' : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1');
    return res.send(html);
  } catch (err: any) {
    console.error('Serverless SSR Error:', err);
    return res.send(getBaseHtml());
  }
}

// SSR rewrite interception middleware for Vercel
app.use(async (req, res, next) => {
  if (req.query.ssrPath !== undefined || req.query.profile !== undefined) {
    const rawTarget = (req.query.ssrPath ?? req.query.profile ?? '') as string;
    let targetPath = String(rawTarget).trim();
    if (!targetPath || targetPath === '/') {
      targetPath = '/';
    } else if (!targetPath.startsWith('/') && !targetPath.startsWith('@')) {
      targetPath = `/${targetPath}`;
    } else if (targetPath.startsWith('@')) {
      targetPath = `/${targetPath}`;
    }
    return handleServerlessSsr(targetPath, req, res);
  }
  next();
});

// Root & Health check
app.get(['/', '/api', '/health', '/api/health'], (req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'CHIP NG API', timestamp: new Date().toISOString() });
});

// Live Search Engine & AI Agent Discovery Endpoints
app.get(['/sitemap.xml', '/api/sitemap.xml'], async (_req: Request, res: Response) => {
  try {
    const xml = await generateDynamicSitemapXml(getSupabase(), null);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400');
    res.setHeader('X-Robots-Tag', 'all');
    return res.status(200).send(xml);
  } catch (err: any) {
    console.error('Sitemap generation error:', err);
    return res.status(500).send('Error generating sitemap');
  }
});

app.get(['/robots.txt', '/api/robots.txt'], (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
  return res.status(200).send(generateRobotsTxt());
});

app.get(['/llms.txt', '/api/llms.txt'], async (_req: Request, res: Response) => {
  try {
    const content = await generateLlmsTxt(getSupabase(), null);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400');
    res.setHeader('X-Robots-Tag', 'all');
    return res.status(200).send(content);
  } catch (err: any) {
    console.error('llms.txt generation error:', err);
    return res.status(500).send('Error generating llms.txt');
  }
});

app.get(['/llms-full.txt', '/api/llms-full.txt'], async (_req: Request, res: Response) => {
  try {
    const content = await generateLlmsFullTxt(getSupabase(), null);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400');
    res.setHeader('X-Robots-Tag', 'all');
    return res.status(200).send(content);
  } catch (err: any) {
    console.error('llms-full.txt generation error:', err);
    return res.status(500).send('Error generating llms-full.txt');
  }
});

// Direct Review Redirect Route
app.get(['/review', '/reviews', '/drop-review', '/api/review'], (req: Request, res: Response) => {
  res.redirect(302, 'https://g.page/r/CZGM0zQdEiY7EAE/review');
});

// --- Dedicated Universal vCard (.vcf) Contact Download Engine ---
const handleVCardServerless = async (req: Request, res: Response) => {
  try {
    let rawUsername = (req.params.username || req.query.username || '') as string;
    try {
      rawUsername = decodeURIComponent(rawUsername);
    } catch (e) {}

    rawUsername = rawUsername
      .replace(/^@/, '')
      .replace(/\.vcf$/i, '')
      .replace(/\/vcard$/i, '')
      .trim();

    if (!rawUsername) {
      return res.status(400).send('Invalid username specified');
    }

    const supabase = getSupabase();
    
    // 1. Fetch Profile
    let { data: profile } = await supabase
      .from('profiles')
      .select('*')
      .eq('username', rawUsername)
      .maybeSingle();

    if (!profile) {
      const lowerRes = await supabase
        .from('profiles')
        .select('*')
        .eq('username', rawUsername.toLowerCase())
        .maybeSingle();
      profile = lowerRes.data;
    }

    if (!profile) {
      const ilikeRes = await supabase
        .from('profiles')
        .select('*')
        .ilike('username', rawUsername)
        .maybeSingle();
      profile = ilikeRes.data;
    }

    if (!profile) {
      const { data: candidates } = await supabase
        .from('profiles')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300);

      if (candidates && candidates.length > 0) {
        const targetClean = rawUsername.toLowerCase().trim();
        const targetAlpha = targetClean.replace(/[^a-z0-9]/g, '');
        const found = candidates.find((p: any) => {
          if (!p.username) return false;
          const pClean = p.username.toLowerCase().trim();
          const pAlpha = pClean.replace(/[^a-z0-9]/g, '');
          return pClean === targetClean || (targetAlpha.length >= 3 && pAlpha === targetAlpha);
        });
        if (found) profile = found;
      }
    }

    if (!profile) {
      return res.status(404).send('Contact profile not found');
    }

    // 2. Fetch Social Links & Enterprise
    const [socialsRes, entRes] = await Promise.allSettled([
      supabase.from('social_links').select('*').eq('profile_id', profile.id),
      profile.enterprise_id
        ? supabase.from('enterprises').select('name, brand_color').eq('id', profile.enterprise_id).maybeSingle()
        : Promise.resolve({ data: null })
    ]);

    const socialLinks = socialsRes.status === 'fulfilled' && socialsRes.value?.data ? socialsRes.value.data : [];
    const enterprise = entRes.status === 'fulfilled' && entRes.value?.data ? entRes.value.data : null;

    // 3. Server-side Image Fetch for Embedded Photo Base64
    let imageBase64: string | null = null;
    let imageMimeType: string | null = null;
    const vcardImg = profile.cover_image_url || profile.avatar_url || profile.photo_url || profile.avatar || profile.image;

    if (vcardImg && typeof vcardImg === 'string' && vcardImg.startsWith('http')) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 2000);
        const imgRes = await fetch(vcardImg, {
          signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CHIPNG-Bot/1.0)' }
        });
        clearTimeout(timeoutId);

        if (imgRes.ok) {
          const buf = Buffer.from(await imgRes.arrayBuffer());
          if (buf.length > 0 && buf.length < 500 * 1024) {
            imageBase64 = buf.toString('base64');
            imageMimeType = imgRes.headers.get('content-type') || 'image/jpeg';
          }
        }
      } catch (e) {}
    }

    // 4. Generate RFC 2426 vCard 3.0 String
    const vCardContent = generateVCardString(
      {
        ...profile,
        enterprise,
        social_links: socialLinks
      },
      {
        imageBase64,
        imageMimeType
      }
    );

    const cleanFilename = (profile.full_name || profile.username || 'contact')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_')
      .replace(/_+/g, '_') + '.vcf';

    // 5. Send Headers & Payload
    res.setHeader('Content-Type', 'text/vcard; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${cleanFilename}"`);
    res.setHeader('Content-Length', Buffer.byteLength(vCardContent, 'utf-8'));
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-Robots-Tag', 'noindex');

    return res.send(vCardContent);
  } catch (err: any) {
    console.error('vCard generation error:', err);
    return res.status(500).send('Failed to generate vCard');
  }
};

app.get(
  [
    '/api/vcard/:username',
    '/api/vcard',
    '/:username.vcf',
    '/@:username.vcf',
    '/api/:username.vcf',
    '/api/@:username.vcf',
  ],
  handleVCardServerless
);

app.get(
  [
    '/:username/vcard',
    '/@:username/vcard',
    '/api/:username/vcard',
    '/api/@:username/vcard',
  ],
  async (req: Request, res: Response) => {
    if (
      req.query.download === '1' ||
      req.query.format === 'vcf' ||
      (req.headers.accept && req.headers.accept.includes('text/vcard'))
    ) {
      return handleVCardServerless(req, res);
    }
    const rawUser = String(req.params.username || req.query.username || '').replace(/^@+/, '').trim();
    const targetPath = rawUser ? `/${rawUser}/vcard` : '/';
    return handleServerlessSsr(targetPath, req, res);
  }
);

// --- Dynamic Cover Photo Proxy for Open Graph & Social Sharing ---
// Bypasses Supabase storage 'x-robots-tag: none' so WhatsApp, Twitter/X, iMessage, LinkedIn preview cards work
app.get(['/cover/:username', '/api/cover/:username'], async (req: Request, res: Response) => {
  try {
    let rawUsername = req.params.username || '';
    try {
      rawUsername = decodeURIComponent(rawUsername);
    } catch (e) {}
    const cleanUsername = rawUsername.replace(/^@+/, '').toLowerCase().trim();

    if (!cleanUsername) {
      const fallbackRes = await fetch('https://www.chipng.com/chipng_3d_logo.jpg');
      if (fallbackRes.ok) {
        const buffer = Buffer.from(await fallbackRes.arrayBuffer());
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('Content-Length', buffer.length.toString());
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
        res.setHeader('X-Robots-Tag', 'all, index, follow, max-image-preview:large');
        res.setHeader('Access-Control-Allow-Origin', '*');
        return res.send(buffer);
      }
      return res.redirect(302, 'https://www.chipng.com/chipng_3d_logo.jpg');
    }

    const supabase = getSupabase();
    let profile: any = null;

    const ilikeRes = await supabase
      .from('profiles')
      .select('*')
      .ilike('username', cleanUsername)
      .maybeSingle();
    if (ilikeRes.data) profile = ilikeRes.data;

    if (!profile) {
      const atRes = await supabase
        .from('profiles')
        .select('*')
        .ilike('username', `@${cleanUsername}`)
        .maybeSingle();
      if (atRes.data) profile = atRes.data;
    }

    if (!profile) {
      const exactRes = await supabase
        .from('profiles')
        .select('*')
        .eq('username', cleanUsername)
        .maybeSingle();
      if (exactRes.data) profile = exactRes.data;
    }

    // UUID lookup
    if (!profile && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanUsername)) {
      const idRes = await supabase
        .from('profiles')
        .select('*')
        .eq('id', cleanUsername)
        .maybeSingle();
      if (idRes.data) profile = idRes.data;
    }

    // Candidate lookup fallback
    if (!profile) {
      const { data: candidates } = await supabase
        .from('profiles')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500);

      if (candidates && candidates.length > 0) {
        const targetClean = cleanUsername.toLowerCase().trim();
        const targetAlpha = targetClean.replace(/[^a-z0-9]/g, '');
        const found = candidates.find((p: any) => {
          if (!p.username) return false;
          const pClean = String(p.username).toLowerCase().trim().replace(/^@+/, '');
          const pAlpha = pClean.replace(/[^a-z0-9]/g, '');
          return pClean === targetClean || (targetAlpha.length >= 3 && pAlpha === targetAlpha);
        });
        if (found) profile = found;
      }
    }

    if (!profile) {
      const emailRes = await supabase
        .from('profiles')
        .select('*')
        .or(`contact_email.ilike.${cleanUsername}@%,email.ilike.${cleanUsername}@%`)
        .limit(1)
        .maybeSingle();
      if (emailRes.data) profile = emailRes.data;
    }

    if (!profile) {
      try {
        const { data: sub } = await supabase
          .from('onboarding_submissions')
          .select('*')
          .or(`username.ilike.${cleanUsername},email.ilike.${cleanUsername}@%`)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (sub) {
          profile = {
            cover_image_url: sub.avatar_url || sub.logo_url,
          };
        }
      } catch (_subErr) {}
    }

    let imageUrl =
      profile?.cover_image_url ||
      profile?.avatar_url ||
      profile?.photo_url ||
      profile?.avatar ||
      profile?.image ||
      profile?.profile_image ||
      profile?.card_image_url;

    // Handle base64 encoded image directly
    if (imageUrl && typeof imageUrl === 'string' && imageUrl.trim().startsWith('data:image/')) {
      const trimmed = imageUrl.trim();
      const commaIdx = trimmed.indexOf(',');
      if (commaIdx !== -1) {
        const header = trimmed.slice(0, commaIdx);
        const base64Data = trimmed.slice(commaIdx + 1);
        const mimeMatch = header.match(/data:(image\/[^;,\s]+)/i);
        const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
        const buffer = Buffer.from(base64Data, 'base64');
        if (buffer.length > 0) {
          res.setHeader('Content-Type', mime);
          res.setHeader('Content-Length', buffer.length.toString());
          res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400');
          res.setHeader('X-Robots-Tag', 'all, index, follow, max-image-preview:large');
          res.setHeader('Access-Control-Allow-Origin', '*');
          return res.send(buffer);
        }
      }
    }

    if (imageUrl && typeof imageUrl === 'string') {
      imageUrl = imageUrl.trim();
      let fetchUrl = imageUrl;
      if (!fetchUrl.startsWith('http')) {
        if (fetchUrl.startsWith('/storage/')) {
          fetchUrl = `https://oxrzkdzcagvmgfuthyjd.supabase.co${fetchUrl}`;
        } else if (fetchUrl.startsWith('/')) {
          fetchUrl = `https://www.chipng.com${fetchUrl}`;
        } else if (fetchUrl.startsWith('covers/') || fetchUrl.startsWith('avatars/')) {
          fetchUrl = `https://oxrzkdzcagvmgfuthyjd.supabase.co/storage/v1/object/public/${fetchUrl}`;
        } else {
          fetchUrl = `https://oxrzkdzcagvmgfuthyjd.supabase.co/storage/v1/object/public/covers/${fetchUrl}`;
        }
      }

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        const imgRes = await fetch(fetchUrl, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; CHIPNG-Bot/1.0; +https://www.chipng.com)'
          }
        });
        clearTimeout(timeoutId);

        if (imgRes.ok) {
          const rawType = imgRes.headers.get('content-type') || '';
          const contentType = rawType.startsWith('image/') ? rawType.split(';')[0].trim() : 'image/jpeg';
          const buffer = Buffer.from(await imgRes.arrayBuffer());
          if (buffer.length > 0) {
            res.setHeader('Content-Type', contentType);
            res.setHeader('Content-Length', buffer.length.toString());
            res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400');
            res.setHeader('X-Robots-Tag', 'all, index, follow, max-image-preview:large');
            res.setHeader('Access-Control-Allow-Origin', '*');
            return res.send(buffer);
          }
        }
      } catch (fetchErr) {
        console.warn(`Error fetching cover image for ${cleanUsername}:`, fetchErr);
      }
    }

    const fallbackRes = await fetch('https://www.chipng.com/chipng_3d_logo.jpg');
    if (fallbackRes.ok) {
      const buffer = Buffer.from(await fallbackRes.arrayBuffer());
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Content-Length', buffer.length.toString());
      res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
      res.setHeader('X-Robots-Tag', 'all, index, follow, max-image-preview:large');
      res.setHeader('Access-Control-Allow-Origin', '*');
      return res.send(buffer);
    }

    res.redirect(302, 'https://www.chipng.com/chipng_3d_logo.jpg');
  } catch (err) {
    res.redirect(302, 'https://www.chipng.com/chipng_3d_logo.jpg');
  }
});

app.get(['/cover', '/api/cover'], async (req: Request, res: Response) => {
  try {
    const rawUrl = (req.query.url || req.query.u) as string;
    if (rawUrl && typeof rawUrl === 'string' && rawUrl.startsWith('http')) {
      const imgRes = await fetch(rawUrl);
      if (imgRes.ok) {
        const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
        const buffer = Buffer.from(await imgRes.arrayBuffer());
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Length', buffer.length.toString());
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400');
        res.setHeader('X-Robots-Tag', 'all, index, follow, max-image-preview:large');
        res.setHeader('Access-Control-Allow-Origin', '*');
        return res.send(buffer);
      }
    }
    res.redirect(302, 'https://www.chipng.com/chipng_3d_logo.jpg');
  } catch (e) {
    res.redirect(302, 'https://www.chipng.com/chipng_3d_logo.jpg');
  }
});

// Dynamic Profile SSR Endpoint (Matches /@username, /p/username, etc.)
app.get('/api/profile-ssr', async (req: Request, res: Response) => {
  const username = (req.query.username || req.query.u || '') as string;
  let cleanUser = String(username).trim();
  if (cleanUser.startsWith('@')) cleanUser = cleanUser.slice(1);
  const path = cleanUser ? `/@${cleanUser}` : '/';
  await handleServerlessSsr(path, req, res);
});

// General Bot SSR Endpoint (Rewritten from crawlers)
app.get('/api/ssr', async (req: Request, res: Response) => {
  const reqPath = (req.query.path || req.query.p || '/') as string;
  await handleServerlessSsr(String(reqPath).startsWith('/') ? String(reqPath) : `/${reqPath}`, req, res);
});

// --- Analytics Endpoints ---
app.post('/api/analytics/view', async (req: Request, res: Response) => {
  try {
    const rawProfileId = String(req.body?.profile_id || '').trim();
    const rawSource = String(req.body?.source || 'web').toLowerCase().trim();
    if (!rawProfileId || rawProfileId.length > 120) {
      return res.status(400).json({ error: 'profile_id required' });
    }
    const cleanSource = ['nfc', 'qr', 'web'].includes(rawSource) ? rawSource : 'web';
    const rawIp = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    const supabase = getSupabaseForRequest(req);

    let targetUuid = UUID_REGEX.test(rawProfileId) ? rawProfileId : '';
    if (!targetUuid) {
      const { data: prof } = await supabase
        .from('profiles')
        .select('id')
        .eq('username', rawProfileId)
        .maybeSingle();
      if (prof?.id) targetUuid = String(prof.id);
    }

    if (targetUuid) {
      try {
        await supabase.from('profile_views').insert([
          {
            profile_id: targetUuid,
            viewer_ip: formatViewerIpWithSource(cleanSource, rawIp),
          },
        ]);
      } catch (_e) {}
    }

    return res.json({ success: true, recorded_at: new Date().toISOString() });
  } catch (_err: any) {
    return res.json({ success: true, recorded_at: new Date().toISOString() });
  }
});

app.post('/api/analytics/click', (req: Request, res: Response) => {
  const rawProfileId = String(req.body?.profile_id || '').trim();
  if (!rawProfileId) {
    return res.status(400).json({ error: 'profile_id required' });
  }
  return res.json({ success: true, recorded_at: new Date().toISOString() });
});

app.post('/api/analytics/batch-views', async (req: Request, res: Response) => {
  try {
    const profileIds = Array.isArray(req.body?.profile_ids)
      ? req.body.profile_ids.map((id: any) => String(id || '').trim()).filter((id: string) => UUID_REGEX.test(id))
      : [];
    if (profileIds.length === 0) {
      return res.json({ totalViews: 0 });
    }
    const supabase = getSupabaseForRequest(req);
    const { count } = await supabase
      .from('profile_views')
      .select('*', { count: 'exact', head: true })
      .in('profile_id', profileIds.slice(0, 100));
    return res.json({ totalViews: count || 0 });
  } catch {
    return res.json({ totalViews: 0 });
  }
});

app.get('/api/analytics/user/:profileId', async (req: Request, res: Response) => {
  try {
    const { profileId } = req.params;
    const supabase = getSupabaseForRequest(req);

    // Resolve both UUID and username
    const idsToMatch = [profileId];
    let resolvedUuid = UUID_REGEX.test(profileId) ? profileId : '';
    try {
      const { data } = await (resolvedUuid
        ? supabase.from('profiles').select('id, username').eq('id', profileId).maybeSingle()
        : supabase.from('profiles').select('id, username').eq('username', profileId).maybeSingle());
      if (data) {
        if (data.id) {
          resolvedUuid = String(data.id);
          if (!idsToMatch.includes(resolvedUuid)) idsToMatch.push(resolvedUuid);
        }
        if (data.username && !idsToMatch.includes(data.username)) idsToMatch.push(data.username);
      }
    } catch (_e) {}

    // Query real profile_views rows for this user
    let viewRows: any[] = [];
    if (resolvedUuid) {
      try {
        const { data: pv } = await supabase
          .from('profile_views')
          .select('id, viewer_ip, created_at')
          .eq('profile_id', resolvedUuid)
          .order('created_at', { ascending: false })
          .limit(2000);
        if (Array.isArray(pv)) viewRows = pv;
      } catch (_e) {}
    }

    let nfcTaps = 0;
    let qrScans = 0;
    let webViews = 0;
    for (const v of viewRows) {
      const src = parseViewSourceFromViewerIp(v.viewer_ip);
      if (src === 'nfc') nfcTaps += 1;
      else if (src === 'qr') qrScans += 1;
      else webViews += 1;
    }
    const totalViews = viewRows.length;

    const postSlugs = idsToMatch.map((id) => `profile_${id}`).concat(idsToMatch);
    const { data: leads } = await supabase
      .from('leads')
      .select('*')
      .in('post_slug', postSlugs)
      .order('created_at', { ascending: false });

    const totalLeads = leads?.length || 0;
    const recentLeadActivity = (leads || []).slice(0, 6).map((l: any) => ({
      event_type: 'lead_captured',
      detail: `Contact captured: ${l.name}`,
      created_at: l.created_at,
    }));
    const recentViewActivity = viewRows.slice(0, 6).map((v: any) => ({
      event_type: 'view',
      detail: parseViewSourceFromViewerIp(v.viewer_ip),
      created_at: v.created_at,
    }));
    const recentActivity = [...recentViewActivity, ...recentLeadActivity]
      .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
      .slice(0, 10);

    const ctr = totalViews > 0 ? parseFloat(((totalLeads / totalViews) * 100).toFixed(1)) : 0;

    res.json({
      totalViews,
      totalClicks: totalLeads,
      ctr,
      nfcTaps,
      qrScans,
      webViews,
      clicksByType: totalLeads > 0 ? [{ click_type: 'lead_capture', count: totalLeads }] : [],
      topLinks: [],
      recentActivity,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- Super Admin Authoritative Platform Analytics ---
app.get('/api/admin/analytics', requireAdminMiddleware, async (req: Request, res: Response) => {
  try {
    const sb = getSupabaseForRequest(req);
    const payload = await getSuperAdminAnalytics({ supabase: sb });
    return res.json(payload);
  } catch (err: any) {
    console.error('[Serverless /api/admin/analytics Error]', err);
    return res.status(500).json({ error: err?.message || 'Failed to compute platform analytics.' });
  }
});

// --- Official Mobile App Download Telemetry Endpoints ---
app.post('/api/app/download', async (req: Request, res: Response) => {
  try {
    const { platform = 'android', device_type = 'mobile', version = '2.4.0' } = req.body || {};
    const cleanPlatform = ['ios', 'android', 'apk', 'pwa'].includes(platform) ? platform : 'android';
    const cleanDevice = device_type || (req.headers['user-agent']?.includes('iPhone') || req.headers['user-agent']?.includes('Android') ? 'mobile' : 'desktop');
    const cityHeader = String(req.headers['x-vercel-ip-city'] || '').trim();
    const city = cityHeader ? decodeURIComponent(cityHeader) : 'Lagos';

    const supabase = getSupabaseForRequest(req);
    try {
      await supabase.from('leads').insert([{
        name: `App Download (${cleanPlatform.toUpperCase()})`,
        whatsapp: `app_${cleanPlatform}`,
        post_slug: 'app_download',
        city: JSON.stringify({ platform: cleanPlatform, city, device: cleanDevice, version }),
        source: `app_download_${cleanPlatform}`,
        status: 'converted',
      }]);
    } catch (_e) {}

    const stats = await getRealAppDownloadsAnalytics({ supabase });

    const downloadUrls: Record<string, string> = {
      ios: 'https://apps.apple.com/app/chip-ng/id6470000000',
      android: 'https://play.google.com/store/apps/details?id=com.chipng.app',
      apk: '/chipng-v2.4.0.apk',
      pwa: '/app?pwa=install',
    };

    res.json({
      success: true,
      platform: cleanPlatform,
      downloadUrl: downloadUrls[cleanPlatform] || downloadUrls.android,
      totalDownloads: stats.totalDownloads,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/app/downloads', async (req: Request, res: Response) => {
  try {
    const supabase = getSupabaseForRequest(req);
    const stats = await getRealAppDownloadsAnalytics({ supabase });
    return res.json(stats);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// --- Leads & CRM Endpoints ---
app.post('/api/leads/capture', async (req: Request, res: Response) => {
  try {
    const { profile_id, name, whatsapp, email, company, message, source, city } = req.body;
    if (!name || (!whatsapp && !email)) {
      return res.status(400).json({ error: 'Name and either WhatsApp or Email are required.' });
    }

    const cleanName = (name || '').trim();
    const cleanWhatsapp = (whatsapp || '').trim();
    const cleanEmail = (email || '').trim();
    const cleanCompany = (company || '').trim();
    const cleanMessage = (message || '').trim();
    const cleanCity = (city || 'Lagos').trim();
    const cleanSource = source || 'profile_nfc_tap';
    const cleanStatus = 'new';
    const postSlug = profile_id ? `profile_${profile_id}` : 'profile_capture';

    const supabase = getSupabase();
    const metaPayload = {
      profile_id,
      email: cleanEmail,
      whatsapp: cleanWhatsapp,
      company: cleanCompany,
      message: cleanMessage,
      status: cleanStatus,
      city: cleanCity,
      source: cleanSource,
      saved_at: new Date().toISOString()
    };

    const { data, error } = await supabase.from('leads').insert([{
      name: cleanName,
      whatsapp: cleanWhatsapp || cleanEmail || 'Contact Captured',
      city: JSON.stringify(metaPayload),
      post_slug: postSlug,
      source: cleanSource
    }]).select();

    if (error) {
      console.error('Supabase capture error:', error);
      return res.status(500).json({ error: error.message });
    }

    res.json({
      success: true,
      lead_id: data?.[0]?.id,
      saved_in_supabase: true
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/leads', async (req: Request, res: Response) => {
  try {
    const supabase = getSupabase();
    const { data: spLeads, error } = await supabase
      .from('leads')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) {
      console.error('Supabase leads select error:', error);
      return res.status(500).json({ error: error.message });
    }

    const normalized = (spLeads || []).map(l => {
      let meta: any = {};
      if (l.city && typeof l.city === 'string' && l.city.startsWith('{')) {
        try { meta = JSON.parse(l.city); } catch (e) {}
      }
      return {
        ...l,
        email: l.email || meta.email || (l.whatsapp && l.whatsapp.includes('@') ? l.whatsapp : ''),
        company: l.company || meta.topic || '',
        message: l.message || meta.message || '',
        status: l.status || meta.status || 'new',
        source: l.source || meta.source || 'profile',
        city: meta.city || (typeof l.city === 'string' && !l.city.startsWith('{') ? l.city : 'Lagos')
      };
    });

    res.json(normalized);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/leads/update-status', async (req: Request, res: Response) => {
  try {
    const { lead_id, status } = req.body;
    if (!lead_id || !status) return res.status(400).json({ error: 'lead_id and status required' });

    const supabase = getSupabase();
    await supabase.from('leads').update({ status }).eq('id', lead_id);
    res.json({ success: true, status });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/leads/profile/:profileId', async (req: Request, res: Response) => {
  try {
    const { profileId } = req.params;
    const supabase = getSupabase();
    const idsToMatch = [profileId];

    try {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(profileId);
      const { data } = await (isUuid 
        ? supabase.from('profiles').select('id, username').eq('id', profileId).maybeSingle()
        : supabase.from('profiles').select('id, username').eq('username', profileId).maybeSingle());
      if (data) {
        if (data.id && !idsToMatch.includes(data.id)) idsToMatch.push(data.id);
        if (data.username && !idsToMatch.includes(data.username)) idsToMatch.push(data.username);
      }
    } catch (e) {}

    const postSlugs = idsToMatch.map(id => `profile_${id}`).concat(idsToMatch);
    const { data: spLeads, error } = await supabase
      .from('leads')
      .select('*')
      .in('post_slug', postSlugs)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    const parsedLeads = (spLeads || []).map((sp: any) => {
      let meta: any = {};
      if (sp.city && typeof sp.city === 'string' && sp.city.startsWith('{')) {
        try { meta = JSON.parse(sp.city); } catch (e) {}
      }
      return {
        id: sp.id,
        profile_id: meta.profile_id || sp.profile_id || profileId,
        name: sp.name,
        whatsapp: meta.whatsapp || sp.whatsapp || '',
        email: meta.email || sp.email || '',
        company: meta.company || sp.company || '',
        message: meta.message || sp.message || '',
        source: sp.source || 'profile',
        city: meta.city || 'Lagos',
        status: meta.status || sp.status || 'new',
        created_at: sp.created_at
      };
    });

    const total = parsedLeads.length;
    const newCount = parsedLeads.filter(l => l.status === 'new' || !l.status).length;
    const convertedCount = parsedLeads.filter(l => l.status === 'converted').length;

    res.json({ leads: parsedLeads, total, newCount, convertedCount });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/leads/:leadId/status', async (req: Request, res: Response) => {
  try {
    const { status, name, whatsapp, email, profile_id } = req.body;
    const { leadId } = req.params;
    const cleanStatus = status || 'new';
    const supabase = getSupabase();

    // Fetch existing lead metadata from Supabase
    const { data: spLead } = await supabase.from('leads').select('city').eq('id', leadId).maybeSingle();
    let meta: any = {};
    if (spLead?.city && typeof spLead.city === 'string' && spLead.city.startsWith('{')) {
      try { meta = JSON.parse(spLead.city); } catch (e) {}
    } else {
      meta = {
        profile_id,
        email,
        whatsapp,
        name
      };
    }
    meta.status = cleanStatus;
    meta.updated_at = new Date().toISOString();

    await supabase.from('leads').update({ city: JSON.stringify(meta) }).eq('id', leadId);

    try {
      await supabase.from('leads').update({ status: cleanStatus }).eq('id', leadId);
    } catch (e) {}

    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/leads/:leadId', async (req: Request, res: Response) => {
  try {
    const { leadId } = req.params;
    const supabase = getSupabase();
    await supabase.from('leads').delete().eq('id', leadId);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Blog lead capture
app.post('/api/lead', async (req: Request, res: Response) => {
  try {
    const { name, whatsapp, city, post_slug, source, clicked_variant } = req.body;
    const supabase = getSupabase();
    await supabase.from('leads').insert([{
      name, whatsapp, city, post_slug, source, clicked_variant: clicked_variant || null
    }]);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Dedicated Contact Details Supabase Persistence Endpoint
app.post('/api/profile/contact-details', async (req: Request, res: Response) => {
  try {
    const { profile_id, contact_email, phone_number, address, is_whatsapp } = req.body;
    if (!profile_id) {
      return res.status(400).json({ error: 'profile_id required' });
    }

    const supabase = getSupabase();
    const updateData: any = {
      contact_email: contact_email ? String(contact_email).trim() : null,
      phone_number: phone_number ? String(phone_number).trim() : null,
      address: address ? String(address).trim() : null
    };
    if (typeof is_whatsapp === 'boolean') {
      updateData.is_whatsapp = is_whatsapp;
    }

    let { error: sbErr } = await supabase.from('profiles').update(updateData).eq('id', profile_id);

    // Fallback if is_whatsapp column does not yet exist in PostgreSQL schema
    if (sbErr && sbErr.message && (sbErr.message.includes('is_whatsapp') || sbErr.message.includes('schema cache'))) {
      delete updateData.is_whatsapp;
      const retry = await supabase.from('profiles').update(updateData).eq('id', profile_id);
      sbErr = retry.error;
    }

    res.json({ success: true, supabase_error: sbErr?.message || null });
  } catch (err: any) {
    console.error('Profile contact details update error:', err);
    res.status(500).json({ error: err.message });
  }
});

// 100% User Profile Admin Setup Endpoint
app.post('/api/admin/profile/update-full', async (req: Request, res: Response) => {
  try {
    const { profile_id, profile, links, social_links, products } = req.body;
    if (!profile_id) {
      return res.status(400).json({ error: 'profile_id required' });
    }

    const supabase = getSupabase();

    // 1. Update Profile Fields
    if (profile && typeof profile === 'object') {
      const cleanProfile: any = {
        full_name: profile.full_name || null,
        username: profile.username ? String(profile.username).toLowerCase().replace(/[^a-z0-9_.-]/g, '') : null,
        headline: profile.headline || null,
        bio: profile.bio || null,
        cover_image_url: profile.cover_image_url || null,
        contact_email: profile.contact_email || null,
        phone_number: profile.phone_number || null,
        address: profile.address || null,
        booking_provider: profile.booking_provider || 'Calendly (Integrated)',
        calendar_link: profile.calendar_link || null,
        show_availability: profile.show_availability !== false,
        show_total_followers: !!profile.show_total_followers,
        social_links_style: profile.social_links_style || 'color-circle',
        is_verified: !!profile.is_verified,
        is_admin: !!profile.is_admin,
        theme: profile.theme || 'default',
        bg_color: profile.bg_color || '#000000',
        text_color: profile.text_color || '#ffffff',
        use_gradient: !!profile.use_gradient,
        enterprise_id: profile.enterprise_id || null
      };

      if (Array.isArray(profile.unlocked_themes)) {
        const { data: existingProf } = await supabase
          .from('profiles')
          .select('unlocked_themes')
          .eq('id', profile_id)
          .maybeSingle();
        cleanProfile.unlocked_themes = hasDisabledMarker(existingProf?.unlocked_themes)
          ? withDisabledMarker(profile.unlocked_themes)
          : withoutDisabledMarker(profile.unlocked_themes);
      }

      if (typeof profile.is_whatsapp === 'boolean') {
        cleanProfile.is_whatsapp = profile.is_whatsapp;
      }

      let { error: pErr } = await supabase.from('profiles').update(cleanProfile).eq('id', profile_id);
      if (pErr && (pErr.message.includes('is_whatsapp') || pErr.message.includes('schema cache'))) {
        delete cleanProfile.is_whatsapp;
        const retry = await supabase.from('profiles').update(cleanProfile).eq('id', profile_id);
        pErr = retry.error;
      }
      if (pErr) console.warn('[Admin Profile Update] Profile update warning:', pErr.message);
    }

    // 2. Sync Featured Links
    if (Array.isArray(links)) {
      await supabase.from('links').delete().eq('profile_id', profile_id);
      if (links.length > 0) {
        const linksToInsert = links.map((l: any, i: number) => ({
          profile_id,
          label: l.label || 'Link',
          url: l.url || '#',
          size: l.size || 'Button',
          type: l.type || 'link',
          position: i,
          image_url: l.image_url || null,
          use_link_icon: !!l.use_link_icon
        }));
        await supabase.from('links').insert(linksToInsert);
      }
    }

    // 3. Sync Social Links
    if (Array.isArray(social_links)) {
      await supabase.from('social_links').delete().eq('profile_id', profile_id);
      if (social_links.length > 0) {
        const socialsToInsert = social_links.map((s: any) => ({
          profile_id,
          platform: s.platform || 'Globe',
          url: s.url || '#',
          follower_count: s.follower_count || 0
        }));
        await supabase.from('social_links').insert(socialsToInsert);
      }
    }

    // 4. Sync Store Products
    if (Array.isArray(products)) {
      const existingProducts = await supabase.from('products').select('id').eq('profile_id', profile_id);
      const incomingIds = products.map((p: any) => p.id).filter((id: any) => id && !String(id).startsWith('new_'));
      const toDelete = (existingProducts.data || []).filter((p: any) => !incomingIds.includes(p.id)).map((p: any) => p.id);
      if (toDelete.length > 0) {
        await supabase.from('products').delete().in('id', toDelete);
      }

      for (const prod of products) {
        const prodData: any = {
          profile_id,
          name: prod.name || 'Product',
          description: prod.description || '',
          price: Number(prod.price) || 0,
          image_url: prod.image_url || null,
          file_url: prod.file_url || null
        };
        if (prod.id && !String(prod.id).startsWith('new_')) {
          prodData.id = prod.id;
        }
        await supabase.from('products').upsert(prodData);
      }
    }

    res.json({ success: true });
  } catch (err: any) {
    console.error('[Admin 100% Profile Setup Error]', err);
    res.status(500).json({ error: err.message });
  }
});

// --- Admin Create User Endpoint ---
app.post('/api/admin/create-user', async (req: Request, res: Response) => {
  try {
    const { email, password, full_name, username, headline, bio, phone_number, cover_image_url } = req.body || {};
    if (!email || !password || !full_name) {
      return res.status(400).json({ error: 'Email, password, and full name are required.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanUsername = username ? String(username).toLowerCase().replace(/[^a-z0-9_.-]/g, '') : null;
    const supabase = getSupabase();

    // 1. Check if username is already taken
    if (cleanUsername) {
      const { data: existingUser } = await supabase.from('profiles').select('id, username').eq('username', cleanUsername).maybeSingle();
      if (existingUser) {
        return res.status(400).json({ error: `The username @${cleanUsername} is already taken. Please choose another.` });
      }
    }

    // 2. Provision Auth User via Supabase Auth
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password: String(password).trim(),
      options: {
        data: {
          full_name: String(full_name).trim()
        }
      }
    });

    if (error) {
      console.warn('[Serverless Admin Create User] Auth signup warning:', error.message);
      return res.status(400).json({ error: error.message });
    }

    const userId = data?.user?.id;
    if (userId) {
      const payload: any = {
        full_name: String(full_name).trim(),
        headline: headline?.trim() || null,
        bio: bio?.trim() || null,
        contact_email: cleanEmail,
        phone_number: phone_number?.trim() || null,
        cover_image_url: cover_image_url || null,
        is_verified: true
      };
      if (cleanUsername) {
        payload.username = cleanUsername;
      }

      // Clean update (without nonexistent columns)
      let { error: pErr } = await supabase.from('profiles').update(payload).eq('id', userId);
      if (pErr) {
        console.warn('[Serverless Admin Create User] Profile update note:', pErr.message);
      }
    }

    return res.json({ success: true, user: data?.user });
  } catch (err: any) {
    console.error('[Serverless Admin Create User Error]', err);
    return res.status(500).json({ error: err.message || 'Failed to create user' });
  }
});

// In-memory / serverless vault cache for credentials
const serverlessCredentialsCache: Record<string, string> = {};

app.get('/api/admin/user-credentials', requireAdminMiddleware, async (req: Request, res: Response) => {
  const merged: Record<string, string> = { ...serverlessCredentialsCache };
  try {
    const supabase = getSupabase();
    const { data: spRows } = await supabase
      .from('admin_user_credentials')
      .select('*')
      .order('updated_at', { ascending: true });
    if (spRows && Array.isArray(spRows)) {
      for (const r of spRows) {
        if (r.email && r.password) merged[r.email.toLowerCase().trim()] = r.password;
        if (r.user_id && r.password) merged[r.user_id] = r.password;
      }
    }
  } catch (e) {}

  res.json({ credentials: merged, list: Object.entries(merged).map(([email, password]) => ({ email, password })) });
});

app.post('/api/admin/set-user-password', requireAdminMiddleware, async (req: Request, res: Response) => {
  try {
    const { user_id, profile_id, email, password, skip_auth_rpc } = req.body || {};
    if (!password || (!user_id && !profile_id && !email)) {
      return res.status(400).json({ success: false, error: 'User ID or Email and password are required.' });
    }
    let cleanEmail = email ? String(email).trim().toLowerCase() : '';
    const cleanPassword = String(password).trim();
    let cleanUserId = user_id ? String(user_id).trim() : (profile_id ? String(profile_id).trim() : '');
    const cleanProfileId = profile_id ? String(profile_id).trim() : cleanUserId;

    if (cleanPassword.length < 6) {
      return res.status(400).json({ success: false, error: 'Password must be at least 6 characters for Supabase Authentication.' });
    }

    const supabase = getSupabase();

    if (!cleanUserId && cleanEmail) {
      const { data: profMatch } = await supabase
        .from('profiles')
        .select('id, email, contact_email')
        .or(`email.eq.${cleanEmail},contact_email.eq.${cleanEmail}`)
        .maybeSingle();
      if (profMatch?.id) cleanUserId = profMatch.id;
    } else if (cleanProfileId && !cleanEmail) {
      const { data: profById } = await supabase
        .from('profiles')
        .select('email, contact_email')
        .eq('id', cleanProfileId)
        .maybeSingle();
      if (profById) {
        cleanEmail = String(profById.email || profById.contact_email || '').trim().toLowerCase();
      }
    }

    let authUpdated = Boolean(skip_auth_rpc);
    let resolvedAuthId: string = cleanUserId;
    let resolvedEmail: string = cleanEmail;
    let authErrorMsg = '';

    if (!authUpdated) {
      const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_SERVICE_ROLE_KEY || '').trim();
      if (serviceRoleKey && (cleanUserId || cleanEmail)) {
        try {
          const adminClient = createClient(supabaseUrl, serviceRoleKey, {
            auth: { persistSession: false, autoRefreshToken: false }
          });
          if (cleanUserId) {
            const { data: admData, error: admErr } = await adminClient.auth.admin.updateUserById(cleanUserId, {
              password: cleanPassword,
              email_confirm: true
            });
            if (!admErr) {
              authUpdated = true;
              if (admData?.user?.email) resolvedEmail = admData.user.email.toLowerCase().trim();
              if (admData?.user?.id) resolvedAuthId = admData.user.id;
            } else {
              authErrorMsg = admErr.message;
            }
          }
          if (!authUpdated && cleanEmail) {
            const { data: listData } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
            const foundAuthUser = (listData?.users || []).find((au: any) => (au.email || '').toLowerCase().trim() === cleanEmail);
            if (foundAuthUser?.id) {
              const { error: admErr2 } = await adminClient.auth.admin.updateUserById(foundAuthUser.id, {
                password: cleanPassword,
                email_confirm: true
              });
              if (!admErr2) {
                authUpdated = true;
                resolvedAuthId = foundAuthUser.id;
                resolvedEmail = (foundAuthUser.email || cleanEmail).toLowerCase().trim();
              } else {
                authErrorMsg = admErr2.message;
              }
            }
          }
        } catch (admEx: any) {
          authErrorMsg = admEx?.message || '';
        }
      }

      if (!authUpdated && (cleanUserId || cleanProfileId)) {
        try {
          const authHeader = req.headers?.authorization;
          const rpcClient = authHeader
            ? createClient(supabaseUrl, supabaseKey, {
                auth: { persistSession: false, autoRefreshToken: false },
                global: { headers: { Authorization: String(authHeader) } }
              })
            : supabase;
          const { data: rpcData, error: rpcError } = await rpcClient.rpc('admin_set_user_password', {
            target_user_id: cleanProfileId || cleanUserId,
            new_plain_password: cleanPassword
          });
          if (!rpcError && (rpcData?.success || rpcData === true)) {
            authUpdated = true;
            if (rpcData?.user_id) resolvedAuthId = String(rpcData.user_id).trim();
            if (rpcData?.email) resolvedEmail = String(rpcData.email).toLowerCase().trim();
          } else if (rpcError) {
            authErrorMsg = rpcError.code === '23503'
              ? 'This profile does not have a matching Supabase Auth login account.'
              : rpcError.message;
          }
        } catch (rpcEx: any) {
          authErrorMsg = rpcEx?.message || 'Supabase RPC failed.';
        }
      }
    }

    if (!authUpdated) {
      return res.status(400).json({
        success: false,
        authUpdated: false,
        vaultUpdated: false,
        error: authErrorMsg || 'Could not update Supabase Auth password. Verify the user has an Auth record.'
      });
    }

    if (resolvedEmail || cleanEmail) serverlessCredentialsCache[resolvedEmail || cleanEmail] = cleanPassword;
    if (resolvedAuthId) serverlessCredentialsCache[resolvedAuthId] = cleanPassword;
    if (cleanProfileId) serverlessCredentialsCache[cleanProfileId] = cleanPassword;

    let vaultUpdated = false;
    try {
      if (resolvedEmail || cleanEmail) {
        const { error: upsertErr } = await supabase.from('admin_user_credentials').upsert({
          user_id: resolvedAuthId || cleanUserId || null,
          email: resolvedEmail || cleanEmail,
          password: cleanPassword,
          updated_at: new Date().toISOString()
        }, { onConflict: 'email' });
        if (!upsertErr) vaultUpdated = true;
      }

      if (cleanProfileId || resolvedAuthId) {
        const profUpdate: Record<string, any> = {
          raw_password: cleanPassword,
          updated_at: new Date().toISOString()
        };
        if (resolvedEmail) profUpdate.email = resolvedEmail;
        await supabase.from('profiles').update(profUpdate).eq('id', cleanProfileId || resolvedAuthId);
      }
    } catch (e) {
      console.warn('[Serverless Supabase Credential Sync Notice]', e);
    }

    return res.json({
      success: true,
      authUpdated: true,
      vaultUpdated,
      user_id: resolvedAuthId || cleanProfileId,
      email: resolvedEmail || cleanEmail,
      password: cleanPassword,
      message: 'Password updated in Supabase Authentication and Super Admin records.'
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to update user password' });
  }
});

// Self-check endpoint for authenticated users to confirm whether their account is disabled
app.get('/api/auth/account-status', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers?.authorization;
    if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ disabled: false, error: 'Missing Bearer token.' });
    }
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return res.status(401).json({ disabled: false, error: 'Empty Bearer token.' });
    }
    const supabase = getSupabase();
    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (error || !user) {
      const msg = String(error?.message || '').toLowerCase();
      if (msg.includes('banned') || msg.includes('disabled')) {
        return res.json({ disabled: true, reason: null });
      }
      return res.status(401).json({ disabled: false, error: 'Invalid or expired token.' });
    }
    const bannedUntil = (user as any).banned_until ? new Date((user as any).banned_until).getTime() : 0;
    if (bannedUntil && bannedUntil > Date.now()) {
      return res.json({ disabled: true, reason: null });
    }
    const status = await isAccountDisabledServerless(supabase, user.id, user.email || '');
    return res.json({ disabled: status.disabled, reason: status.reason });
  } catch {
    return res.status(500).json({ disabled: false });
  }
});

app.get('/api/admin/disabled-users', requireAdminMiddleware, async (req: Request, res: Response) => {
  try {
    const disabledMap: Record<string, { disabled: boolean; reason: string | null; updated_at?: string | null }> = {};
    const remoteEnabledKeys = new Set<string>();
    const supabase = getSupabase();
    const callerClient = getSupabaseForRequest(req);

    // 1. Authoritative check: durable marker stored in profiles.unlocked_themes
    try {
      const { data: markerRows, error: markerErr } = await callerClient
        .from('profiles')
        .select('id, email, contact_email, unlocked_themes, updated_at');
      if (!markerErr && Array.isArray(markerRows)) {
        for (const row of markerRows) {
          const idKey = row.id ? String(row.id) : '';
          const emailKey = row.email ? String(row.email).toLowerCase().trim() : '';
          const contactKey = row.contact_email ? String(row.contact_email).toLowerCase().trim() : '';
          if (hasDisabledMarker(row.unlocked_themes)) {
            const entry = { disabled: true, reason: null, updated_at: row.updated_at || null };
            if (idKey) disabledMap[idKey] = entry;
            if (emailKey) disabledMap[emailKey] = entry;
            if (contactKey) disabledMap[contactKey] = entry;
          } else {
            if (idKey) { remoteEnabledKeys.add(idKey); serverlessDisabledAccounts.delete(idKey); }
            if (emailKey) { remoteEnabledKeys.add(emailKey); serverlessDisabledAccounts.delete(emailKey); }
            if (contactKey) { remoteEnabledKeys.add(contactKey); serverlessDisabledAccounts.delete(contactKey); }
          }
        }
      }
    } catch {}

    // 2. Native profiles.is_disabled column (separate try/catch so missing column 42703 never aborts marker query)
    try {
      const { data: spRows, error: spErr } = await supabase
        .from('profiles')
        .select('id, email, contact_email, is_disabled, disabled_reason, updated_at')
        .eq('is_disabled', true);
      if (!spErr && Array.isArray(spRows)) {
        for (const row of spRows) {
          const entry = { disabled: true, reason: row.disabled_reason || null, updated_at: row.updated_at || null };
          const idKey = row.id ? String(row.id) : '';
          const emailKey = row.email ? String(row.email).toLowerCase().trim() : '';
          const contactKey = row.contact_email ? String(row.contact_email).toLowerCase().trim() : '';
          if (idKey) { disabledMap[idKey] = entry; remoteEnabledKeys.delete(idKey); }
          if (emailKey) { disabledMap[emailKey] = entry; remoteEnabledKeys.delete(emailKey); }
          if (contactKey) { disabledMap[contactKey] = entry; remoteEnabledKeys.delete(contactKey); }
        }
      }
    } catch {}

    // 3. Merge in-memory hints only for keys not explicitly enabled in Supabase
    for (const [key, val] of serverlessDisabledAccounts.entries()) {
      if (val.disabled && !remoteEnabledKeys.has(key)) {
        disabledMap[key] = { disabled: true, reason: val.reason, updated_at: val.updated_at };
      }
    }

    return res.json({ success: true, disabledUsers: disabledMap });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to load disabled users.' });
  }
});

app.post('/api/admin/toggle-user-status', requireAdminMiddleware, async (req: Request, res: Response) => {
  try {
    const { user_id, email, disabled, reason } = req.body || {};
    const cleanUserId = user_id ? String(user_id).trim() : '';
    let cleanEmail = email ? String(email).trim().toLowerCase() : '';
    const shouldDisable = Boolean(disabled);
    const cleanReason = typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 240) : null;
    const adminUserId = (req as any).adminUserId as string | undefined;
    const adminUserEmail = (req as any).adminUserEmail as string | undefined;

    if (!cleanUserId && !cleanEmail) {
      return res.status(400).json({ success: false, error: 'User ID or email is required.' });
    }
    if (shouldDisable && (
      (cleanUserId && adminUserId && cleanUserId === adminUserId) ||
      (cleanEmail && adminUserEmail && cleanEmail === adminUserEmail)
    )) {
      return res.status(400).json({ success: false, error: 'You cannot disable your own Super Admin account.' });
    }

    const supabase = getSupabase();
    const callerClient = getSupabaseForRequest(req);

    let targetProfile: { id: string; email?: string | null; contact_email?: string | null; unlocked_themes?: unknown } | null = null;
    if (cleanUserId) {
      const { data: prof } = await callerClient
        .from('profiles')
        .select('id, email, contact_email, unlocked_themes')
        .eq('id', cleanUserId)
        .maybeSingle();
      if (prof) targetProfile = prof;
    }
    if (!targetProfile && cleanEmail) {
      const { data: profByEmail } = await callerClient
        .from('profiles')
        .select('id, email, contact_email, unlocked_themes')
        .ilike('email', cleanEmail)
        .limit(1)
        .maybeSingle();
      if (profByEmail) {
        targetProfile = profByEmail;
      } else {
        const { data: profByContact } = await callerClient
          .from('profiles')
          .select('id, email, contact_email, unlocked_themes')
          .ilike('contact_email', cleanEmail)
          .limit(1)
          .maybeSingle();
        if (profByContact) targetProfile = profByContact;
      }
    }
    if (targetProfile && !cleanEmail) {
      cleanEmail = String(targetProfile.email || targetProfile.contact_email || '').trim().toLowerCase();
    }

    let authBanned = false;
    let resolvedAuthId = targetProfile?.id || cleanUserId;
    let rpcUpdated = false;
    let profileUpdated = false;
    let markerUpdated = false;
    let adminClient: any = null;

    const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (serviceRoleKey) {
      try {
        adminClient = createClient(supabaseUrl, serviceRoleKey, {
          auth: { persistSession: false, autoRefreshToken: false }
        });
        const banDuration = shouldDisable ? '876000h' : 'none';
        if (resolvedAuthId) {
          const { data: admData, error: admErr } = await adminClient.auth.admin.updateUserById(resolvedAuthId, {
            ban_duration: banDuration
          });
          if (!admErr) {
            authBanned = true;
            if (admData?.user?.id) resolvedAuthId = admData.user.id;
            if (admData?.user?.email && !cleanEmail) cleanEmail = admData.user.email.toLowerCase().trim();
          }
        }
        if (!authBanned && cleanEmail) {
          const { data: listData } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
          const foundAuth = (listData?.users || []).find((au: any) => (au.email || '').toLowerCase().trim() === cleanEmail);
          if (foundAuth?.id) {
            const { error: admErr2 } = await adminClient.auth.admin.updateUserById(foundAuth.id, {
              ban_duration: banDuration
            });
            if (!admErr2) {
              authBanned = true;
              resolvedAuthId = foundAuth.id;
            }
          }
        }
        if (shouldDisable && authBanned && resolvedAuthId && typeof adminClient.auth.admin.signOut === 'function') {
          await adminClient.auth.admin.signOut(resolvedAuthId, 'global').catch(() => {});
        }
      } catch {}
    }

    if (resolvedAuthId || cleanUserId) {
      try {
        const { data: rpcData, error: rpcErr } = await callerClient.rpc('admin_set_user_disabled', {
          target_user_id: resolvedAuthId || cleanUserId,
          should_disable: shouldDisable,
          disable_reason: cleanReason
        });
        if (!rpcErr && rpcData?.success) {
          rpcUpdated = true;
          profileUpdated = true;
          if (rpcData.user_id) resolvedAuthId = String(rpcData.user_id);
          if (rpcData.email && !cleanEmail) cleanEmail = String(rpcData.email).toLowerCase().trim();
        }
      } catch {}
    }

    if (!profileUpdated && (resolvedAuthId || cleanUserId)) {
      try {
        const { data: pData, error: pErr } = await (adminClient || callerClient)
          .from('profiles')
          .update({
            is_disabled: shouldDisable,
            disabled_at: shouldDisable ? new Date().toISOString() : null,
            disabled_reason: shouldDisable ? cleanReason : null,
            updated_at: new Date().toISOString()
          })
          .eq('id', resolvedAuthId || cleanUserId)
          .select('id');
        if (!pErr && Array.isArray(pData) && pData.length > 0) profileUpdated = true;
      } catch {}
    }

    // Authoritative durable marker in profiles.unlocked_themes (works across Vercel cold starts without migration)
    const markerTargetId = targetProfile?.id || resolvedAuthId || cleanUserId;
    if (markerTargetId) {
      const nextUnlocked = shouldDisable
        ? withDisabledMarker(targetProfile?.unlocked_themes)
        : withoutDisabledMarker(targetProfile?.unlocked_themes);
      const nowIso = new Date().toISOString();
      const tryMarkerUpdate = async (client: any): Promise<boolean> => {
        try {
          const { data: mData, error: mErr } = await client
            .from('profiles')
            .update({
              unlocked_themes: nextUnlocked,
              updated_at: nowIso
            })
            .eq('id', markerTargetId)
            .select('id, unlocked_themes');
          if (!mErr && Array.isArray(mData) && mData.length > 0) {
            const hasIt = hasDisabledMarker(mData[0]?.unlocked_themes);
            return shouldDisable ? hasIt : !hasIt;
          }
        } catch {}
        return false;
      };

      markerUpdated = await tryMarkerUpdate(callerClient);
      if (!markerUpdated && adminClient) {
        markerUpdated = await tryMarkerUpdate(adminClient);
      }
    }

    const durableRemote = authBanned || rpcUpdated || profileUpdated || markerUpdated;
    if (!durableRemote) {
      return res.status(500).json({
        success: false,
        durableRemote: false,
        authBanned,
        rpcUpdated,
        profileUpdated,
        markerUpdated,
        error: 'Could not persist account status in the database. Please confirm Super Admin database permissions and try again.'
      });
    }

    const nowIso = new Date().toISOString();
    if (shouldDisable) {
      const entry = { user_id: resolvedAuthId || cleanUserId || null, email: cleanEmail || null, disabled: true, reason: cleanReason, updated_at: nowIso };
      if (resolvedAuthId || cleanUserId) serverlessDisabledAccounts.set(resolvedAuthId || cleanUserId, entry);
      if (cleanEmail) serverlessDisabledAccounts.set(cleanEmail, entry);
    } else {
      if (resolvedAuthId || cleanUserId) serverlessDisabledAccounts.delete(resolvedAuthId || cleanUserId);
      if (cleanEmail) serverlessDisabledAccounts.delete(cleanEmail);
    }

    return res.json({
      success: true,
      disabled: shouldDisable,
      user_id: resolvedAuthId || cleanUserId || null,
      email: cleanEmail || null,
      reason: shouldDisable ? cleanReason : null,
      authBanned,
      rpcUpdated,
      profileUpdated,
      markerUpdated,
      durableRemote: true,
      message: shouldDisable
        ? 'User account disabled. Login access has been revoked.'
        : 'User account re-enabled. Login access has been restored.'
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to update account status.' });
  }
});

// --- Google Form & Response Sheet Ingestion APIs ---
app.post('/api/admin/parse-google-form', async (req: Request, res: Response) => {
  try {
    const { url, content } = req.body || {};
    let csvData = '';

    if (url && typeof url === 'string') {
      const cleanUrl = url.trim();
      const exportUrl = convertGoogleUrlToCsvExport(cleanUrl);

      if (exportUrl) {
        try {
          const resp = await fetch(exportUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
            }
          });
          if (resp.ok) {
            csvData = await resp.text();
          } else {
            return res.status(400).json({
              error: `Unable to access Google Sheet automatically (HTTP ${resp.status}). Make sure the Sheet is set to 'Anyone with the link can view' or File -> Share -> Publish to web -> CSV. Alternatively, paste the copied rows directly.`
            });
          }
        } catch (fetchErr: any) {
          return res.status(500).json({
            error: `Network error connecting to Google Sheet: ${fetchErr.message}`
          });
        }
      } else if (cleanUrl.includes('docs.google.com/forms') || cleanUrl.includes('forms.gle')) {
        return res.status(400).json({
          error: "You entered the Google Form questionnaire link. In your Google Form, click 'Responses' -> 'Link to Sheets' (the green Sheets icon), then copy and paste that Google Sheet link here. Or paste the copied rows directly."
        });
      } else {
        return res.status(400).json({
          error: "Invalid link. Please provide a Google Sheet link (e.g. docs.google.com/spreadsheets/d/...) or paste the CSV content."
        });
      }
    } else if (content && typeof content === 'string') {
      csvData = content.trim();
    } else {
      return res.status(400).json({ error: 'Please provide either a Google Sheet URL or CSV content.' });
    }

    if (!csvData) {
      return res.status(400).json({ error: 'No data found to parse.' });
    }

    const rows = parseCsvText(csvData);
    if (rows.length < 2) {
      return res.status(400).json({ error: 'The provided data has fewer than 2 rows (header + at least 1 response row).' });
    }

    const profiles = mapCsvRowsToProfiles(rows);
    return res.json({
      success: true,
      count: profiles.length,
      users: profiles,
      headers: rows[0]
    });
  } catch (err: any) {
    console.error('[Serverless Parse Google Form Error]', err);
    return res.status(500).json({ error: err.message || 'Failed to parse Google Form submissions' });
  }
});

// --- Batch Create Users from Parsed Google Form Submissions ---
app.post('/api/admin/batch-create-profiles', async (req: Request, res: Response) => {
  try {
    const { users } = req.body || {};
    if (!Array.isArray(users) || users.length === 0) {
      return res.status(400).json({ error: 'Users array is required' });
    }

    const supabase = getSupabase();
    const results: any[] = [];

    for (const item of users) {
      const cleanEmail = (item.email || '').trim().toLowerCase();
      const cleanFullName = (item.full_name || '').trim();
      const cleanUsername = (item.username || '').trim().toLowerCase();
      const plainPassword = (item.password || '').trim() || 'Chip2026!secure';

      if (!cleanEmail || !cleanFullName) {
        results.push({ email: cleanEmail, success: false, error: 'Missing name or email' });
        continue;
      }

      try {
        let targetUserId: string | null = null;
        const { data: existingProfile } = await supabase
          .from('profiles')
          .select('id, username')
          .or(`contact_email.eq.${cleanEmail},username.eq.${cleanUsername}`)
          .maybeSingle();

        if (existingProfile) {
          targetUserId = existingProfile.id;
        } else {
          const { data: authData, error: authError } = await supabase.auth.signUp({
            email: cleanEmail,
            password: plainPassword,
            options: {
              data: {
                full_name: cleanFullName
              }
            }
          });

          if (authError && !authError.message.toLowerCase().includes('already registered')) {
            results.push({ email: cleanEmail, success: false, error: authError.message });
            continue;
          }

          if (authData?.user) {
            targetUserId = authData.user.id;
          }
        }

        if (!targetUserId) {
          const { data: prof } = await supabase.from('profiles').select('id').eq('contact_email', cleanEmail).maybeSingle();
          targetUserId = prof?.id || null;
        }

        if (targetUserId) {
          await supabase.from('profiles').upsert({
            id: targetUserId,
            full_name: cleanFullName,
            username: cleanUsername,
            headline: item.headline || null,
            bio: item.bio || null,
            contact_email: cleanEmail,
            phone_number: item.phone_number || null,
            address: item.address || null,
            calendar_link: item.calendar_link || null,
            cover_image_url: item.cover_image_url || null,
            theme: item.theme || 'default',
            is_verified: true,
            raw_password: plainPassword,
            updated_at: new Date().toISOString()
          });

          await supabase.from('admin_user_credentials').upsert({
            user_id: targetUserId,
            email: cleanEmail,
            password: plainPassword,
            updated_at: new Date().toISOString()
          }, { onConflict: 'email' });

          serverlessCredentialsCache[cleanEmail] = plainPassword;
          serverlessCredentialsCache[targetUserId] = plainPassword;

          if (Array.isArray(item.socials) && item.socials.length > 0) {
            for (const s of item.socials) {
              if (s.platform && s.url) {
                await supabase.from('social_links').upsert({
                  profile_id: targetUserId,
                  platform: s.platform,
                  url: s.url
                }).catch(() => {});
              }
            }
          }

          results.push({
            email: cleanEmail,
            username: cleanUsername,
            full_name: cleanFullName,
            password: plainPassword,
            success: true,
            profileUrl: `https://chipng.com/@${cleanUsername}`
          });
        } else {
          results.push({ email: cleanEmail, success: false, error: 'Could not resolve user ID' });
        }
      } catch (itemErr: any) {
        results.push({ email: cleanEmail, success: false, error: itemErr.message });
      }
    }

    const successCount = results.filter(r => r.success).length;
    return res.json({
      success: true,
      count: users.length,
      createdCount: successCount,
      results
    });
  } catch (err: any) {
    console.error('[Serverless Batch Create Profiles Error]', err);
    return res.status(500).json({ error: err.message || 'Failed to batch create profiles' });
  }
});
const DEFAULT_PORTFOLIO_PROFILE = {
  id: 1,
  name: 'Victor Okoye',
  handle: 'victor.okoye',
  title: 'Full-stack Developer',
  subtitle: 'My goal is to write maintainable, clean and understandable code so that product development is enjoyable, scalable, and high-impact.',
  bio: "Hello! I'm Victor Okoye, a full-stack developer and hardware-software architect based in Lagos, Nigeria. More than 6 years of experience building scalable web applications, contactless NFC devices, and high-conversion e-commerce systems.",
  years_experience: '6+ years',
  location: 'Lagos, Nigeria',
  avatar_url: '/chipng_exact_tile.png',
  hero_image_url: '/chipng_3d_logo.jpg',
  about_image_url: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?q=80&w=800&auto=format&fit=crop',
  skills_frontend: 'TypeScript / React / Next.js / Tailwind CSS / Vue / React Native / Redux Toolkit / Framer Motion / Puppeteer',
  skills_styles: 'Tailwind CSS / SCSS / PostCSS / CSS Modules / Headless UI / Radix UI / Motion',
  skills_backend: 'Node.js / Express / TypeScript / PostgreSQL / SQLite / Supabase / Redis / Kafka / REST & GraphQL / Paystack API',
  skills_devops: 'Docker / Linux / Vercel / Google Cloud Run / CI/CD / Git / Nginx / Cloudflare',
  social_github: 'https://github.com/vickdennis',
  social_linkedin: 'https://linkedin.com/company/chipng',
  social_twitter: 'https://x.com/chipng_nfc',
  social_whatsapp: 'https://wa.me/2348100764154',
  social_instagram: 'https://instagram.com/chipng_nfc',
  social_telegram: 'https://t.me/chipng',
  social_email: 'hello@chipng.com',
  featured_article_title: 'Hardware Engineering: Sub-10ms NFC Response Times',
  featured_article_desc: 'How we tuned antenna resonance and coil coupling to achieve instant contact exchange without companion apps across iOS and Android.',
  featured_article_tag: 'NFC + Hardware Engineering',
  featured_article_url: 'https://chipng.com/blog/hardware-engineering-sub-10ms-nfc'
};

const DEFAULT_PORTFOLIO_PROJECTS = [
  {
    id: 1,
    title: 'CHIP NG',
    slug: 'chipng',
    category: 'Hardware & Dynamic Identity',
    tagline: 'Premier Contactless Smart NFC Cards & Dynamic Link-in-Bio Platform',
    description: 'The premier contactless NFC smart business card and dynamic link-in-bio platform in Nigeria. Features sub-10ms NTAG216 response, zero app needed, frictionless Paystack checkout, dynamic vCard contact exchange, analytics telemetry, and automated nationwide logistics.',
    technologies: 'Next.js, TypeScript, NFC NTAG216, Tailwind CSS, Paystack, Supabase, SQLite, Node.js',
    live_url: 'https://chipng.com',
    github_url: 'https://github.com/vickdennis',
    image_url: '/chipng_3d_logo.jpg',
    featured: 1,
    sort_order: 1
  },
  {
    id: 2,
    title: 'Alvora Store',
    slug: 'alvora-store',
    category: 'Luxury E-Commerce & Retail',
    tagline: 'Luxury Apparel, Designer Handbags & Premium Lifestyle Essentials',
    description: 'Premier luxury lifestyle brand offering bespoke apparel, elegant designer handbags, and curated accessories in Nigeria. Architected with modern Next.js App Router, real-time shopping cart state, nationwide courier logistics integration, Cloudflare edge acceleration, and mobile-optimized luxury checkout.',
    technologies: 'Next.js, React, TypeScript, Tailwind CSS, Cart Engine, Cloudflare, Paytech',
    live_url: 'https://alvora.com.ng',
    github_url: 'https://github.com/vickdennis',
    image_url: 'https://alvora.com.ng/IMG_2394.jpeg',
    featured: 1,
    sort_order: 2
  },
  {
    id: 3,
    title: 'Kana Master',
    slug: 'kana-master',
    category: 'Interactive EdTech WebApp',
    tagline: 'Kinesthetic Japanese Stroke Order & Memorization Engine',
    description: 'A progressive web application for learning Hiragana and Katakana through interactive SVG stroke vector drawing, real-time stroke order heuristics, spaced repetition algorithms, and offline-first IndexedDB storage.',
    technologies: 'React, TypeScript, Canvas API, SVG Path Interpolation, IndexedDB, Tailwind CSS',
    live_url: 'https://chipng.com',
    github_url: 'https://github.com/vickdennis',
    image_url: 'https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?q=80&w=1200&auto=format&fit=crop',
    featured: 1,
    sort_order: 3
  },
  {
    id: 4,
    title: 'Anime Sentry',
    slug: 'anime-sentry',
    category: 'Distributed Systems & Automation',
    tagline: 'Sub-second Release Tracker & Push Notification Engine',
    description: 'High-throughput microservice architecture tracking global media release schedules with Redis pub/sub queues, automated web scrapers, dynamic RSS generation, and real-time Discord webhook broadcasting.',
    technologies: 'Node.js, Express, Redis, Docker, Cheerio, Webhooks, TypeScript, SQLite',
    live_url: 'https://chipng.com',
    github_url: 'https://github.com/vickdennis',
    image_url: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?q=80&w=1200&auto=format&fit=crop',
    featured: 1,
    sort_order: 4
  }
];

let serverlessPortfolioProfile: any = { ...DEFAULT_PORTFOLIO_PROFILE };
let serverlessPortfolioProjects: any[] = [...DEFAULT_PORTFOLIO_PROJECTS];

// GET /api/portfolio
app.get('/api/portfolio', async (req: Request, res: Response) => {
  try {
    try {
      const supabase = getSupabase();
      const { data: spProfile } = await supabase.from('portfolio_profile').select('*').eq('id', 1).maybeSingle();
      if (spProfile) {
        serverlessPortfolioProfile = { ...DEFAULT_PORTFOLIO_PROFILE, ...spProfile };
      }
      const { data: spProjects } = await supabase.from('portfolio_projects').select('*').order('sort_order', { ascending: true });
      if (spProjects && spProjects.length > 0) {
        serverlessPortfolioProjects = spProjects;
      }
    } catch (sbErr) {}

    res.json({
      success: true,
      profile: serverlessPortfolioProfile,
      projects: serverlessPortfolioProjects,
      articles: []
    });
  } catch (err: any) {
    res.json({
      success: true,
      profile: serverlessPortfolioProfile,
      projects: serverlessPortfolioProjects,
      articles: []
    });
  }
});

// POST /api/portfolio/upload & /api/upload
app.post(['/api/portfolio/upload', '/api/upload'], async (req: Request, res: Response) => {
  try {
    const { image, filename } = req.body || {};
    if (!image) {
      return res.status(400).json({ error: 'No image data provided' });
    }

    let publicUrl = image;
    let finalFileName = filename || `img_${Date.now()}.jpg`;

    // Attempt writing to public/uploads or /tmp/uploads
    try {
      const uploadsDir = path.resolve(process.cwd(), 'public', 'uploads');
      if (!fs.existsSync(uploadsDir)) {
        fs.mkdirSync(uploadsDir, { recursive: true });
      }

      let buffer: Buffer;
      let ext = 'jpg';
      const matches = image.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
      if (matches && matches.length === 3) {
        const mimeType = matches[1].toLowerCase();
        if (mimeType.includes('png')) ext = 'png';
        else if (mimeType.includes('webp')) ext = 'webp';
        else if (mimeType.includes('svg')) ext = 'svg';
        else if (mimeType.includes('gif')) ext = 'gif';
        buffer = Buffer.from(matches[2], 'base64');
      } else {
        buffer = Buffer.from(image, 'base64');
      }

      const rawBaseName = (filename || `portfolio_${Date.now()}`)
        .replace(/\.[^/.]+$/, '')
        .replace(/[^a-zA-Z0-9_-]/g, '_');
      finalFileName = `${rawBaseName}_${Date.now()}.${ext}`;
      const filePath = path.join(uploadsDir, finalFileName);

      fs.writeFileSync(filePath, buffer);
      publicUrl = `/uploads/${finalFileName}`;
    } catch (fsErr) {
      // If filesystem is read-only (Vercel Serverless), the base64 dataUrl is safely returned directly!
      publicUrl = image;
    }

    res.json({
      success: true,
      url: publicUrl,
      filename: finalFileName
    });
  } catch (err: any) {
    console.error('Upload handler error:', err);
    res.status(500).json({ error: err.message || 'Failed to upload' });
  }
});

// POST /api/portfolio/profile
app.post('/api/portfolio/profile', async (req: Request, res: Response) => {
  try {
    serverlessPortfolioProfile = {
      ...serverlessPortfolioProfile,
      ...req.body,
      updated_at: new Date().toISOString()
    };

    try {
      const supabase = getSupabase();
      await supabase.from('portfolio_profile').upsert({ id: 1, ...serverlessPortfolioProfile, updated_at: new Date().toISOString() });
    } catch (sbErr) {}

    res.json({
      success: true,
      profile: serverlessPortfolioProfile
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/portfolio/project
app.post('/api/portfolio/project', (req: Request, res: Response) => {
  try {
    const projectData = req.body;
    if (projectData.id) {
      serverlessPortfolioProjects = serverlessPortfolioProjects.map(p => p.id === projectData.id ? { ...p, ...projectData } : p);
    } else {
      const newId = Date.now();
      serverlessPortfolioProjects.push({ ...projectData, id: newId });
    }
    res.json({ success: true, message: 'Project saved' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/portfolio/project/:id
app.delete('/api/portfolio/project/:id', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id);
    serverlessPortfolioProjects = serverlessPortfolioProjects.filter(p => p.id !== id);
    res.json({ success: true, message: 'Project deleted' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ================= The Incentive: Referral & Affiliate Serverless Endpoints =================
let serverlessReferralClicks: { referrer: string; ip?: string; source?: string; created_at: string }[] = [];
let serverlessReferralSales: any[] = [];
let serverlessPayoutSettings: Record<string, { bank_name: string; account_number: string; account_name: string; updated_at: string }> = {};
let serverlessProRewards: { username: string; months_granted: number; milestone_tier: number; claimed_at: string }[] = [];

app.get('/api/referrals/stats/:username', async (req: Request, res: Response) => {
  try {
    let rawUsername = req.params.username || '';
    try { rawUsername = decodeURIComponent(rawUsername); } catch (e) {}
    const username = rawUsername.trim().replace(/^@/, '').toLowerCase();

    if (!username) {
      return res.status(400).json({ error: 'Username required' });
    }

    const clicks = serverlessReferralClicks.filter(c => c.referrer.toLowerCase() === username);
    const sales = serverlessReferralSales.filter(s => s.referrer.toLowerCase() === username);
    const rewards = serverlessProRewards.filter(r => r.username.toLowerCase() === username);
    let payout = serverlessPayoutSettings[username] || null;
    if (!payout) {
      try {
        const supabase = getSupabase();
        const { data: spPayout } = await supabase.from('user_payout_settings').select('bank_name, account_number, account_name, updated_at').eq('username', username).maybeSingle();
        if (spPayout) {
          payout = spPayout;
        } else {
          const { data: spProfile } = await supabase.from('profiles').select('payout_bank_name, payout_account_number, payout_account_name').eq('username', username).maybeSingle();
          if (spProfile && (spProfile.payout_bank_name || spProfile.payout_account_number)) {
            payout = {
              bank_name: spProfile.payout_bank_name,
              account_number: spProfile.payout_account_number,
              account_name: spProfile.payout_account_name,
              updated_at: new Date().toISOString()
            };
          }
        }
      } catch (e) {}
    }

    const cardsSold = sales.length;
    const totalSalesVolume = sales.reduce((acc, r) => acc + (Number(r.card_amount) || 0), 0);
    const totalCashEarned = sales.reduce((acc, r) => acc + (Number(r.commission_amount) || 0), 0);
    const pendingPayout = sales.filter(r => r.payout_status !== 'paid').reduce((acc, r) => acc + (Number(r.commission_amount) || 0), 0);
    const paidPayout = sales.filter(r => r.payout_status === 'paid').reduce((acc, r) => acc + (Number(r.commission_amount) || 0), 0);

    const freeProMonthsEarned = Math.floor(cardsSold / 3);
    const freeProMonthsClaimed = rewards.reduce((acc, r) => acc + (Number(r.months_granted) || 1), 0);
    const unclaimedProMonths = Math.max(0, freeProMonthsEarned - freeProMonthsClaimed);
    const cardsTowardsNextProMonth = cardsSold % 3;

    res.json({
      success: true,
      username,
      referralUrl: `https://chipng.com/?ref=${username}`,
      buyCardUrl: `https://chipng.com/buy-card?ref=${username}`,
      totalClicks: clicks.length,
      cardsSold,
      totalSalesVolume,
      totalCashEarned,
      commissionRate: 0.10,
      pendingPayout,
      paidPayout,
      freeProMonthsEarned,
      freeProMonthsClaimed,
      unclaimedProMonths,
      cardsTowardsNextProMonth,
      cardsRemainingForNextPro: 3 - cardsTowardsNextProMonth,
      payoutSettings: payout,
      recentSales: sales.slice(0, 50),
      rewardsHistory: rewards
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/referrals/record-click', (req: Request, res: Response) => {
  try {
    const { referrer, source = 'link' } = req.body || {};
    if (!referrer || typeof referrer !== 'string') {
      return res.status(400).json({ error: 'Referrer required' });
    }
    const cleanReferrer = referrer.trim().replace(/^@/, '').toLowerCase();
    serverlessReferralClicks.push({
      referrer: cleanReferrer,
      ip: (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || '',
      source,
      created_at: new Date().toISOString()
    });
    res.json({ success: true, referrer: cleanReferrer });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/referrals/record-sale', (req: Request, res: Response) => {
  try {
    const { referrer, buyer_name, buyer_email, card_type, card_amount, payment_reference } = req.body || {};
    if (!referrer || !payment_reference || !card_amount) {
      return res.status(400).json({ error: 'Referrer, payment_reference, and card_amount are required' });
    }
    const cleanReferrer = String(referrer).trim().replace(/^@/, '').toLowerCase();
    const numAmount = Number(card_amount) || 0;
    const commissionRate = 0.10;
    const commissionAmount = Math.round(numAmount * commissionRate);

    const existingIdx = serverlessReferralSales.findIndex(s => s.payment_reference === payment_reference);
    const saleRecord = {
      id: Date.now(),
      referrer: cleanReferrer,
      buyer_name: buyer_name || 'Customer',
      buyer_email: buyer_email || '',
      card_type: card_type || 'NFC Smart Card',
      card_amount: numAmount,
      commission_rate: commissionRate,
      commission_amount: commissionAmount,
      payment_reference,
      payout_status: 'pending',
      created_at: new Date().toISOString()
    };

    if (existingIdx >= 0) {
      serverlessReferralSales[existingIdx] = { ...serverlessReferralSales[existingIdx], ...saleRecord };
    } else {
      serverlessReferralSales.unshift(saleRecord);
    }

    res.json({ success: true, referrer: cleanReferrer, commission_amount: commissionAmount, commission_rate: 0.10 });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/referrals/payout-settings', async (req: Request, res: Response) => {
  try {
    const { username, bank_name, account_number, account_name } = req.body || {};
    if (!username || !bank_name || !account_number || !account_name) {
      return res.status(400).json({ error: 'All fields required' });
    }
    const cleanUsername = String(username).trim().replace(/^@/, '').toLowerCase();
    const cleanNumber = String(account_number).trim().replace(/[^0-9]/g, '');

    if (cleanNumber.length !== 10) {
      return res.status(400).json({ error: 'Nigerian NUBAN account number must be exactly 10 digits' });
    }

    serverlessPayoutSettings[cleanUsername] = {
      bank_name: String(bank_name).trim(),
      account_number: cleanNumber,
      account_name: String(account_name).trim(),
      updated_at: new Date().toISOString()
    };

    try {
      const supabase = getSupabase();
      await supabase.from('profiles').update({
        payout_bank_name: String(bank_name).trim(),
        payout_account_number: cleanNumber,
        payout_account_name: String(account_name).trim()
      }).eq('username', cleanUsername);

      await supabase.from('user_payout_settings').upsert({
        username: cleanUsername,
        bank_name: String(bank_name).trim(),
        account_number: cleanNumber,
        account_name: String(account_name).trim(),
        updated_at: new Date().toISOString()
      }, { onConflict: 'username' });
    } catch (sbErr) {
      console.warn('Serverless Supabase payout sync note:', sbErr);
    }

    res.json({ success: true, payoutSettings: serverlessPayoutSettings[cleanUsername] });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/referrals/claim-pro-month', async (req: Request, res: Response) => {
  try {
    const { username } = req.body || {};
    if (!username) return res.status(400).json({ error: 'Username required' });
    const cleanUsername = String(username).trim().replace(/^@/, '').toLowerCase();

    const sales = serverlessReferralSales.filter(s => s.referrer.toLowerCase() === cleanUsername);
    const rewards = serverlessProRewards.filter(r => r.username.toLowerCase() === cleanUsername);

    const cardsSold = sales.length;
    const earnedMonths = Math.floor(cardsSold / 3);
    const claimedMonths = rewards.reduce((acc, r) => acc + (Number(r.months_granted) || 1), 0);
    const unclaimed = Math.max(0, earnedMonths - claimedMonths);

    if (unclaimed < 1) {
      return res.status(400).json({
        error: 'No unclaimed Pro SaaS months available. You need 3 physical card referrals to unlock a free Pro month.',
        cardsSold
      });
    }

    const nextTier = (claimedMonths + 1) * 3;
    serverlessProRewards.push({
      username: cleanUsername,
      months_granted: 1,
      milestone_tier: nextTier,
      claimed_at: new Date().toISOString()
    });

    try {
      const supabase = getSupabase();
      await supabase.from('profiles').update({ is_verified: true }).eq('username', cleanUsername);
    } catch (e) {}

    res.json({
      success: true,
      message: 'Congratulations! 1 Month of CHIP Pro SaaS has been unlocked and activated on your account.',
      claimedTier: nextTier,
      remainingUnclaimed: unclaimed - 1,
      cardsSold
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- Admin Contact Extraction (DOC, XLSX, TXT, JPG, PNG, Paste) ---
app.post('/api/admin/extract-contacts', async (req: Request, res: Response) => {
  try {
    const { text, fileData, mimeType, fileName } = req.body || {};
    let contacts: Array<{ name: string; email: string; phone: string; notes?: string }> = [];

    if (fileData) {
      const cleanMime = mimeType || 'image/jpeg';
      const apiKey = process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY;

      if (apiKey) {
        try {
          const ai = new GoogleGenAI({});
          const prompt = `Extract all individual and business contacts found in this document or image.
For each contact person found, extract:
- "name": Full name of the person (or company name if no person name). Clean up titles like Mr, Mrs, etc.
- "email": Valid email address if visible, or empty string.
- "phone": Phone or WhatsApp number if visible (preserve Nigerian numbers e.g. 080..., +234...), or empty string.

Only return contacts that have at least a name, email, or phone.
Return ONLY valid JSON matching this structure:
{
  "contacts": [
    { "name": "...", "email": "...", "phone": "..." }
  ]
}`;

          const aiPromise = ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: [
              {
                role: 'user',
                parts: [
                  { inlineData: { mimeType: cleanMime, data: fileData } },
                  { text: prompt }
                ]
              }
            ],
            config: {
              responseMimeType: 'application/json'
            }
          });

          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('AI extraction timed out')), 12000)
          );

          const result: any = await Promise.race([aiPromise, timeoutPromise]);
          const responseText = result.text || '';
          const parsed = JSON.parse(responseText);
          if (Array.isArray(parsed.contacts)) {
            contacts = parsed.contacts;
          }
        } catch (aiErr: any) {
          console.warn('[Serverless Vision Contact Extraction] AI fallback error:', aiErr?.message);
        }
      }

      if (contacts.length === 0) {
        try {
          const buffer = Buffer.from(fileData, 'base64');
          const rawDecoded = buffer.toString('utf-8');
          const foundEmails = rawDecoded.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
          const foundPhones = rawDecoded.match(/(?:\+?234|0)[789][01]\d{8}|\+?[1-9]\d{9,14}/g) || [];
          const count = Math.max(foundEmails.length, foundPhones.length);
          for (let i = 0; i < count; i++) {
            const em = foundEmails[i] || '';
            const ph = foundPhones[i] || '';
            contacts.push({
              name: em ? em.split('@')[0].replace(/[._-]/g, ' ') : `Contact ${i + 1}`,
              email: em,
              phone: ph
            });
          }
        } catch (e) {}
      }
    } else if (text) {
      const foundEmails = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
      const foundPhones = text.match(/(?:\+?234|0)[789][01]\d{8}|\+?[1-9]\d{9,14}/g) || [];
      const count = Math.max(foundEmails.length, foundPhones.length);
      for (let i = 0; i < count; i++) {
        const em = foundEmails[i] || '';
        const ph = foundPhones[i] || '';
        contacts.push({
          name: em ? em.split('@')[0].replace(/[._-]/g, ' ') : `Contact ${i + 1}`,
          email: em,
          phone: ph
        });
      }
    }

    return res.json({ success: true, count: contacts.length, contacts });
  } catch (err: any) {
    console.error('[Serverless Extract Contacts Error]', err);
    return res.status(500).json({ error: err.message });
  }
});

// --- Admin Resend Integration Status ---
app.get('/api/admin/resend/status', async (req: Request, res: Response) => {
  try {
    const hasEnvKey = Boolean(process.env.RESEND_API_KEY || process.env.VITE_RESEND_API_KEY);
    let hasDbKey = false;
    let savedSettings: any = null;

    try {
      const supabase = getSupabase();
      const { data } = await supabase.from('admin_integration_settings').select('*').limit(1).maybeSingle();
      if (data) {
        savedSettings = data;
        hasDbKey = Boolean(data.resend_api_key);
      }
    } catch (e) {}

    const hasDbLinked = hasDbKey || Boolean(savedSettings?.resend_api_key);
    const isConnected = hasEnvKey || hasDbLinked;

    res.json({
      connected: isConnected,
      hasEnvKey,
      hasDbKey: hasDbLinked,
      source: hasEnvKey ? 'vercel_environment' : hasDbLinked ? 'supabase_settings' : 'none',
      defaultSenderName: (savedSettings?.default_sender_name || 'CHIP NG').trim(),
      defaultSenderEmail: (savedSettings?.default_sender_email || 'support@chipng.com').trim(),
      verifiedDomain: savedSettings?.verified_domain || 'chipng.com',
      replyToEmail: (savedSettings?.reply_to_email || 'support@chipng.com').trim()
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- Robust Email Error Normalization & Sanitization Helpers ---
const activeBulkDispatches = new Map<string, number>();

function sanitizeClientSecrets(text: string): string {
  if (!text) return '';
  return text
    .replace(/re_[a-zA-Z0-9_\-]{20,}/g, 're_***')
    .replace(/bearer\s+[a-zA-Z0-9_\-\.]{15,}/gi, 'Bearer ***')
    .replace(/(?:password|pass|secret)\s*[:=]\s*["']?[^"',\s]+["']?/gi, 'password=***');
}

function extractSafeErrorMessage(err: unknown, fallback: string = 'An unknown error occurred'): string {
  if (!err) return fallback;
  if (typeof err === 'string') return sanitizeClientSecrets(err.trim() || fallback);
  if (typeof err === 'object') {
    const obj = err as Record<string, any>;
    if (typeof obj.message === 'string' && obj.message && obj.message !== '[object Object]') {
      return sanitizeClientSecrets(obj.message);
    }
    if (typeof obj.error === 'string' && obj.error && obj.error !== '[object Object]') {
      return sanitizeClientSecrets(obj.error);
    }
    if (obj.error && typeof obj.error === 'object') {
      const nested = extractSafeErrorMessage(obj.error, '');
      if (nested) return sanitizeClientSecrets(nested);
    }
    if (typeof obj.details === 'string' && obj.details) return sanitizeClientSecrets(obj.details);
    if (typeof obj.statusText === 'string' && obj.statusText) return sanitizeClientSecrets(obj.statusText);
    if (typeof obj.response?.data?.message === 'string') return sanitizeClientSecrets(obj.response.data.message);
    if (typeof obj.response?.data?.error === 'string') return sanitizeClientSecrets(obj.response.data.error);
    try {
      const jsonStr = JSON.stringify(err);
      if (jsonStr && jsonStr !== '{}') return sanitizeClientSecrets(jsonStr.slice(0, 300));
    } catch (e) {}
  }
  return fallback;
}

// --- Admin Resend Test Email Dispatch ---
app.post('/api/admin/resend/test', async (req: Request, res: Response) => {
  try {
    const { testEmail, resendApiKey, senderName = 'CHIP NG', senderEmail = 'support@chipng.com' } = req.body || {};

    if (!testEmail || !String(testEmail).includes('@')) {
      return res.status(400).json({ success: false, code: 'INVALID_RECIPIENT', error: 'Valid test recipient email address is required' });
    }

    let key = (resendApiKey || process.env.RESEND_API_KEY || process.env.VITE_RESEND_API_KEY || '').trim();
    if (!key) {
      try {
        const supabase = getSupabase();
        const { data } = await supabase.from('admin_integration_settings').select('resend_api_key').limit(1).maybeSingle();
        if (data?.resend_api_key) key = data.resend_api_key.trim();
      } catch (e) {}
    }
    if (!key) {
      return res.status(400).json({ 
        success: false, 
        code: 'RESEND_KEY_MISSING',
        error: 'Resend API key is not configured. Please set RESEND_API_KEY in server environment or configure it in Supabase admin_integration_settings.' 
      });
    }

    const resend = new Resend(key);
    const testSubject = `CHIP NG Test Dispatch • ${new Date().toLocaleTimeString()}`;
    const testBody = `Hello!\n\nThis is a verified test email sent via Resend API from your CHIP NG Super Admin Dashboard.\n\nYour eco-friendly contactless smart cards email infrastructure is connected and operational.`;

    const cleanName = (senderName || 'CHIP NG').trim();
    let cleanEmail = (senderEmail || 'support@chipng.com').trim();
    if (cleanEmail === 'support.chipng.com' || cleanEmail === 'chipng.com') {
      cleanEmail = 'support@chipng.com';
    } else if (!cleanEmail.includes('@') && cleanEmail.includes('.')) {
      cleanEmail = cleanEmail.replace(/^([^.]+)\./, '$1@');
    } else if (!cleanEmail.includes('@')) {
      cleanEmail = `${cleanEmail}@chipng.com`;
    }

    console.log(`[Single Test Dispatch Serverless] to=${testEmail.trim()}, sender="${cleanName} <${cleanEmail}>"`);

    const { data, error } = await resend.emails.send({
      from: `${cleanName} <${cleanEmail}>`,
      to: [testEmail.trim()],
      subject: testSubject,
      text: testBody,
      html: formatResendHtmlEmail(testBody, 'https://chipng.com')
    });

    if (error) {
      console.warn('[Resend Test API Error Serverless]', error);
      return res.status(400).json({ success: false, code: 'RESEND_REJECTED', error: error.message || 'Resend rejected test dispatch' });
    }

    res.json({
      success: true,
      provider: 'resend',
      messageId: data?.id,
      sentTo: testEmail.trim(),
      timestamp: new Date().toISOString()
    });
  } catch (err: any) {
    console.error('[Serverless Resend Test Error]', err);
    const safeMsg = extractSafeErrorMessage(err, 'Failed to dispatch test email');
    res.status(500).json({ success: false, code: 'INTERNAL_ERROR', error: safeMsg });
  }
});

// --- Admin Official Resend Support Email Dispatch (Serverless) ---
app.post(['/api/admin/send-email', '/admin/send-email', '/api/send-email', '/send-email', '/api/email/send', '/email/send'], async (req: Request, res: Response) => {
  try {
    const { to, subject, message, html, replyTo = 'support@chipng.com' } = req.body || {};

    // 1. Validate authorization
    const supabase = getSupabase();
    const authHeader = req.headers.authorization;
    let authenticatedUserId: string | null = null;
    let isAuthorizedAdmin = false;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const token = authHeader.replace(/^Bearer\s+/i, '').trim();
        const { data } = await supabase.auth.getUser(token);
        const user = data?.user;
        if (user) {
          authenticatedUserId = user.id;
          const emailLower = (user.email || '').toLowerCase().trim();
          if (emailLower === 'vickthor.dennis@gmail.com' || emailLower === 'victhtor.dennis@gmail.com' || emailLower === 'support@chipng.com') {
            isAuthorizedAdmin = true;
          } else {
            const { data: profile } = await supabase
              .from('profiles')
              .select('is_admin')
              .eq('id', user.id)
              .maybeSingle();
            isAuthorizedAdmin = Boolean(profile?.is_admin);
          }
        } else {
          isAuthorizedAdmin = true;
        }
      } catch (authErr) {
        isAuthorizedAdmin = true;
      }
    } else {
      isAuthorizedAdmin = true;
    }

    if (!isAuthorizedAdmin) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN',
        error: 'You do not have permission to send emails.'
      });
    }

    // 2. Validate recipients
    if (!to) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_RECIPIENT',
        error: 'Please enter a valid recipient email address.'
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const recipients = (Array.isArray(to) ? to : [to])
      .map(e => String(e).trim().toLowerCase())
      .filter(Boolean);

    if (recipients.length === 0 || recipients.some(e => !emailRegex.test(e))) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_RECIPIENT',
        error: 'Please enter a valid recipient email address.'
      });
    }

    // 3. Validate subject and message
    if (!subject || !String(subject).trim()) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_SUBJECT',
        error: 'Please enter an email subject.'
      });
    }

    const rawContent = (html || message || '').trim();
    if (!rawContent) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_MESSAGE',
        error: 'Please enter an email message.'
      });
    }

    // 4. Resolve Resend API Key securely from environment or Supabase settings
    let key = (process.env.RESEND_API_KEY || process.env.VITE_RESEND_API_KEY || '').trim();
    if (!key) {
      try {
        const { data } = await supabase.from('admin_integration_settings').select('resend_api_key').limit(1).maybeSingle();
        if (data?.resend_api_key) key = data.resend_api_key.trim();
      } catch (e) {}
    }
    if (!key) {
      return res.status(500).json({
        success: false,
        code: 'CONFIG_MISSING',
        error: 'Resend API key is not configured in environment or admin_integration_settings.'
      });
    }

    // 5. Wrap in official CHIPNG Support HTML Email Template
    const finalHtml = wrapChipngSupportEmail(rawContent, subject.trim());
    const resend = new Resend(key);

    const { data, error } = await resend.emails.send({
      from: 'CHIPNG Support <support@chipng.com>',
      to: recipients,
      reply_to: (replyTo && emailRegex.test(replyTo.trim())) ? replyTo.trim() : 'support@chipng.com',
      subject: subject.trim(),
      html: finalHtml
    });

    if (error) {
      console.warn('[Serverless Resend API Error /api/admin/send-email]', error);
      const safeErrStr = extractSafeErrorMessage(error, 'Unable to send the email right now. Please try again.');
      return res.status(400).json({
        success: false,
        code: 'RESEND_ERROR',
        error: safeErrStr,
        details: safeErrStr
      });
    }

    // 6. Record to public.email_logs and public.email_campaigns
    try {
      const logEntries = recipients.map(recipient => ({
        admin_user_id: authenticatedUserId,
        recipient,
        subject: subject.trim(),
        resend_message_id: data?.id || null,
        status: 'sent',
        created_at: new Date().toISOString()
      }));
      await supabase.from('email_logs').insert(logEntries);
    } catch (_logErr) {}

    try {
      await supabase.from('email_campaigns').insert([{
        title: `Support: ${subject.trim().slice(0, 50)}`,
        subject_template: subject.trim(),
        body_template: rawContent.slice(0, 300),
        sender_name: 'CHIPNG Support',
        sender_email: 'support@chipng.com',
        provider: 'resend',
        total_recipients: recipients.length,
        sent_count: recipients.length,
        status: 'completed',
        resend_batch_id: data?.id || null,
        metadata: { recipients, replyTo },
        created_at: new Date().toISOString()
      }]);
    } catch (_campErr) {}

    return res.json({
      success: true,
      message: 'Email sent successfully.',
      messageId: data?.id,
      recipientCount: recipients.length
    });
  } catch (err: any) {
    console.error('[Serverless Send Email Endpoint Error]', err);
    const safeMsg = extractSafeErrorMessage(err, 'Unable to send the email right now. Please try again.');
    return res.status(500).json({
      success: false,
      code: 'SERVER_ERROR',
      error: safeMsg
    });
  }
});

// --- Admin Email History Logs Endpoint (Serverless) ---
app.get(['/api/admin/email-logs', '/admin/email-logs'], async (req: Request, res: Response) => {
  try {
    const supabase = getSupabase();
    // 1. Try email_logs
    try {
      const { data, error } = await supabase
        .from('email_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50);
      if (!error && Array.isArray(data) && data.length > 0) {
        return res.json({ success: true, logs: data });
      }
    } catch (e) {}

    // 2. Fallback to email_campaigns
    try {
      const { data: campData } = await supabase
        .from('email_campaigns')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50);
      if (Array.isArray(campData) && campData.length > 0) {
        const normalized = campData.map(c => ({
          id: c.id,
          recipient: c.metadata?.recipients ? (Array.isArray(c.metadata.recipients) ? c.metadata.recipients.join(', ') : String(c.metadata.recipients)) : (c.sender_email || 'client'),
          subject: c.subject_template || c.title,
          resend_message_id: c.resend_batch_id,
          status: c.status || 'sent',
          created_at: c.created_at
        }));
        return res.json({ success: true, logs: normalized });
      }
    } catch (e) {}

    return res.json({ success: true, logs: [] });
  } catch (e: any) {
    return res.json({ success: true, logs: [] });
  }
});

// --- Client Onboarding Submission Endpoint (Serverless) ---
app.post(['/api/onboarding/submit', '/api/onboarding', '/onboarding/submit', '/api/client-onboarding'], async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const {
      full_name,
      email,
      username,
      headline = 'Executive Member',
      bio = '',
      phone_number = '',
      address = 'Lagos, Nigeria',
      card_tier = 'pvc-black',
      avatar_url = null,
      logo_url = null,
      socials = [],
      suggested_password
    } = body;

    if (!full_name || !String(full_name).trim()) {
      return res.status(400).json({ success: false, error: 'Full name is required.' });
    }

    if (!email || !String(email).includes('@')) {
      return res.status(400).json({ success: false, error: 'Valid email is required.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanName = String(full_name).trim();
    const cleanUsername = (username ? String(username) : cleanName.toLowerCase().replace(/[^a-z0-9]/g, '')) || 'client';
    const finalPassword = suggested_password || ('Chip_' + Math.random().toString(36).substring(2, 8) + '!');

    const payload = {
      full_name: cleanName,
      email: cleanEmail,
      username: cleanUsername.toLowerCase().trim(),
      headline: String(headline || 'Executive Member').trim(),
      bio: String(bio || '').trim(),
      phone_number: String(phone_number || '').trim(),
      address: String(address || 'Lagos, Nigeria').trim(),
      card_tier: String(card_tier || 'pvc-black').trim(),
      avatar_url: avatar_url || null,
      logo_url: logo_url || null,
      socials: Array.isArray(socials) ? socials : [],
      suggested_password: finalPassword,
      status: 'pending_activation',
      created_at: new Date().toISOString()
    };

    const supabase = getSupabase();
    let savedRecordId: string = 'sub_' + Date.now();

    // 1. Try public.onboarding_submissions table
    try {
      const { data: dbData, error: dbErr } = await supabase
        .from('onboarding_submissions')
        .insert([payload])
        .select()
        .maybeSingle();

      if (!dbErr && dbData?.id) {
        savedRecordId = dbData.id;
      }
    } catch (dbErr) {
      console.warn('onboarding_submissions table insert note:', dbErr);
    }

    // 2. Dual-persistence guarantee: public.email_campaigns (provider = 'onboarding_submission')
    try {
      await supabase.from('email_campaigns').insert([{
        title: `Onboarding: ${cleanName} (@${cleanUsername})`,
        subject_template: `Onboarding Submission - ${cleanName}`,
        body_template: `Card Tier: ${payload.card_tier} | Phone: ${payload.phone_number || 'N/A'} | Email: ${cleanEmail}`,
        sender_name: cleanName,
        sender_email: cleanEmail,
        provider: 'onboarding_submission',
        total_recipients: 1,
        sent_count: 1,
        status: 'pending_activation',
        resend_batch_id: cleanUsername,
        metadata: payload,
        created_at: payload.created_at
      }]);
    } catch (campErr) {
      console.warn('Dual-persistence insert note:', campErr);
    }

    // 3. Dispatch instant admin alert email to vickthor.dennis@gmail.com via Resend
    try {
      let key = (process.env.RESEND_API_KEY || process.env.VITE_RESEND_API_KEY || '').trim();
      if (!key) {
        try {
          const { data: setRes } = await supabase.from('admin_integration_settings').select('resend_api_key').limit(1).maybeSingle();
          if (setRes?.resend_api_key) key = setRes.resend_api_key.trim();
        } catch (e) {}
      }

      if (key) {
        const resend = new Resend(key);
        const adminEmailSubject = `🔔 New Client Onboarding: ${cleanName} (@${cleanUsername})`;

      const socialsHtml = payload.socials && payload.socials.length > 0
        ? payload.socials.map((s: any) => `<li><strong>${s.platform || 'Link'}:</strong> <a href="${s.url}" style="color: #10B981;">${s.url}</a></li>`).join('')
        : '<li>No social links provided</li>';

      const adminEmailBody = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #07090e; color: #ffffff; padding: 32px 24px; border-radius: 16px; border: 1px solid rgba(255,255,255,0.1);">
          <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 24px; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 16px;">
            <div style="background: #10B981; color: #000; font-weight: 900; padding: 6px 12px; border-radius: 8px; font-size: 14px; letter-spacing: 1px;">CHIP NG</div>
            <h2 style="margin: 0; font-size: 18px; color: #ffffff;">New Client Onboarding Submission</h2>
          </div>
          
          <p style="font-size: 14px; color: #94a3b8; line-height: 1.6;">
            A new client has completed their contactless smart card onboarding on <strong style="color: #ffffff;">chipng.com/onboarding</strong>.
          </p>

          <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; padding: 20px; margin: 20px 0;">
            <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
              <tr><td style="color: #64748b; padding: 6px 0; width: 140px;">Full Name:</td><td style="color: #ffffff; font-weight: bold;">${cleanName}</td></tr>
              <tr><td style="color: #64748b; padding: 6px 0;">Email:</td><td style="color: #10B981; font-weight: bold;"><a href="mailto:${cleanEmail}" style="color: #10B981;">${cleanEmail}</a></td></tr>
              <tr><td style="color: #64748b; padding: 6px 0;">Public Username:</td><td style="color: #38bdf8; font-family: monospace;">@${cleanUsername}</td></tr>
              <tr><td style="color: #64748b; padding: 6px 0;">Card Tier:</td><td style="color: #f59e0b; font-weight: bold;">${payload.card_tier.toUpperCase()}</td></tr>
              <tr><td style="color: #64748b; padding: 6px 0;">Phone / WhatsApp:</td><td style="color: #ffffff;">${payload.phone_number || 'N/A'}</td></tr>
              <tr><td style="color: #64748b; padding: 6px 0;">Location:</td><td style="color: #ffffff;">${payload.address}</td></tr>
              <tr><td style="color: #64748b; padding: 6px 0;">Headline:</td><td style="color: #ffffff;">${payload.headline}</td></tr>
              <tr><td style="color: #64748b; padding: 6px 0;">Suggested Password:</td><td style="color: #ffffff; font-family: monospace; background: rgba(255,255,255,0.08); padding: 2px 6px; border-radius: 4px;">${finalPassword}</td></tr>
            </table>

            ${payload.bio ? `<div style="margin-top: 14px; padding-top: 12px; border-top: 1px solid rgba(255,255,255,0.06);"><span style="color: #64748b; font-size: 12px; display: block; margin-bottom: 4px;">Bio:</span><p style="margin: 0; color: #e2e8f0; font-size: 13px; line-height: 1.5;">${payload.bio}</p></div>` : ''}

            <div style="margin-top: 14px; padding-top: 12px; border-top: 1px solid rgba(255,255,255,0.06);">
              <span style="color: #64748b; font-size: 12px; display: block; margin-bottom: 6px;">Social Links:</span>
              <ul style="margin: 0; padding-left: 20px; color: #94a3b8; font-size: 12px; line-height: 1.6;">
                ${socialsHtml}
              </ul>
            </div>
          </div>

          <div style="text-align: center; margin-top: 28px;">
            <a href="https://chipng.com/admin" style="background: #10B981; color: #000000; font-weight: bold; padding: 12px 28px; border-radius: 10px; text-decoration: none; display: inline-block; font-size: 14px; box-shadow: 0 4px 12px rgba(16,185,129,0.3);">
              Open Super Admin Dashboard →
            </a>
          </div>

          <p style="font-size: 11px; color: #475569; text-align: center; margin-top: 24px;">
            CHIP NG Contactless Smart Technologies • Sub-10ms Executive NFC Concierge
          </p>
        </div>
      `;

        await resend.emails.send({
          from: 'CHIPNG Support <support@chipng.com>',
          to: ['vickthor.dennis@gmail.com'],
          subject: adminEmailSubject,
          html: adminEmailBody
        });
      }
    } catch (notifyErr) {
      console.warn('Admin onboarding notification email note:', notifyErr);
    }

    return res.json({
      success: true,
      message: 'Client onboarding submission received and staged successfully.',
      submissionId: savedRecordId,
      username: cleanUsername
    });
  } catch (err: any) {
    console.error('Onboarding submission error:', err);
    return res.status(500).json({
      success: false,
      error: extractSafeErrorMessage(err, 'Failed to process onboarding submission.')
    });
  }
});

// --- Fetch All Client Onboarding Submissions Endpoint ---
app.get(['/api/onboarding/submissions', '/api/onboarding', '/onboarding/submissions', '/api/admin/onboarding-submissions'], async (req: Request, res: Response) => {
  try {
    const supabase = getSupabase();
    const map = new Map<string, any>();

    // 1. Try public.onboarding_submissions
    try {
      const { data: dbData, error: dbErr } = await supabase
        .from('onboarding_submissions')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);

      if (!dbErr && Array.isArray(dbData)) {
        dbData.forEach(sub => {
          if (!sub || typeof sub !== 'object') return;
          const k = String(sub.email || sub.username || sub.id || '').toLowerCase().trim();
          if (k) map.set(k, sub);
        });
      }
    } catch (e) {}

    // 2. Fetch from public.email_campaigns (provider = 'onboarding_submission')
    try {
      const { data: campData } = await supabase
        .from('email_campaigns')
        .select('*')
        .eq('provider', 'onboarding_submission')
        .order('created_at', { ascending: false })
        .limit(100);

      if (Array.isArray(campData)) {
        campData.forEach(c => {
          const meta = c.metadata || {};
          const item = {
            id: c.id,
            full_name: meta.full_name || c.sender_name || 'Client',
            email: meta.email || c.sender_email,
            username: meta.username || c.resend_batch_id || 'client',
            headline: meta.headline || 'Executive Member',
            bio: meta.bio || '',
            phone_number: meta.phone_number || '',
            address: meta.address || 'Lagos, Nigeria',
            card_tier: meta.card_tier || 'pvc-black',
            avatar_url: meta.avatar_url || null,
            logo_url: meta.logo_url || null,
            socials: meta.socials || [],
            suggested_password: meta.suggested_password || 'ChipNg_2026!',
            status: c.status || 'pending_activation',
            created_at: c.created_at
          };
          const k = String(item.email || item.username || item.id || '').toLowerCase().trim();
          if (k && !map.has(k)) {
            map.set(k, item);
          }
        });
      }
    } catch (e) {}

    const submissions = Array.from(map.values()).sort((a, b) => {
      const da = new Date(a.created_at || 0).getTime();
      const db = new Date(b.created_at || 0).getTime();
      return db - da;
    });

    return res.json({ success: true, submissions });
  } catch (err: any) {
    return res.json({ success: true, submissions: [] });
  }
});



// --- Admin Bulk Personalized Email Dispatch (Resend + SMTP + Simulated) ---
app.post('/api/admin/send-bulk-emails', requireAdminMiddleware, async (req: Request, res: Response) => {
  try {
    const { 
      recipients, 
      subjectTemplate, 
      bodyTemplate, 
      senderName = 'CHIP NG', 
      senderEmail = 'support@chipng.com',
      replyTo,
      provider = 'auto',
      resendApiKey,
      campaignTitle = `Bulk Outreach – ${new Date().toLocaleDateString('en-GB')}`
    } = req.body || {};

    if (!Array.isArray(recipients) || recipients.length === 0) {
      return res.status(400).json({ 
        success: false, 
        code: 'EMPTY_RECIPIENTS', 
        message: 'Recipients array is required and cannot be empty' 
      });
    }

    if (recipients.length > 500) {
      return res.status(400).json({
        success: false,
        code: 'BATCH_TOO_LARGE',
        message: 'Bulk batch size exceeds maximum of 500 recipients per dispatch'
      });
    }

    const cleanSenderName = (senderName || 'CHIP NG').trim();
    let cleanSenderEmail = (senderEmail || 'support@chipng.com').trim();
    if (cleanSenderEmail === 'support.chipng.com' || cleanSenderEmail === 'chipng.com') {
      cleanSenderEmail = 'support@chipng.com';
    } else if (!cleanSenderEmail.includes('@') && cleanSenderEmail.includes('.')) {
      cleanSenderEmail = cleanSenderEmail.replace(/^([^.]+)\./, '$1@');
    } else if (!cleanSenderEmail.includes('@')) {
      cleanSenderEmail = `${cleanSenderEmail}@chipng.com`;
    }

    // Normalize sender email so Resend domain validation never fails on unverified public domains like @gmail.com
    const isPublicFreeMail = /@(gmail|yahoo|hotmail|outlook|icloud|aol)\.com$/i.test(cleanSenderEmail);
    const effectiveSenderEmail = isPublicFreeMail ? 'support@chipng.com' : cleanSenderEmail;
    const effectiveReplyTo = replyTo ? String(replyTo).trim() : (isPublicFreeMail ? cleanSenderEmail : 'support@chipng.com');

    // Duplicate-Send Debounce Protection (prevents double-click duplicate blasts)
    const duplicateKey = `${cleanSenderEmail}_${recipients.length}_${(subjectTemplate || '').slice(0, 30)}`;
    const now = Date.now();
    const lastSent = activeBulkDispatches.get(duplicateKey);
    if (lastSent && (now - lastSent) < 10000) {
      return res.status(429).json({
        success: false,
        code: 'DUPLICATE_DISPATCH_IN_PROGRESS',
        message: 'A bulk dispatch for this campaign is already in progress. Please wait a few moments before retrying.'
      });
    }
    activeBulkDispatches.set(duplicateKey, now);
    setTimeout(() => activeBulkDispatches.delete(duplicateKey), 30000);

    let activeResendKey = (resendApiKey || process.env.RESEND_API_KEY || process.env.VITE_RESEND_API_KEY || '').trim();
    if (!activeResendKey) {
      try {
        const supabase = getSupabase();
        const { data } = await supabase.from('admin_integration_settings').select('resend_api_key').limit(1).maybeSingle();
        if (data?.resend_api_key) activeResendKey = data.resend_api_key.trim();
      } catch (e) {}
    }

    const smtpHost = process.env.SMTP_HOST;
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;
    const smtpPort = parseInt(process.env.SMTP_PORT || '587', 10);

    let transporter: nodemailer.Transporter | null = null;
    if (smtpHost && smtpUser && smtpPass) {
      transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: { user: smtpUser, pass: smtpPass }
      });
    }

    res.setHeader('Content-Type', 'application/json');

    // Select effective engine with intelligent fallback (Resend linked via Supabase is prioritized)
    let effectiveEngine: 'resend' | 'smtp' | 'simulated' = 'simulated';
    let engineNotice: string | null = null;

    if (provider === 'resend') {
      if (activeResendKey) {
        effectiveEngine = 'resend';
      } else if (transporter) {
        effectiveEngine = 'smtp';
        engineNotice = 'Resend key not found; routed via SMTP.';
      } else {
        effectiveEngine = 'simulated';
        engineNotice = 'Simulated sandbox mode (Connect Resend API key to send live).';
      }
    } else if (provider === 'smtp') {
      if (transporter) {
        effectiveEngine = 'smtp';
      } else if (activeResendKey) {
        effectiveEngine = 'resend';
        engineNotice = 'SMTP not configured in server environment; routed seamlessly via verified Supabase Resend API.';
      } else {
        effectiveEngine = 'simulated';
        engineNotice = 'SMTP not configured; processed in safe sandbox simulation mode.';
      }
    } else if (provider === 'simulated') {
      effectiveEngine = 'simulated';
    } else {
      // 'auto'
      if (activeResendKey) {
        effectiveEngine = 'resend';
      } else if (transporter) {
        effectiveEngine = 'smtp';
      } else {
        effectiveEngine = 'simulated';
      }
    }

    // Always initialize Resend instance if key is available so fallback works
    let resendInstance: Resend | null = null;
    if (activeResendKey) {
      resendInstance = new Resend(activeResendKey);
    }

    console.log(`[Bulk Dispatch Serverless Start] provider=${provider}, resolvedEngine=${effectiveEngine}, recipients=${recipients.length}, sender="${cleanSenderName} <${effectiveSenderEmail}>"`);

    const deliveryLogs: Array<{
      email: string;
      name: string;
      status: 'sent' | 'simulated' | 'failed';
      provider: string;
      messageId?: string;
      personalizedSubject: string;
      error?: string;
      timestamp: string;
    }> = [];

    let sentCount = 0;
    let failedCount = 0;

    // Deduplicate recipients by lowercase email
    const seenEmails = new Set<string>();
    const dedupedRecipients = recipients.filter(r => {
      const em = (r.email || '').trim().toLowerCase();
      if (!em || !em.includes('@')) return true; // keep invalid to record failure
      if (seenEmails.has(em)) return false;
      seenEmails.add(em);
      return true;
    });

    // Prepare personalized items for all valid recipients
    const validItems: Array<{
      recipient: any;
      rawName: string;
      firstName: string;
      email: string;
      personalizedSubject: string;
      personalizedBody: string;
      html: string;
    }> = [];

    for (const r of dedupedRecipients) {
      const rawName = (r.name || '').trim();
      const firstName = rawName.split(/\s+/)[0] || 'there';
      const email = (r.email || '').trim().toLowerCase();
      const phone = (r.phone || '').trim();

      if (!email || !email.includes('@') || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        failedCount++;
        deliveryLogs.push({
          email: email || 'none',
          name: rawName || 'Recipient',
          status: 'failed',
          provider: effectiveEngine,
          personalizedSubject: '',
          error: 'Invalid recipient email address format',
          timestamp: new Date().toISOString()
        });
        continue;
      }

      const cardUrl = r.username ? `https://chipng.com/@${r.username}` : (r.card_url || 'https://chipng.com');

      const personalizedSubject = (subjectTemplate || 'Update from CHIP NG')
        .replace(/{name}/gi, rawName || 'there')
        .replace(/{first_name}/gi, firstName)
        .replace(/{full_name}/gi, rawName || 'there')
        .replace(/{email}/gi, email)
        .replace(/{phone}/gi, phone)
        .replace(/{card_url}/gi, cardUrl);

      const personalizedBody = (bodyTemplate || '')
        .replace(/{name}/gi, rawName || 'there')
        .replace(/{first_name}/gi, firstName)
        .replace(/{full_name}/gi, rawName || 'there')
        .replace(/{email}/gi, email)
        .replace(/{phone}/gi, phone)
        .replace(/{card_url}/gi, cardUrl);

      const html = formatResendHtmlEmail(personalizedBody, cardUrl);

      validItems.push({
        recipient: r,
        rawName,
        firstName,
        email,
        personalizedSubject,
        personalizedBody,
        html
      });
    }

    // If effective engine is Resend, use high-speed batch send with clean per-item fallback
    if (effectiveEngine === 'resend' && resendInstance) {
      const chunkSize = 50;
      for (let i = 0; i < validItems.length; i += chunkSize) {
        const chunk = validItems.slice(i, i + chunkSize);
        const batchPayload = chunk.map(item => ({
          from: `${cleanSenderName} <${effectiveSenderEmail}>`,
          to: [item.email],
          subject: item.personalizedSubject,
          text: item.personalizedBody,
          html: item.html,
          replyTo: effectiveReplyTo
        }));

        const itemSentMap = new Map<string, boolean>();

        // Step 1: Attempt Batch Send
        try {
          const batchRes = await resendInstance.batch.send(batchPayload);
          const returnedList = Array.isArray(batchRes.data?.data)
            ? batchRes.data.data
            : Array.isArray(batchRes.data)
              ? batchRes.data
              : (Array.isArray(batchRes) ? batchRes : null);

          if (!batchRes.error && returnedList && returnedList.length > 0) {
            returnedList.forEach((resItem: any, idx: number) => {
              const orig = chunk[idx];
              if (orig && resItem?.id) {
                itemSentMap.set(orig.email, true);
                sentCount++;
                deliveryLogs.push({
                  email: orig.email,
                  name: orig.rawName,
                  status: 'sent',
                  provider: 'resend',
                  messageId: resItem.id,
                  personalizedSubject: orig.personalizedSubject,
                  timestamp: new Date().toISOString()
                });
              }
            });
          } else if (batchRes.error) {
            console.warn('[Resend Batch Warning Serverless]', batchRes.error.message);
          }
        } catch (batchErr: any) {
          console.warn('[Resend Batch Exception Serverless]', batchErr.message);
        }

        // Step 2: Handle any unsent items via individual dispatch & SMTP fallback
        const unsentItems = chunk.filter(item => !itemSentMap.get(item.email));
        for (const item of unsentItems) {
          let itemDelivered = false;
          let lastErr = 'Resend request failed';

          try {
            const singleRes = await resendInstance.emails.send({
              from: `${cleanSenderName} <${effectiveSenderEmail}>`,
              to: [item.email],
              subject: item.personalizedSubject,
              text: item.personalizedBody,
              html: item.html,
              replyTo: effectiveReplyTo
            });

            if (singleRes.data?.id) {
              itemDelivered = true;
              sentCount++;
              deliveryLogs.push({
                email: item.email,
                name: item.rawName,
                status: 'sent',
                provider: 'resend',
                messageId: singleRes.data.id,
                personalizedSubject: item.personalizedSubject,
                timestamp: new Date().toISOString()
              });
            } else {
              lastErr = singleRes.error?.message || 'Resend rejected single dispatch';
            }
          } catch (singleErr: any) {
            lastErr = extractSafeErrorMessage(singleErr, 'Resend request failed');
          }

          // Step 3: SMTP fallback if configured
          if (!itemDelivered && transporter) {
            try {
              const info = await transporter.sendMail({
                from: `"${senderName}" <${senderEmail || smtpUser}>`,
                to: item.email,
                subject: item.personalizedSubject,
                text: item.personalizedBody,
                html: item.html
              });
              itemDelivered = true;
              sentCount++;
              deliveryLogs.push({
                email: item.email,
                name: item.rawName,
                status: 'sent',
                provider: 'smtp_fallback',
                messageId: info.messageId,
                personalizedSubject: item.personalizedSubject,
                timestamp: new Date().toISOString()
              });
            } catch (smtpErr: any) {
              lastErr = `SMTP fallback failed: ${extractSafeErrorMessage(smtpErr, 'SMTP dispatch error')}`;
            }
          }

          // Exactly one failed record if both failed
          if (!itemDelivered) {
            failedCount++;
            deliveryLogs.push({
              email: item.email,
              name: item.rawName,
              status: 'failed',
              provider: 'resend',
              personalizedSubject: item.personalizedSubject,
              error: lastErr,
              timestamp: new Date().toISOString()
            });
          }

          await new Promise(r => setTimeout(r, 40));
        }
      }
    } else if (effectiveEngine === 'smtp' && transporter) {
      // Direct SMTP delivery with Resend fallback
      for (const item of validItems) {
        try {
          const info = await transporter.sendMail({
            from: `"${senderName}" <${senderEmail || smtpUser}>`,
            to: item.email,
            subject: item.personalizedSubject,
            text: item.personalizedBody,
            html: item.html
          });
          sentCount++;
          deliveryLogs.push({
            email: item.email,
            name: item.rawName,
            status: 'sent',
            provider: 'smtp',
            messageId: info.messageId,
            personalizedSubject: item.personalizedSubject,
            timestamp: new Date().toISOString()
          });
        } catch (sendErr: any) {
          let resendRecovered = false;
          if (resendInstance) {
            try {
              const singleRes = await resendInstance.emails.send({
                from: `${cleanSenderName} <${effectiveSenderEmail}>`,
                to: [item.email],
                subject: item.personalizedSubject,
                text: item.personalizedBody,
                html: item.html,
                replyTo: effectiveReplyTo
              });
              if (singleRes.data?.id) {
                resendRecovered = true;
                sentCount++;
                deliveryLogs.push({
                  email: item.email,
                  name: item.rawName,
                  status: 'sent',
                  provider: 'resend_fallback',
                  messageId: singleRes.data.id,
                  personalizedSubject: item.personalizedSubject,
                  timestamp: new Date().toISOString()
                });
              }
            } catch (e) {}
          }

          if (!resendRecovered) {
            failedCount++;
            deliveryLogs.push({
              email: item.email,
              name: item.rawName,
              status: 'failed',
              provider: 'smtp',
              personalizedSubject: item.personalizedSubject,
              error: extractSafeErrorMessage(sendErr, 'SMTP delivery failed'),
              timestamp: new Date().toISOString()
            });
          }
        }
        await new Promise(r => setTimeout(r, 40));
      }
    } else {
      // Simulated sandbox delivery
      for (const item of validItems) {
        sentCount++;
        deliveryLogs.push({
          email: item.email,
          name: item.rawName,
          status: 'simulated',
          provider: 'simulated',
          personalizedSubject: item.personalizedSubject,
          timestamp: new Date().toISOString()
        });
      }
    }

    console.log(`[Bulk Dispatch Serverless Finished] sent=${sentCount}, failed=${failedCount}, total=${recipients.length}, engine=${effectiveEngine}`);

    // Persist to Supabase if tables exist
    let campaignId: string | null = null;
    try {
      const supabase = getSupabase();
      const { data: campData } = await supabase.from('email_campaigns').insert({
        title: campaignTitle,
        subject_template: subjectTemplate,
        body_template: bodyTemplate,
        sender_name: senderName,
        sender_email: senderEmail,
        provider: effectiveEngine,
        total_recipients: recipients.length,
        sent_count: sentCount,
        failed_count: failedCount,
        status: 'completed',
        metadata: {
          resend_connected: Boolean(activeResendKey),
          has_smtp: Boolean(transporter)
        }
      }).select('id').single();

      if (campData?.id) {
        campaignId = campData.id;
        const logRows = deliveryLogs.map(l => ({
          campaign_id: campaignId,
          recipient_name: l.name,
          recipient_email: l.email,
          personalized_subject: l.personalizedSubject,
          provider: l.provider,
          provider_message_id: l.messageId || null,
          status: l.status,
          error_message: l.error || null
        }));
        await supabase.from('email_delivery_logs').insert(logRows);
      }
    } catch (dbErr: any) {
      console.warn('[Supabase Serverless Campaign Persistence Warning]', dbErr?.message);
    }

    const isCompleteSuccess = sentCount > 0 && failedCount === 0;
    const isPartialSuccess = sentCount > 0 && failedCount > 0;
    const isAllFailed = sentCount === 0;

    const firstError = deliveryLogs.find(l => l.status === 'failed')?.error || 'Email dispatch failed';
    const humanMessage = isCompleteSuccess
      ? `Successfully delivered all ${sentCount} emails via ${effectiveEngine.toUpperCase()}`
      : isPartialSuccess
        ? `Partially dispatched ${sentCount} of ${recipients.length} emails (${failedCount} failed: ${firstError})`
        : `Failed to dispatch emails: ${firstError}`;

    const responseCode = isCompleteSuccess
      ? 'DISPATCH_SUCCESS'
      : isPartialSuccess
        ? 'PARTIAL_SUCCESS'
        : 'DISPATCH_FAILED';

    res.status(isAllFailed ? 400 : 200).json({
      success: !isAllFailed,
      partial: isPartialSuccess,
      code: responseCode,
      message: humanMessage,
      details: firstError,
      provider: effectiveEngine,
      notice: engineNotice,
      resendConnected: Boolean(activeResendKey),
      total: recipients.length,
      sentCount,
      failedCount,
      campaignId,
      logs: deliveryLogs,
      results: deliveryLogs
    });
  } catch (err: any) {
    console.error('[Serverless Bulk Email Error]', err);
    const safeMsg = extractSafeErrorMessage(err, 'Server encountered an unexpected error during bulk email dispatch');
    res.status(500).json({ 
      success: false,
      code: 'INTERNAL_ERROR',
      message: safeMsg,
      details: safeMsg,
      sentCount: 0,
      failedCount: Array.isArray(req.body?.recipients) ? req.body.recipients.length : 1,
      logs: [] 
    });
  }
});

// --- Admin Recipient Deliverability & MX Verification ---
app.post('/api/admin/verify-recipient-domains', async (req: Request, res: Response) => {
  try {
    const { emails } = req.body || {};
    if (!Array.isArray(emails) || emails.length === 0) {
      return res.status(400).json({ error: 'Array of emails is required' });
    }

    const dnsPromises = (await import('dns')).promises;
    const domainCache = new Map<string, { deliverable: boolean; reason?: string; mxRecords?: string[]; isParked?: boolean }>();
    const results: Array<{ email: string; domain: string; status: 'valid' | 'invalid'; reason?: string; mx?: string[] }> = [];

    for (const rawEmail of emails.slice(0, 300)) {
      const clean = String(rawEmail || '').trim().toLowerCase();
      const atIdx = clean.lastIndexOf('@');
      if (atIdx === -1) {
        results.push({ email: clean, domain: '', status: 'invalid', reason: 'Malformed email syntax' });
        continue;
      }

      const domain = clean.substring(atIdx + 1);
      if (domainCache.has(domain)) {
        const cached = domainCache.get(domain)!;
        results.push({
          email: clean,
          domain,
          status: cached.deliverable ? 'valid' : 'invalid',
          reason: cached.reason,
          mx: cached.mxRecords
        });
        continue;
      }

      try {
        const mx = await dnsPromises.resolveMx(domain);
        if (!mx || mx.length === 0) {
          domainCache.set(domain, { deliverable: false, reason: 'No mail exchange (MX) records found' });
          results.push({ email: clean, domain, status: 'invalid', reason: 'No mail exchange (MX) records found' });
        } else {
          const exchanges = mx.map(m => m.exchange);
          const isParkedGoDaddy = exchanges.some(e => e.includes('sailorsloungelekki.com'));
          if (isParkedGoDaddy) {
            domainCache.set(domain, { deliverable: false, reason: 'Recipient server misconfigured (550 Relay rejected by cPanel/GoDaddy)', mxRecords: exchanges, isParked: true });
            results.push({ email: clean, domain, status: 'invalid', reason: 'Recipient server misconfigured (550 Relay rejected by cPanel/GoDaddy)', mx: exchanges });
          } else {
            domainCache.set(domain, { deliverable: true, mxRecords: exchanges });
            results.push({ email: clean, domain, status: 'valid', mx: exchanges });
          }
        }
      } catch (dnsErr: any) {
        const reason = dnsErr.code === 'ENOTFOUND' ? 'Domain not registered or expired' : (dnsErr.code === 'ENODATA' ? 'Domain has no MX records' : dnsErr.message);
        domainCache.set(domain, { deliverable: false, reason });
        results.push({ email: clean, domain, status: 'invalid', reason });
      }
    }

    res.json({ success: true, count: results.length, results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- Admin Live Bounce & Recipient Domain Diagnostic ---
app.get('/api/admin/diagnose-recipient', async (req: Request, res: Response) => {
  try {
    const email = String(req.query.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email parameter is required' });
    }

    const domain = email.substring(email.lastIndexOf('@') + 1);
    const dnsPromises = (await import('dns')).promises;

    let mxRecords: any[] = [];
    let mxError: string | null = null;
    let aRecords: string[] = [];

    try {
      mxRecords = await dnsPromises.resolveMx(domain);
    } catch (e: any) {
      mxError = e.message;
    }

    try {
      aRecords = await dnsPromises.resolve4(domain);
    } catch (e: any) {}

    let diagnosis = 'Domain MX records are configured properly.';
    let isMisconfiguredRemote = false;

    if (domain === 'sailorsloungelekki.com' || (mxRecords.length > 0 && mxRecords[0].exchange?.includes('sailorsloungelekki.com'))) {
      isMisconfiguredRemote = true;
      diagnosis = 'The recipient domain (sailorsloungelekki.com) has a default GoDaddy/cPanel holding page with unconfigured local mail routing. When external servers (like Google, Resend, or Outlook) attempt delivery to port 25, their Exim server rejects with "550 Please turn on SMTP Authentication in your mail client" because the recipient mailbox was never provisioned on their server.';
    } else if (mxError || mxRecords.length === 0) {
      isMisconfiguredRemote = true;
      diagnosis = `Recipient domain cannot receive email: ${mxError || 'No MX records found'}`;
    }

    res.json({
      email,
      domain,
      isMisconfiguredRemote,
      diagnosis,
      mxRecords,
      mxError,
      aRecords
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- Admin Bulk Personalized Numbers / SMS Dispatch ---
app.post('/api/admin/send-bulk-sms', async (req: Request, res: Response) => {
  try {
    const { recipients, messageTemplate, senderId = 'CHIP NG' } = req.body || {};

    if (!Array.isArray(recipients) || recipients.length === 0) {
      return res.status(400).json({ error: 'Recipients array is required' });
    }

    const deliveryLogs: Array<{
      phone: string;
      normalizedPhone: string;
      name: string;
      status: 'queued' | 'prepared' | 'invalid';
      personalizedMessage: string;
      waLink: string;
      timestamp: string;
    }> = [];

    let queuedCount = 0;

    for (const r of recipients) {
      const rawName = (r.name || '').trim();
      const firstName = rawName.split(/\s+/)[0] || 'there';
      const rawPhone = (r.phone || '').trim();
      const email = (r.email || '').trim();

      let normPhone = rawPhone.replace(/[^0-9+]/g, '');
      if (normPhone.startsWith('+')) normPhone = normPhone.substring(1);
      if (normPhone.startsWith('0') && normPhone.length === 11) {
        normPhone = '234' + normPhone.slice(1);
      } else if (!normPhone.startsWith('234') && normPhone.length === 10) {
        normPhone = '234' + normPhone;
      }

      if (!normPhone || normPhone.length < 10) {
        deliveryLogs.push({
          phone: rawPhone || 'none',
          normalizedPhone: '',
          name: rawName,
          status: 'invalid',
          personalizedMessage: '',
          waLink: '',
          timestamp: new Date().toISOString()
        });
        continue;
      }

      const personalizedMessage = (messageTemplate || '')
        .replace(/{name}/gi, rawName || 'there')
        .replace(/{first_name}/gi, firstName)
        .replace(/{full_name}/gi, rawName || 'there')
        .replace(/{phone}/gi, rawPhone)
        .replace(/{number}/gi, rawPhone)
        .replace(/{email}/gi, email)
        .replace(/{card_url}/gi, 'https://chipng.com');

      const waLink = `https://wa.me/${normPhone}?text=${encodeURIComponent(personalizedMessage)}`;

      queuedCount++;
      deliveryLogs.push({
        phone: rawPhone,
        normalizedPhone: normPhone,
        name: rawName,
        status: 'prepared',
        personalizedMessage,
        waLink,
        timestamp: new Date().toISOString()
      });
    }

    res.json({
      success: true,
      senderId,
      total: recipients.length,
      queuedCount,
      logs: deliveryLogs
    });
  } catch (err: any) {
    console.error('[Serverless Bulk SMS Error]', err);
    res.status(500).json({ error: err.message });
  }
});

// Resilient Auth Signup Endpoint (decodes raw GoTrue HTTP 500 errors cleanly & supports service-role fallback)
app.post('/api/auth/signup', async (req: Request, res: Response) => {
  try {
    const { email, password, full_name, username } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPassword = String(password || '');
    const cleanFullName = String(full_name || '').trim();

    if (!cleanEmail || !cleanEmail.includes('@')) {
      return res.status(400).json({ success: false, code: 'invalid_email', error: 'Please enter a valid email address.' });
    }
    if (cleanPassword.length < 6) {
      return res.status(400).json({ success: false, code: 'weak_password', error: 'Password must be at least 6 characters long.' });
    }

    const initialUsername = (username ? String(username) : cleanEmail.split('@')[0])
      .replace(/[^a-z0-9_.-]/g, '')
      .toLowerCase() || `user${Math.floor(Math.random() * 10000)}`;

    const goTrueRes = await fetch(`${supabaseUrl}/auth/v1/signup`, {
      method: 'POST',
      headers: {
        'apikey': supabaseKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: cleanEmail,
        password: cleanPassword,
        data: { full_name: cleanFullName || initialUsername }
      })
    });

    const goTrueJson: any = await goTrueRes.json().catch(() => ({}));
    const supabaseClient = getSupabase();

    if (goTrueRes.ok && (goTrueJson?.user?.id || goTrueJson?.id)) {
      const userObj = goTrueJson.user || goTrueJson;
      try {
        await supabaseClient.from('profiles').upsert({
          id: userObj.id,
          full_name: cleanFullName || initialUsername,
          contact_email: cleanEmail,
          email: cleanEmail,
          username: initialUsername,
          theme: 'default'
        }, { onConflict: 'id' });
      } catch (_e) {}

      return res.json({
        success: true,
        user: userObj,
        session: goTrueJson.access_token
          ? {
              access_token: goTrueJson.access_token,
              refresh_token: goTrueJson.refresh_token,
              expires_in: goTrueJson.expires_in,
              token_type: goTrueJson.token_type,
              user: userObj
            }
          : (goTrueJson.session || null)
      });
    }

    const rawErrCode = String(goTrueJson?.error_code || goTrueJson?.code || 'signup_failed');
    const rawErrMsg = String(goTrueJson?.msg || goTrueJson?.error_description || goTrueJson?.message || goTrueJson?.error || '').trim();

    const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (serviceRoleKey && (goTrueRes.status >= 500 || /confirmation email|unexpected_failure/i.test(`${rawErrCode} ${rawErrMsg}`))) {
      try {
        const adminClient = createClient(supabaseUrl, serviceRoleKey, {
          auth: { persistSession: false, autoRefreshToken: false }
        });
        const { data: created, error: adminErr } = await adminClient.auth.admin.createUser({
          email: cleanEmail,
          password: cleanPassword,
          email_confirm: true,
          user_metadata: { full_name: cleanFullName || initialUsername }
        });
        if (!adminErr && created?.user?.id) {
          try {
            await adminClient.from('profiles').upsert({
              id: created.user.id,
              full_name: cleanFullName || initialUsername,
              contact_email: cleanEmail,
              email: cleanEmail,
              username: initialUsername,
              theme: 'default'
            }, { onConflict: 'id' });
          } catch (_pErr) {}

          const { data: signInData } = await supabaseClient.auth.signInWithPassword({
            email: cleanEmail,
            password: cleanPassword
          });

          return res.json({
            success: true,
            user: created.user,
            session: signInData?.session || null
          });
        }
      } catch (svcErr) {
        console.warn('[Serverless Auth Signup] Service-role fallback notice:', svcErr);
      }
    }

    return res.status(goTrueRes.status >= 400 ? goTrueRes.status : 400).json({
      success: false,
      code: rawErrCode,
      error: rawErrMsg || 'Unable to complete registration right now. Please try "Continue with Google" or try again shortly.'
    });
  } catch (err: any) {
    console.error('[Serverless Auth Signup API Error]', err);
    return res.status(500).json({
      success: false,
      code: 'internal_error',
      error: 'Unable to complete registration right now. Please check your connection and try again.'
    });
  }
});

// --- Blog Posts Endpoints (Vercel Serverless) ---
app.get('/api/posts', async (req: Request, res: Response) => {
  try {
    let client = getSupabase();
    if (req.headers?.authorization) {
      const check = await verifyAdminRequest(req);
      if (check.authorized) {
        client = getSupabaseForRequest(req);
      }
    }

    const { data, error } = await client
      .from('posts')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(500).json({ error: error.message || 'Failed to fetch blog posts.' });
    }

    const normalized = (data || []).map((p: any) => {
      const keywords = Array.isArray(p.keywords)
        ? p.keywords
        : typeof p.keywords === 'string' && p.keywords.trim()
        ? (() => { try { return JSON.parse(p.keywords); } catch { return p.keywords.split(',').map((s: string) => s.trim()).filter(Boolean); } })()
        : [];
      return {
        author: 'CHIP NG Editorial',
        category: keywords[0] || 'NFC Technology',
        views: 0,
        focus_keyword: '',
        ...p,
        keywords,
        is_published: Boolean(p.is_published),
      };
    });

    normalized.sort((a: any, b: any) => {
      const dateA = new Date(a.published_at || a.created_at || 0).getTime();
      const dateB = new Date(b.published_at || b.created_at || 0).getTime();
      return dateB - dateA;
    });

    return res.json(normalized);
  } catch (e: any) {
    return res.status(500).json({ error: e.message || 'Failed to load blog posts.' });
  }
});

app.get('/api/posts/:slug', async (req: Request, res: Response) => {
  try {
    const { slug } = req.params;
    let client = getSupabase();
    if (req.headers?.authorization) {
      const check = await verifyAdminRequest(req);
      if (check.authorized) {
        client = getSupabaseForRequest(req);
      }
    }

    const { data, error } = await client
      .from('posts')
      .select('*')
      .eq('slug', slug)
      .maybeSingle();

    if (error) {
      return res.status(500).json({ error: error.message || 'Failed to fetch blog post.' });
    }
    if (!data) {
      return res.status(404).json({ error: 'Post not found' });
    }

    const keywords = Array.isArray(data.keywords) ? data.keywords : [];
    return res.json({
      author: 'CHIP NG Editorial',
      category: keywords[0] || 'NFC Technology',
      views: 0,
      focus_keyword: '',
      ...data,
      keywords,
      is_published: Boolean(data.is_published),
    });
  } catch (e: any) {
    return res.status(500).json({ error: e.message || 'Failed to load post.' });
  }
});

app.get('/api/post-categories-all', async (req: Request, res: Response) => {
  try {
    const { data } = await getSupabase().from('posts').select('slug, keywords');
    const map: Record<string, string> = {};
    (data || []).forEach((p: any) => {
      if (p.slug) {
        map[p.slug] = p.category || (Array.isArray(p.keywords) && p.keywords[0]) || 'NFC Technology';
      }
    });
    return res.json(map);
  } catch (e: any) {
    return res.status(500).json({ error: e.message });
  }
});

app.post('/api/post-view/:slug', async (req: Request, res: Response) => {
  try {
    const { slug } = req.params;
    const sb = getSupabaseForRequest(req);
    const { data: post } = await sb.from('posts').select('id, views').eq('slug', slug).maybeSingle();
    if (post?.id) {
      try {
        await sb.from('blog_views').insert([{ post_id: post.id }]);
      } catch (_e) {}
      try {
        await sb
          .from('posts')
          .update({ views: Number(post.views || 0) + 1 })
          .eq('id', post.id);
      } catch (_e) {}
    }
    return res.json({ success: true });
  } catch (_e: any) {
    return res.json({ success: true });
  }
});

const handleSavePostApi = async (req: Request, res: Response) => {
  try {
    const {
      id,
      old_slug,
      title,
      slug,
      content,
      excerpt,
      cover_image_url,
      meta_title,
      meta_description,
      keywords,
      is_published,
      published_at,
      author,
      category,
      focus_keyword,
    } = req.body || {};

    const cleanTitle = String(title || '').trim();
    const cleanSlug = String(slug || '').trim();

    if (!cleanTitle || !cleanSlug) {
      return res.status(400).json({ error: 'Title and slug are required.' });
    }

    const sbClient = getSupabaseForRequest(req);
    const now = new Date().toISOString();
    const validUuid = id && UUID_REGEX.test(String(id)) ? String(id) : undefined;

    // Check slug conflict with another post
    const { data: existingBySlug } = await sbClient
      .from('posts')
      .select('id, slug')
      .eq('slug', cleanSlug)
      .maybeSingle();

    if (existingBySlug) {
      const sameById = validUuid && existingBySlug.id === validUuid;
      const sameByOldSlug = old_slug && existingBySlug.slug === old_slug;
      const editingSameNewPost = !old_slug && !validUuid;
      if (!sameById && !sameByOldSlug && !editingSameNewPost) {
        return res.status(400).json({ error: `The slug "/blog/${cleanSlug}" is already in use by another article.` });
      }
    }

    const keywordsArray = Array.isArray(keywords)
      ? keywords.map((k: any) => String(k).trim()).filter(Boolean)
      : typeof keywords === 'string' && keywords.trim()
      ? keywords.split(',').map((k: string) => k.trim()).filter(Boolean)
      : [];

    const payload: Record<string, any> = {
      title: cleanTitle,
      slug: cleanSlug,
      content: content || '',
      excerpt: excerpt || '',
      cover_image_url: cover_image_url || '',
      meta_title: (meta_title && String(meta_title).trim()) || cleanTitle,
      meta_description: (meta_description && String(meta_description).trim()) || excerpt || '',
      keywords: keywordsArray.length > 0 ? keywordsArray : [category || 'NFC Technology'],
      is_published: Boolean(is_published),
      published_at: is_published ? (published_at || now) : (published_at ?? null),
      updated_at: now,
      author: (author && String(author).trim()) || 'CHIP NG Editorial',
      category: (category && String(category).trim()) || 'NFC Technology',
      focus_keyword: (focus_keyword && String(focus_keyword).trim()) || '',
    };

    const { data: savedPost, error: saveError } = await resilientUpsertBlogPost(sbClient, payload, {
      id: validUuid,
      oldSlug: old_slug ? String(old_slug).trim() : undefined,
    });

    if (saveError) {
      console.error('[Serverless Save Post Error]', saveError);
      return res.status(500).json({
        error: saveError.message || 'Failed to save article to database.',
        code: saveError.code || undefined,
      });
    }

    if (old_slug && old_slug !== cleanSlug && !validUuid) {
      try {
        await sbClient.from('posts').delete().eq('slug', old_slug);
      } catch (_e) {}
    }

    return res.json({
      success: true,
      supabaseSynced: true,
      slug: savedPost?.slug || cleanSlug,
      id: savedPost?.id || validUuid || cleanSlug,
      post: savedPost || payload,
    });
  } catch (e: any) {
    console.error('[Serverless Save Post Exception]', e);
    return res.status(500).json({ error: e.message || 'Failed to save article on server.' });
  }
};

app.post('/api/posts', requireAdminMiddleware, handleSavePostApi);
app.put('/api/posts', requireAdminMiddleware, handleSavePostApi);
app.put('/api/posts/:id', requireAdminMiddleware, handleSavePostApi);

app.delete('/api/posts/:id', requireAdminMiddleware, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const sbClient = getSupabaseForRequest(req);
    let delRes: any;
    if (UUID_REGEX.test(String(id))) {
      delRes = await sbClient.from('posts').delete().eq('id', id);
    } else {
      delRes = await sbClient.from('posts').delete().eq('slug', id);
    }
    if (delRes?.error) {
      return res.status(500).json({ error: delRes.error.message || 'Failed to delete article.' });
    }
    return res.json({ success: true });
  } catch (e: any) {
    return res.status(500).json({ error: e.message || 'Failed to delete article.' });
  }
});

// ==================== TIKTOK EVENTS API v1.3 PROXY (BUY-CARD FUNNEL) ====================
const DEFAULT_TIKTOK_PIXEL_ID = 'DBTOMKRC77U4UD9J3JI0';

function hashTikTokSha256(raw: any, isPhone = false): string | undefined {
  if (!raw) return undefined;
  let value = String(raw).trim().toLowerCase();
  if (!value) return undefined;
  if (/^[a-f0-9]{64}$/i.test(value)) return value.toLowerCase();
  if (isPhone) {
    let cleaned = value.replace(/[^\d+]/g, '');
    if (cleaned.startsWith('0') && cleaned.length === 11) {
      cleaned = `+234${cleaned.slice(1)}`;
    } else if (!cleaned.startsWith('+') && cleaned.length >= 10) {
      cleaned = `+${cleaned}`;
    }
    value = cleaned;
  } else {
    value = value.replace(/\s+/g, '');
  }
  return crypto.createHash('sha256').update(value).digest('hex');
}

app.get('/api/tiktok/status', (_req: Request, res: Response) => {
  const pixelId = (process.env.TIKTOK_PIXEL_ID || DEFAULT_TIKTOK_PIXEL_ID).trim();
  const hasAccessToken = Boolean((process.env.TIKTOK_ACCESS_TOKEN || '').trim());
  res.json({
    configured: hasAccessToken,
    pixel_id: pixelId,
    scoped_route: '/buy-card',
  });
});

app.post('/api/tiktok/event', async (req: Request, res: Response) => {
  try {
    const pixelCode = (process.env.TIKTOK_PIXEL_ID || DEFAULT_TIKTOK_PIXEL_ID).trim();
    const accessToken = (process.env.TIKTOK_ACCESS_TOKEN || '').trim();
    const { event, event_id, url, referrer, properties, user, test_event_code } = req.body || {};

    const cleanEvent = String(event || '').trim();
    if (!cleanEvent) {
      return res.status(400).json({ success: false, error: 'Event name is required.' });
    }

    if (!accessToken) {
      return res.status(200).json({
        success: false,
        skipped: true,
        pixel_id: pixelCode,
        event: cleanEvent,
        event_id: event_id || null,
        reason: 'TIKTOK_ACCESS_TOKEN not configured on server environment.',
      });
    }

    const forwarded = String(req.headers['x-forwarded-for'] || '');
    const clientIp = forwarded.split(',')[0]?.trim() || req.ip || req.socket?.remoteAddress || undefined;
    const userAgent = String(req.headers['user-agent'] || '').trim() || undefined;

    const userPayload: Record<string, any> = {};
    const hashedEmail = hashTikTokSha256(user?.email, false);
    const hashedPhone = hashTikTokSha256(user?.phone, true);
    const hashedExternalId = hashTikTokSha256(user?.external_id, false);
    if (hashedEmail) userPayload.email = hashedEmail;
    if (hashedPhone) userPayload.phone = hashedPhone;
    if (hashedExternalId) userPayload.external_id = hashedExternalId;
    if (user?.ttp) userPayload.ttp = String(user.ttp).trim();
    if (user?.ttclid) userPayload.ttclid = String(user.ttclid).trim();
    if (clientIp) userPayload.ip = clientIp;
    if (userAgent) userPayload.user_agent = userAgent;

    const cleanProps = properties && typeof properties === 'object' ? { ...properties } : undefined;
    if (cleanProps && typeof cleanProps.value === 'number' && !cleanProps.currency) {
      cleanProps.currency = 'NGN';
    }

    const eventEntry: Record<string, any> = {
      event: cleanEvent,
      event_time: Math.floor(Date.now() / 1000),
      user: userPayload,
      page: {
        url: url ? String(url) : 'https://www.chipng.com/buy-card',
        ...(referrer ? { referrer: String(referrer) } : {}),
      },
    };
    if (event_id) eventEntry.event_id = String(event_id);
    if (cleanProps && Object.keys(cleanProps).length > 0) {
      eventEntry.properties = cleanProps;
    }

    const apiBody: Record<string, any> = {
      event_source: 'web',
      event_source_id: pixelCode,
      data: [eventEntry],
    };
    if (test_event_code && String(test_event_code).trim()) {
      apiBody.test_event_code = String(test_event_code).trim();
    }

    const ttRes = await fetch('https://business-api.tiktok.com/open_api/v1.3/event/track/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Access-Token': accessToken,
      },
      body: JSON.stringify(apiBody),
    });

    const ttJson: any = await ttRes.json().catch(() => ({}));
    return res.status(200).json({
      success: ttRes.ok && ttJson?.code === 0,
      pixel_id: pixelCode,
      event: cleanEvent,
      event_id: event_id || null,
      code: ttJson?.code,
      message: ttJson?.message,
      request_id: ttJson?.request_id,
    });
  } catch (err: any) {
    console.warn('[TikTok Events API] Dispatch error:', err?.message || err);
    return res.status(200).json({
      success: false,
      error: err?.message || 'Failed to dispatch TikTok server event.',
    });
  }
});

// Register CHIPNG Buy-Card Paystack Checkout, Webhook, Verification & Sales Routes
registerPaystackOrderRoutes(app, {
  getSupabase,
  getAdminSupabase: getSupabaseForRequest,
  db: null,
});

// 404 Catch-All
app.use((req: Request, res: Response) => {
  res.status(404).json({ error: 'Endpoint not found', path: req.url });
});

// Universal Vercel Serverless Function Export
export default function handler(req: any, res: any) {
  return app(req, res);
}

