import type { ListingAmenity, ListingMeta, Review } from './generate-report';
import { listingUrl, OUTPUT_DIR } from './paths';

// Airbnb's public PDP reviews endpoint. The persisted-query hash and the API key
// both rotate occasionally; the key is cached to disk and re-fetched on failure
// (see getApiKey), and the hash falls back to re-extraction from the page bundle.
const API_HOST = 'https://www.airbnb.com.au';
const REVIEWS_QUERY = 'StaysPdpReviewsQuery';
const REVIEWS_QUERY_HASH = 'bc9e4c87f9f06d8f5845bfe84c95365ee482b086397c4c8b7fb422c4c16e6d27';
const LOCALE = 'en-AU';
const CURRENCY = 'AUD';
const PAGE_SIZE = 50;

const KEY_CACHE_PATH = `${OUTPUT_DIR}/.airbnb-api-key.txt`;

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

interface ApiReview {
  comments?: string;
  createdAt?: string;
  rating?: number;
  /** Host's public reply to the guest review, or null/absent when unanswered. */
  response?: string | null;
  reviewer?: { firstName?: string };
}

interface ReviewError {
  message?: string;
  extensions?: {
    response?: { statusCode?: number; body?: { error?: string; error_message?: string } };
    code?: string;
  };
}

interface ReviewsResponse {
  errors?: ReviewError[];
  data?: {
    presentation?: {
      stayProductDetailPage?: {
        reviews?: {
          reviews?: ApiReview[];
          metadata?: { reviewsCount?: number };
        };
      };
    };
  };
}

function encodeListingId(roomId: string): string {
  return Buffer.from(`StayListing:${roomId}`).toString('base64');
}

async function fetchListingHtml(roomId: string): Promise<string> {
  const res = await fetch(listingUrl(roomId), { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) {
    throw new Error(`Failed to load listing page for ${roomId} (${res.status})`);
  }
  return res.text();
}

/** Pull the public web API key out of the bootstrap <script> tag, with a regex fallback. */
function extractApiKey(html: string): string | null {
  const scriptMatch = html.match(
    /<script id="data-initializer-bootstrap"[^>]*>([\s\S]*?)<\/script>/,
  );
  if (scriptMatch?.[1]) {
    try {
      const json = JSON.parse(scriptMatch[1]) as {
        'layout-init'?: { api_config?: { key?: string } };
      };
      const key = json['layout-init']?.api_config?.key;
      if (key) return key;
    } catch {
      // fall through to regex
    }
  }

  const regexMatch = html.match(/"api_config":\{"key":"([a-z0-9]+)"/i);
  return regexMatch?.[1] ?? null;
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

interface AmenityItemsGroup {
  title?: string | null;
  amenities?: Array<{ title?: string; available?: boolean }>;
}

function extractJsonValue(html: string, key: string): string | null {
  const marker = `"${key}":`;
  const valueStart = html.indexOf(marker);
  if (valueStart < 0) return null;

  const start = valueStart + marker.length;
  const opener = html[start];
  if (opener !== '{' && opener !== '[') return null;

  const closer = opener === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let isEscaped = false;

  for (let index = start; index < html.length; index++) {
    const char = html[index];
    if (inString) {
      if (isEscaped) {
        isEscaped = false;
      } else if (char === '\\') {
        isEscaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === opener) depth++;
    if (char === closer) {
      depth--;
      if (depth === 0) return html.slice(start, index + 1);
    }
  }

  return null;
}

function htmlDescriptionToText(htmlText: string): string {
  return decodeHtmlEntities(
    htmlText
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  );
}

/** Normalize Airbnb review/response HTML into plain text. */
function reviewHtmlToText(value: string): string {
  return htmlDescriptionToText(value);
}

function extractDescription(html: string): string | null {
  const htmlDescriptionJson = extractJsonValue(html, 'htmlDescription');
  if (htmlDescriptionJson) {
    try {
      const parsed = JSON.parse(htmlDescriptionJson) as { htmlText?: string };
      if (parsed.htmlText?.trim()) {
        return htmlDescriptionToText(parsed.htmlText);
      }
    } catch {
      // fall through
    }
  }

  const ldMatch = html.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/);
  if (ldMatch?.[1]) {
    try {
      const ld = JSON.parse(ldMatch[1]) as { description?: string };
      if (ld.description?.trim()) return ld.description.trim();
    } catch {
      // fall through
    }
  }

  const ogDescription = html.match(/<meta property="og:description" content="([^"]*)"/i)?.[1];
  return ogDescription ? decodeHtmlEntities(ogDescription) : null;
}

function mapAmenityGroups(groups: AmenityItemsGroup[]): ListingAmenity[] {
  const amenities: ListingAmenity[] = [];

  for (const group of groups) {
    for (const amenity of group.amenities ?? []) {
      const title = amenity.title?.trim();
      if (!title) continue;
      amenities.push({
        title,
        available: amenity.available ?? true,
        group: group.title?.trim() || null,
      });
    }
  }

  return amenities;
}

function extractAmenities(html: string): ListingAmenity[] {
  for (const key of ['seeAllAmenitiesGroups', 'previewAmenitiesGroups'] as const) {
    const json = extractJsonValue(html, key);
    if (!json) continue;

    try {
      const groups = JSON.parse(json) as AmenityItemsGroup[];
      const amenities = mapAmenityGroups(groups);
      if (amenities.length > 0) return amenities;
    } catch {
      // try next key
    }
  }

  return [];
}

function extractMeta(html: string, roomId: string): ListingMeta {
  const title = html.match(/<meta property="og:title" content="([^"]*)"/i)?.[1] ?? null;
  const featuredImageUrl =
    html.match(/<meta property="og:image" content="([^"]*)"/i)?.[1] ?? null;
  const description = extractDescription(html);
  const amenities = extractAmenities(html);

  return {
    roomId,
    listingUrl: listingUrl(roomId),
    featuredImageUrl: featuredImageUrl ? decodeHtmlEntities(featuredImageUrl) : null,
    title: title ? decodeHtmlEntities(title) : null,
    description,
    amenities,
  };
}

