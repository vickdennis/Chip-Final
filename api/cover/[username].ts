import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.VITE_SUPABASE_URL || 'https://oxrzkdzcagvmgfuthyjd.supabase.co';
const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable__ZQVU_WSSv7TL28O__vkVw_v77oD0hN';

function getSupabase() {
  return createClient(supabaseUrl, supabaseKey);
}

function sendImageBuffer(
  req: any,
  res: any,
  buffer: Buffer,
  contentType: string,
  cacheControl = 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400'
) {
  res.setHeader('Content-Type', contentType || 'image/jpeg');
  res.setHeader('Content-Length', buffer.length.toString());
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Robots-Tag', 'all, index, follow, max-image-preview:large');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'HEAD') {
    return res.status(200).end();
  }
  return res.status(200).send(buffer);
}

/**
 * High-performance Dedicated Vercel Serverless Function for Profile Cover & Avatar Images.
 * Route: /api/cover/:username
 * Strips Supabase storage 'x-robots-tag: none' and serves rich OpenGraph & Twitter image headers
 * for WhatsApp, Facebook, Twitter/X, LinkedIn, iMessage, Slack, Discord, and Telegram.
 */
export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    let rawUsername = req.query?.username || '';
    if (Array.isArray(rawUsername)) rawUsername = rawUsername[0];

    if (!rawUsername && req.url) {
      const match = req.url.match(/\/api\/cover\/([^?/#]+)/i) || req.url.match(/\/cover\/([^?/#]+)/i);
      if (match) rawUsername = match[1];
    }

    try {
      rawUsername = decodeURIComponent(String(rawUsername));
    } catch (_e) {}

    const cleanUsername = String(rawUsername).replace(/^@+/, '').toLowerCase().trim();

    if (!cleanUsername) {
      return await streamFallbackLogo(req, res);
    }

    const supabase = getSupabase();

    // Use select('*') so schema differences across environments never cause HTTP 400 (42703)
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

    if (!profile && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanUsername)) {
      const idRes = await supabase
        .from('profiles')
        .select('*')
        .eq('id', cleanUsername)
        .maybeSingle();
      if (idRes.data) profile = idRes.data;
    }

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

    // Handle base64 encoded cover image directly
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
          return sendImageBuffer(req, res, buffer, mime);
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
            'User-Agent': 'Mozilla/5.0 (compatible; CHIPNG-Bot/1.0; +https://www.chipng.com)',
          },
        });
        clearTimeout(timeoutId);

        if (imgRes.ok) {
          const rawType = imgRes.headers.get('content-type') || '';
          const contentType = rawType.startsWith('image/') ? rawType.split(';')[0].trim() : 'image/jpeg';
          const buffer = Buffer.from(await imgRes.arrayBuffer());
          if (buffer.length > 0) {
            return sendImageBuffer(req, res, buffer, contentType);
          }
        }
      } catch (fetchErr) {
        console.warn(`Error fetching cover image for ${cleanUsername}:`, fetchErr);
      }
    }

    return await streamFallbackLogo(req, res);
  } catch (err: any) {
    console.error('Cover image handler error:', err);
    return res.redirect(302, 'https://www.chipng.com/chipng_3d_logo.jpg');
  }
}

async function streamFallbackLogo(req: any, res: any) {
  try {
    const fallbackRes = await fetch('https://www.chipng.com/chipng_3d_logo.jpg');
    if (fallbackRes.ok) {
      const buffer = Buffer.from(await fallbackRes.arrayBuffer());
      return sendImageBuffer(req, res, buffer, 'image/jpeg', 'public, max-age=86400, s-maxage=604800');
    }
  } catch (_e) {}

  return res.redirect(302, 'https://www.chipng.com/chipng_3d_logo.jpg');
}
