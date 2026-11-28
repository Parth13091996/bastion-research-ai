import axios from "axios";

export interface ParsedVimeoVideo {
  id: string;
  hash?: string;
  canonicalUrl: string;
  embedUrl: string;
}

/**
 * Extracts a URL from raw input or an HTML <iframe> embed snippet.
 */
function extractRawUrl(input: string): string {
  const trimmed = input.trim();
  const iframeSrcMatch = trimmed.match(/<iframe[^>]+src=["']([^"']+)["']/i);
  if (iframeSrcMatch?.[1]) {
    return iframeSrcMatch[1].trim();
  }
  return trimmed;
}

/**
 * Parses a Vimeo video URL or iframe embed code and returns its video ID,
 * optional unlisted privacy hash, canonical URL, and player embed URL.
 */
export function parseVimeoVideo(input?: string | null): ParsedVimeoVideo | null {
  if (!input || typeof input !== "string") return null;

  const rawUrl = extractRawUrl(input);
  if (!rawUrl) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const isVimeoHost =
    host === "vimeo.com" ||
    host === "www.vimeo.com" ||
    host === "player.vimeo.com";

  if (!isVimeoHost) return null;

  const segments = parsed.pathname.split("/").filter(Boolean);
  let id: string | null = null;
  let hash: string | undefined = parsed.searchParams.get("h") || undefined;

  if (host === "player.vimeo.com") {
    // Format: /video/<id>
    const videoIdx = segments.indexOf("video");
    if (videoIdx !== -1 && segments[videoIdx + 1] && /^\d+$/.test(segments[videoIdx + 1])) {
      id = segments[videoIdx + 1];
    }
  } else {
    // Format: /<id>, /<id>/<hash>, /channels/<name>/<id>, /groups/<name>/videos/<id>
    for (let i = 0; i < segments.length; i++) {
      if (/^\d+$/.test(segments[i])) {
        id = segments[i];
        // Unlisted Vimeo share links place the privacy hash right after the numeric ID
        if (!hash && segments[i + 1] && /^[a-zA-Z0-9]+$/.test(segments[i + 1])) {
          hash = segments[i + 1];
        }
        break;
      }
    }
  }

  if (!id) return null;

  const canonicalUrl = hash
    ? `https://vimeo.com/${id}/${hash}`
    : `https://vimeo.com/${id}`;
  const embedUrl = hash
    ? `https://player.vimeo.com/video/${id}?h=${encodeURIComponent(hash)}`
    : `https://player.vimeo.com/video/${id}`;

  return {
    id,
    hash,
    canonicalUrl,
    embedUrl,
  };
}

/**
 * Normalizes any video URL (or Vimeo iframe embed code) for database storage.
 * Vimeo URLs/iframes are normalized to the canonical https://vimeo.com/<id> format.
 * Other providers (YouTube, Loom, etc.) are trimmed and returned as-is.
 */
export function normalizeVideoUrl(input?: string | null): string | null {
  if (input === undefined || input === null) return null;
  const trimmed = String(input).trim();
  if (!trimmed) return null;

  const vimeo = parseVimeoVideo(trimmed);
  if (vimeo) {
    return vimeo.canonicalUrl;
  }

  return trimmed;
}

/**
 * Fetches Vimeo oEmbed metadata (thumbnail, title, duration) for a given Vimeo URL or ID.
 */
export async function fetchVimeoMetadata(input: string): Promise<{
  video_id: string;
  title?: string;
  thumbnail_url?: string;
  duration?: number;
  embed_url: string;
  canonical_url: string;
} | null> {
  const parsed = parseVimeoVideo(input);
  if (!parsed) return null;

  try {
    const { data } = await axios.get("https://vimeo.com/api/oembed.json", {
      params: { url: parsed.canonicalUrl },
      timeout: 5000,
    });
    return {
      video_id: parsed.id,
      title: data?.title,
      thumbnail_url: data?.thumbnail_url,
      duration: data?.duration,
      embed_url: parsed.embedUrl,
      canonical_url: parsed.canonicalUrl,
    };
  } catch {
    return {
      video_id: parsed.id,
      embed_url: parsed.embedUrl,
      canonical_url: parsed.canonicalUrl,
    };
  }
}