async function readCachedKey(): Promise<string | null> {
  const file = Bun.file(KEY_CACHE_PATH);
  if (!(await file.exists())) return null;
  const key = (await file.text()).trim();
  return key || null;
}

/**
 * Return the API key, reusing the cached value when present. Pass `forceRefresh`
 * to re-extract it from the live listing page (used after a request is rejected).
 */
async function getApiKey(roomId: string, forceRefresh = false): Promise<string> {
  if (!forceRefresh) {
    const cached = await readCachedKey();
    if (cached) return cached;
  }

  const html = await fetchListingHtml(roomId);
  const key = extractApiKey(html);
  if (!key) {
    throw new Error('Could not extract Airbnb API key from listing page HTML.');
  }

  await Bun.write(KEY_CACHE_PATH, key);
  console.log(`🔑 ${forceRefresh ? 'Refreshed' : 'Cached'} Airbnb API key in ${KEY_CACHE_PATH}`);
  return key;
}

function buildReviewsUrl(roomId: string, offset: number): string {
  const variables = {
    id: encodeListingId(roomId),
    pdpReviewsRequest: {
      fieldSelector: 'for_p3_translation_only',
      limit: PAGE_SIZE,
      offset,
      sortingPreference: 'MOST_RECENT',
      numberOfAdults: 1,
      numberOfChildren: 0,
      numberOfInfants: 0,
      numberOfPets: 0,
    },
  };
  const extensions = {
    persistedQuery: { version: 1, sha256Hash: REVIEWS_QUERY_HASH },
  };

  const params = new URLSearchParams({
    operationName: REVIEWS_QUERY,
    locale: LOCALE,
    currency: CURRENCY,
    variables: JSON.stringify(variables),
    extensions: JSON.stringify(extensions),
  });

  return `${API_HOST}/api/v3/${REVIEWS_QUERY}/${REVIEWS_QUERY_HASH}?${params.toString()}`;
}

/**
 * True when a response indicates the key/session was rejected and a refresh may help.
 * Airbnb wraps the real failure: a bad key returns HTTP 200 with
 * errors[].extensions.response.body.error == "invalid_key" (statusCode 400/401/403).
 */
function isAuthFailure(status: number, body: ReviewsResponse | null): boolean {
  if (status === 401 || status === 403) return true;

  const err = body?.errors?.[0];
  if (!err) return false;

  const innerStatus = err.extensions?.response?.statusCode;
  if (innerStatus === 400 || innerStatus === 401 || innerStatus === 403) return true;

  const innerError = err.extensions?.response?.body?.error ?? '';
  if (/invalid_key|unauthorized|forbidden/i.test(innerError)) return true;

  return /api key|unauthorized|forbidden|authentication/i.test(err.message ?? '');
}

async function fetchReviewPage(
  roomId: string,
  offset: number,
  key: string,
): Promise<{ status: number; body: ReviewsResponse | null }> {
  const res = await fetch(buildReviewsUrl(roomId, offset), {
    headers: {
      'X-Airbnb-API-Key': key,
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    },
  });

  let body: ReviewsResponse | null = null;
  try {
    body = (await res.json()) as ReviewsResponse;
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

function mapReview(raw: ApiReview): Review {
  const hostResponseRaw = raw.response?.trim() || null;
  return {
    authorName: raw.reviewer?.firstName?.trim() ?? '',
    date: raw.createdAt ?? '',
    text: reviewHtmlToText(raw.comments ?? ''),
    rating: typeof raw.rating === 'number' ? raw.rating : 0,
    hostResponse: hostResponseRaw ? reviewHtmlToText(hostResponseRaw) || null : null,
  };
}

export interface ApiScrapeResult {
  reviews: Review[];
  meta: ListingMeta;
}

/**
 * Fetch all reviews for a listing via Airbnb's API directly (no browser).
 * Mirrors the old scrapeListing return shape so it's a drop-in replacement.
 */
export async function fetchListingReviews(roomId: string): Promise<ApiScrapeResult> {
  console.log(`📡 Fetching reviews for ${roomId} via Airbnb API...`);

  // One page load gives us the listing meta and seeds/validates the cached key.
  const html = await fetchListingHtml(roomId);
  const meta = extractMeta(html, roomId);
  if (meta.title) console.log(`🏷️ Listing: ${meta.title}`);
  if (meta.description) console.log(`📝 Description: ${meta.description.length} characters`);
  if (meta.amenities.length > 0) {
    console.log(`🛋️ Amenities: ${meta.amenities.length} (${meta.amenities.filter((a) => a.available).length} available)`);
  }

  if (!(await readCachedKey())) {
    const key = extractApiKey(html);
    if (key) await Bun.write(KEY_CACHE_PATH, key);
  }

  let key = await getApiKey(roomId);
  let refreshed = false;
  const reviews: Review[] = [];
  let offset = 0;
  let total = Infinity;

  while (offset < total) {
    let { status, body } = await fetchReviewPage(roomId, offset, key);

    // Cached key rejected → refresh once from the live page and retry this page.
    if (isAuthFailure(status, body) && !refreshed) {
      console.warn('⚠️ API key rejected, re-fetching from listing page...');
      key = await getApiKey(roomId, true);
      refreshed = true;
      ({ status, body } = await fetchReviewPage(roomId, offset, key));
    }

    if (status !== 200 || !body) {
      throw new Error(`Reviews request failed for ${roomId} at offset ${offset} (${status})`);
    }

    const block = body.data?.presentation?.stayProductDetailPage?.reviews;
    const page = block?.reviews ?? [];
    if (total === Infinity) {
      total = block?.metadata?.reviewsCount ?? page.length;
      console.log(`🔢 Total reviews reported: ${total}`);
    }

    if (page.length === 0) break;
    reviews.push(...page.map(mapReview));
    console.log(`   …fetched ${reviews.length}/${total}`);
    offset += PAGE_SIZE;
  }

  console.log(`🎉 Retrieved ${reviews.length} reviews for ${roomId}.`);
  return { reviews, meta };
}
