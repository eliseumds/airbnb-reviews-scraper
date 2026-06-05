import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

import { type CompareAnalysis, type CompareListingMeta, writeCompareReportHtml } from './generate-compare-report';
import {
  type ListingMeta,
  openReportHtml,
  type Review,
  type ReviewsAnalysis,
  type TopicAnalysis,
  type WorstAspect,
  writeReportHtml,
} from './generate-report';
import {
  analysisPath,
  compareAnalysisPath,
  compareReportPath,
  ensureOutputDir,
  listingReviewsUrl,
  listingUrl,
  metaPath,
  OUTPUT_DIR,
  reportPath,
  reviewsPath,
  roomIdFromAnalysisFilename,
} from './paths';

const COOKIE_STRING = '';

const GEMINI_MODEL = 'gemini-3-flash-preview';
const SEED_TOPICS = ['Noise', 'Cleanliness', 'Location', 'Garage', 'Workspace', 'Shower', 'Bed'];

const QUOTE_SCHEMA = {
  type: 'object',
  properties: {
    text: {
      type: 'string',
      description: 'Verbatim excerpt from the review',
    },
    reviewIndex: {
      type: 'integer',
      minimum: 0,
      description: 'The i index from the provided reviews payload',
    },
  },
  required: ['text', 'reviewIndex'],
  additionalProperties: false,
};

const ANALYSIS_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    overallSummary: {
      type: 'string',
      description: '2-4 sentence overview of guest sentiment and recurring themes',
    },
    topics: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: 'Topic name' },
          sentiment: {
            type: 'string',
            enum: ['positive', 'negative', 'neutral', 'mixed', 'not_mentioned'],
          },
          score: {
            type: ['integer', 'null'],
            minimum: 1,
            maximum: 5,
            description: 'Guest satisfaction for this topic, 1-5, or null when not mentioned',
          },
          mentionCount: { type: 'integer', minimum: 0 },
          summary: { type: 'string' },
          quotes: {
            type: 'array',
            items: QUOTE_SCHEMA,
            maxItems: 3,
          },
        },
        required: ['topic', 'sentiment', 'score', 'mentionCount', 'summary', 'quotes'],
        additionalProperties: false,
      },
    },
    worstAspects: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          aspect: { type: 'string' },
          severity: {
            type: 'string',
            enum: ['minor', 'moderate', 'significant'],
          },
          mentionCount: { type: 'integer', minimum: 0 },
          summary: { type: 'string' },
          quotes: {
            type: 'array',
            items: QUOTE_SCHEMA,
            maxItems: 3,
          },
        },
        required: ['aspect', 'severity', 'mentionCount', 'summary', 'quotes'],
        additionalProperties: false,
      },
    },
  },
  required: ['overallSummary', 'topics', 'worstAspects'],
  additionalProperties: false,
} as const;

const COMPARE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    overallSummary: {
      type: 'string',
      description: 'Cross-listing overview comparing all properties',
    },
    recommendation: {
      type: 'string',
      description: 'Which listing to pick and why, or trade-offs to consider',
    },
    listings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          roomId: { type: 'string' },
          rank: { type: 'integer', minimum: 1 },
          summary: { type: 'string' },
          topStrengths: {
            type: 'array',
            items: { type: 'string' },
            maxItems: 4,
          },
          topWeaknesses: {
            type: 'array',
            items: { type: 'string' },
            maxItems: 4,
          },
        },
        required: ['roomId', 'rank', 'summary', 'topStrengths', 'topWeaknesses'],
        additionalProperties: false,
      },
    },
    topicComparison: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          topic: { type: 'string' },
          summary: { type: 'string' },
          bestRoomId: { type: 'string' },
          rankings: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                roomId: { type: 'string' },
                score: {
                  type: ['integer', 'null'],
                  minimum: 1,
                  maximum: 5,
                },
                mentionCount: { type: 'integer', minimum: 0 },
              },
              required: ['roomId', 'score', 'mentionCount'],
              additionalProperties: false,
            },
          },
        },
        required: ['topic', 'summary', 'bestRoomId', 'rankings'],
        additionalProperties: false,
      },
    },
    crossListingInsights: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          insight: { type: 'string' },
          relevantRoomIds: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: ['insight', 'relevantRoomIds'],
        additionalProperties: false,
      },
    },
  },
  required: ['overallSummary', 'recommendation', 'listings', 'topicComparison', 'crossListingInsights'],
  additionalProperties: false,
} as const;

interface CliArgs {
  analyzeOnly: boolean;
  reportOnly: boolean;
  compareListings: boolean;
  headed: boolean;
  roomIds: string[];
}

interface AnalysisLLMResponse {
  overallSummary: string;
  topics: TopicAnalysis[];
  worstAspects: WorstAspect[];
}

interface RawReview {
  authorName: string;
  dateText: string;
  text: string;
  ratingLabel: string;
}

interface StoredListing {
  roomId: string;
  analysis: ReviewsAnalysis;
  reviews: Review[];
  meta: ListingMeta | null;
}

interface ScrapeResult {
  reviews: Review[];
  meta: ListingMeta;
}

function parseCookieString(cookieString: string, domain: string) {
  return cookieString.split('; ').flatMap((part) => {
    const separator = part.indexOf('=');
    if (separator === -1) return [];

    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1);
    if (!name) return [];

    return [{ name, value, domain, path: '/' }];
  });
}

function parseArgs(): CliArgs {
  const argv = yargs(hideBin(process.argv))
    .scriptName('index.ts')
    .usage('$0 [options] [roomIds...]')
    .option('analyze', {
      type: 'boolean',
      description: 'Skip scraping and analyze existing reviews from output/',
      default: false,
    })
    .option('report', {
      type: 'boolean',
      description: 'Generate HTML report only from stored reviews and analysis',
      default: false,
    })
    .option('compare-listings', {
      type: 'boolean',
      description: 'Compare all stored analyses in output/ (optionally filter by room IDs)',
      default: false,
    })
    .option('headed', {
      type: 'boolean',
      description: 'Run the browser in headed mode while scraping',
      default: false,
    })
    .check((argv) => {
      const roomIds = argv._.map(String);

      if (!argv['compare-listings'] && roomIds.length === 0) {
        throw new Error('Provide at least one room ID, e.g. bun index.ts 42879191');
      }

      for (const roomId of roomIds) {
        if (!/^\d+$/.test(roomId)) {
          throw new Error(`Invalid room ID: ${roomId}`);
        }
      }

      return true;
    })
    .help()
    .strictOptions()
    .parseSync();

  return {
    analyzeOnly: argv.analyze,
    reportOnly: argv.report,
    compareListings: argv['compare-listings'],
    headed: argv.headed,
    roomIds: argv._.map(String),
  };
}

function parseRating(ratingLabel: string): number {
  const match = ratingLabel.match(/(\d+)/);
  return match?.[1] ? parseInt(match[1], 10) : 0;
}

function parseAirbnbDate(dateText: string, now = new Date()): string {
  if (!dateText) return '';

  const relative = dateText.match(/^(\d+) (day|days|week|weeks|month|months|year|years) ago$/i);
  if (relative?.[1] && relative[2]) {
    const amount = parseInt(relative[1], 10);
    const unit = relative[2].toLowerCase();
    const date = new Date(now);

    if (unit.startsWith('day')) date.setDate(date.getDate() - amount);
    else if (unit.startsWith('week')) date.setDate(date.getDate() - amount * 7);
    else if (unit.startsWith('month')) date.setMonth(date.getMonth() - amount);
    else if (unit.startsWith('year')) date.setFullYear(date.getFullYear() - amount);

    return date.toISOString();
  }

  const monthYear = dateText.match(
    /^(January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})$/i,
  );
  if (monthYear?.[1] && monthYear[2]) {
    const monthNames = [
      'january',
      'february',
      'march',
      'april',
      'may',
      'june',
      'july',
      'august',
      'september',
      'october',
      'november',
      'december',
    ];
    const monthIndex = monthNames.indexOf(monthYear[1].toLowerCase());
    if (monthIndex === -1) return dateText;
    return new Date(parseInt(monthYear[2], 10), monthIndex, 1).toISOString();
  }

  const parsed = Date.parse(dateText);
  return Number.isNaN(parsed) ? dateText : new Date(parsed).toISOString();
}

function parseJsonResponse<T>(content: string): T {
  const trimmed = content.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  const jsonText = fenced?.[1] ?? trimmed;
  return JSON.parse(jsonText) as T;
}

async function callGemini(
  messages: { role: 'system' | 'user'; content: string }[],
  schema: Record<string, unknown>,
): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not set');
  }

  const systemMessage = messages.find((message) => message.role === 'system');
  const userText = messages
    .filter((message) => message.role === 'user')
    .map((message) => message.content)
    .join('\n\n');

  const body: Record<string, unknown> = {
    contents: [
      {
        role: 'user',
        parts: [{ text: userText }],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseJsonSchema: schema,
      thinkingConfig: {
        thinkingLevel: 'minimal',
        includeThoughts: false,
      },
    },
  };

  if (systemMessage) {
    body.systemInstruction = {
      parts: [{ text: systemMessage.content }],
    };
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
    },
  );

  if (!response.ok) {
    throw new Error(`Gemini request failed (${response.status}): ${await response.text()}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!content) {
    throw new Error('Gemini returned an empty response');
  }

  return content;
}

async function loadListingMeta(roomId: string): Promise<ListingMeta> {
  const file = Bun.file(metaPath(roomId));
  if (await file.exists()) {
    return file.json() as Promise<ListingMeta>;
  }

  return {
    roomId,
    listingUrl: listingUrl(roomId),
    featuredImageUrl: null,
    title: null,
  };
}

async function loadListingMetaMap(roomIds: string[]): Promise<Map<string, CompareListingMeta>> {
  const map = new Map<string, CompareListingMeta>();

  for (const roomId of roomIds) {
    const meta = await loadListingMeta(roomId);
    map.set(roomId, meta);
  }

  return map;
}

async function extractAndSaveListingMeta(
  page: {
    waitForSelector: (selector: string, options?: { timeout?: number }) => Promise<unknown>;
    evaluate: (fn: () => unknown) => Promise<unknown>;
  },
  roomId: string,
): Promise<ListingMeta> {
  try {
    await page.waitForSelector('#FMP-target', { timeout: 15000 });
  } catch {
    console.warn(`⚠️ Featured image #FMP-target not found for ${roomId}, falling back to og:image`);
  }

  const pageMeta = (await page.evaluate(() => {
    const featuredImage = document.querySelector<HTMLImageElement>('#FMP-target');
    const featuredImageUrl =
      featuredImage?.currentSrc ||
      featuredImage?.src ||
      featuredImage?.getAttribute('src') ||
      document.querySelector('meta[property="og:image"]')?.getAttribute('content') ||
      null;

    return {
      featuredImageUrl,
      title: document.querySelector('meta[property="og:title"]')?.getAttribute('content') ?? null,
    };
  })) as { featuredImageUrl: string | null; title: string | null };

  const meta: ListingMeta = {
    roomId,
    listingUrl: listingUrl(roomId),
    featuredImageUrl: pageMeta.featuredImageUrl,
    title: pageMeta.title,
  };

  if (pageMeta.featuredImageUrl) {
    console.log(`🖼️ Featured image URL captured for ${roomId}`);
  }

  await Bun.write(metaPath(roomId), JSON.stringify(meta, null, 2));
  return meta;
}

async function loadReviews(roomId: string): Promise<Review[]> {
  const file = Bun.file(reviewsPath(roomId));
  if (!(await file.exists())) {
    throw new Error(`${reviewsPath(roomId)} not found. Scrape this listing first.`);
  }

  return file.json() as Promise<Review[]>;
}

async function loadAnalysis(roomId: string): Promise<ReviewsAnalysis> {
  const file = Bun.file(analysisPath(roomId));
  if (!(await file.exists())) {
    throw new Error(`${analysisPath(roomId)} not found. Run analysis first.`);
  }

  return file.json() as Promise<ReviewsAnalysis>;
}

async function loadStoredListings(filterRoomIds: string[] = []): Promise<StoredListing[]> {
  const glob = new Bun.Glob('*_analysis.json');
  const listings: StoredListing[] = [];

  for await (const filename of glob.scan(OUTPUT_DIR)) {
    const roomId = roomIdFromAnalysisFilename(filename);
    if (!roomId) continue;
    if (filterRoomIds.length > 0 && !filterRoomIds.includes(roomId)) continue;

    const analysisFile = Bun.file(`${OUTPUT_DIR}/${filename}`);
    const reviewsFile = Bun.file(reviewsPath(roomId));
    if (!(await reviewsFile.exists())) continue;

    listings.push({
      roomId,
      analysis: (await analysisFile.json()) as ReviewsAnalysis,
      reviews: (await reviewsFile.json()) as Review[],
      meta: (await Bun.file(metaPath(roomId)).exists())
        ? ((await Bun.file(metaPath(roomId)).json()) as ListingMeta)
        : null,
    });
  }

  listings.sort((a, b) => a.roomId.localeCompare(b.roomId));
  return listings;
}

async function analyzeReviews(reviews: Review[], roomId: string): Promise<ReviewsAnalysis> {
  console.log(`🧠 Analyzing ${reviews.length} reviews for ${roomId} with ${GEMINI_MODEL}...`);

  const compactReviews = reviews.map((review, index) => ({
    i: index,
    author: review.authorName,
    date: review.date,
    rating: review.rating,
    text: review.text,
  }));

  const content = await callGemini(
    [
      {
        role: 'system',
        content: `You analyze Airbnb guest reviews for a rental property. Most listings you review are highly rated (4.5+ stars), so your job is not only to summarize praise but also to surface downsides that guests mention.

Rules:
- Always include these topics first, in this order: ${SEED_TOPICS.join(', ')}.
- Add any other relevant topics you find (e.g. Host, Check-in, WiFi, Kitchen, Balcony, View, Building staff, Value).
- score reflects guest satisfaction for that topic (5 = excellent, 1 = poor). Use null when sentiment is not_mentioned.
- mentionCount must reflect how many reviews mention the topic.
- Each quote must include reviewIndex matching the review's i field from the input.
- quotes must be verbatim excerpts from the provided reviews, at most 3 per topic or worst aspect.
- worstAspects must list every meaningful criticism, caveat, friction point, or recurring downside guests mention — even if buried in otherwise glowing 5-star reviews. Include implied negatives (e.g. strict rules, small quirks, missing amenities, noise caveats, check-in hassles). Use severity: minor for small nuisances, moderate for recurring annoyances, significant for issues that materially affect stays. Return an empty array only if no guest mentions any downside at all.
- Be concise and factual.`,
      },
      {
        role: 'user',
        content: JSON.stringify(compactReviews),
      },
    ],
    ANALYSIS_RESPONSE_SCHEMA,
  );

  const parsed = parseJsonResponse<AnalysisLLMResponse>(content);

  return {
    roomId,
    analyzedAt: new Date().toISOString(),
    reviewCount: reviews.length,
    overallSummary: parsed.overallSummary,
    topics: parsed.topics,
    worstAspects: parsed.worstAspects,
  };
}

async function compareStoredListings(filterRoomIds: string[] = []): Promise<CompareAnalysis> {
  const listings = await loadStoredListings(filterRoomIds);
  if (listings.length < 2) {
    throw new Error('Need at least 2 stored analyses in output/ to compare listings.');
  }

  console.log(`🔀 Comparing ${listings.length} listings with ${GEMINI_MODEL}...`);

  const payload = listings.map(({ roomId, analysis, reviews }) => ({
    roomId,
    reviewCount: analysis.reviewCount,
    overallSummary: analysis.overallSummary,
    averageRating:
      reviews.length > 0
        ? Math.round((reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length) * 10) / 10
        : 0,
    topics: analysis.topics.map((topic) => ({
      topic: topic.topic,
      sentiment: topic.sentiment,
      score: topic.score,
      mentionCount: topic.mentionCount,
      summary: topic.summary,
    })),
    worstAspects: (analysis.worstAspects ?? []).map((aspect) => ({
      aspect: aspect.aspect,
      severity: aspect.severity,
      mentionCount: aspect.mentionCount,
      summary: aspect.summary,
    })),
  }));

  const content = await callGemini(
    [
      {
        role: 'system',
        content: `You compare multiple Airbnb listings based on their pre-computed review analyses.
Rank the listings from best to worst for a discerning guest who cares about both strengths and hidden downsides.
Compare shared topics across listings using the provided scores and mention counts.
Highlight trade-offs (e.g. one listing is quieter but farther from the beach).
roomId values in the output must exactly match the input roomId values.
Be concise and decision-oriented.`,
      },
      {
        role: 'user',
        content: JSON.stringify(payload),
      },
    ],
    COMPARE_RESPONSE_SCHEMA,
  );

  const parsed = parseJsonResponse<Omit<CompareAnalysis, 'analyzedAt' | 'listingCount'>>(content);

  return {
    analyzedAt: new Date().toISOString(),
    listingCount: listings.length,
    ...parsed,
  };
}

async function scrapeListing(roomId: string, headed: boolean): Promise<ScrapeResult> {
  const { chromium } = await import('playwright');
  const reviewsTargetUrl = listingReviewsUrl(roomId);
  console.log(`🚀 Launching browser for listing ${roomId}...`);
  const browser = await chromium.launch({ headless: !headed });

  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  });

  const cookieDomain = `.${new URL(reviewsTargetUrl).hostname.replace(/^www\./, '')}`;
  await context.addCookies(parseCookieString(COOKIE_STRING, cookieDomain));

  const page = await context.newPage();

  console.log(`🌐 Navigating to reviews page ${reviewsTargetUrl}...`);
  await page.goto(reviewsTargetUrl, { waitUntil: 'networkidle' });
  const meta = await extractAndSaveListingMeta(page, roomId);

  console.log('🔍 Locating the first review node...');
  const firstReview = await page.waitForSelector('div[data-review-id]', { timeout: 10000 });

  console.log('🪜 Tracing up the DOM tree to identify the correct scrollable container...');
  const scrollableContainer = await firstReview.evaluateHandle((el) => {
    let current = el.parentElement;

    while (current && current !== document.body) {
      const style = window.getComputedStyle(current);
      const overflowY = style.overflowY;
      const isScrollableType = overflowY === 'auto' || overflowY === 'scroll';
      const hasScrollableContent = current.scrollHeight > current.clientHeight;

      if (isScrollableType && hasScrollableContent) {
        return current;
      }
      current = current.parentElement;
    }
    return document.body;
  });

  console.log('📜 Scrollable container identified. Starting infinite scroll loop...');

  let previousHeight = 0;
  let currentHeight = await page.evaluate((el: Element) => el.scrollHeight, scrollableContainer);
  let retriesWithoutChange = 0;
  const maxRetries = 3;

  while (retriesWithoutChange < maxRetries) {
    previousHeight = currentHeight;
    await page.evaluate((el: Element) => el.scrollTo(0, el.scrollHeight), scrollableContainer);
    await page.waitForTimeout(2000);
    currentHeight = await page.evaluate((el: Element) => el.scrollHeight, scrollableContainer);

    if (currentHeight === previousHeight) {
      retriesWithoutChange++;
      console.log(`Checking if reached the bottom... (${retriesWithoutChange}/${maxRetries})`);
    } else {
      retriesWithoutChange = 0;
      console.log(`Loaded more reviews. Container height: ${currentHeight}px`);
    }
  }

  console.log('✅ Infinite scroll completed. Parsing data...');

  const rawReviews = await page.evaluate((): RawReview[] => {
    return Array.from(document.querySelectorAll('div[data-review-id]')).map((review) => {
      const authorName = review.querySelector('h2')?.textContent?.trim() ?? '';

      const ratingLabel =
        Array.from(review.querySelectorAll('span.a8jt5op'))
          .map((span) => span.textContent?.trim() ?? '')
          .find((text) => text.startsWith('Rating,')) ?? '';

      const dateText =
        Array.from(review.querySelectorAll('div'))
          .find((div) => {
            if (div.children.length > 0) return false;
            const text = (div.textContent ?? '').trim();
            return (
              /^\d+ (day|days|week|weeks|month|months|year|years) ago$/i.test(text) ||
              /^(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}$/i.test(
                text,
              )
            );
          })
          ?.textContent?.trim() ?? '';

      const text =
        review.querySelector('span.ljci3ej')?.textContent?.trim() ??
        review.querySelector('.r1czmkpv')?.textContent?.trim() ??
        '';

      return { authorName, dateText, text, ratingLabel };
    });
  });

  const allReviews: Review[] = rawReviews.map(({ authorName, dateText, text, ratingLabel }) => ({
    authorName,
    date: parseAirbnbDate(dateText),
    text,
    rating: parseRating(ratingLabel),
  }));

  console.log(`🎉 Success! Extracted ${allReviews.length} total reviews for ${roomId}.`);

  await browser.close();
  return { reviews: allReviews, meta };
}

async function processRoom(roomId: string, args: CliArgs): Promise<void> {
  console.log(`\n=== Listing ${roomId} ===`);

  if (args.reportOnly) {
    const reviews = await loadReviews(roomId);
    const analysis = await loadAnalysis(roomId);
    const meta = await loadListingMeta(roomId);
    await writeReportHtml(analysis, reviews, reportPath(roomId), roomId, meta);
    console.log(`📄 Report stored in ${reportPath(roomId)}`);
    return;
  }

  let meta: ListingMeta;
  let reviews: Review[];

  if (args.analyzeOnly) {
    reviews = await loadReviews(roomId);
    meta = await loadListingMeta(roomId);
    console.log(`📂 Loaded ${reviews.length} reviews from ${reviewsPath(roomId)}`);
  } else {
    const scraped = await scrapeListing(roomId, args.headed);
    reviews = scraped.reviews;
    meta = scraped.meta;
    await Bun.write(reviewsPath(roomId), JSON.stringify(reviews, null, 2));
    console.log(`💾 Reviews stored in ${reviewsPath(roomId)}`);
  }

  const analysis = await analyzeReviews(reviews, roomId);
  await Bun.write(analysisPath(roomId), JSON.stringify(analysis, null, 2));
  console.log(`📊 Analysis stored in ${analysisPath(roomId)}`);

  await writeReportHtml(analysis, reviews, reportPath(roomId), roomId, meta);
  console.log(`📄 Report stored in ${reportPath(roomId)}`);
}

async function main() {
  const args = parseArgs();
  await ensureOutputDir();

  if (args.compareListings) {
    const storedListings = await loadStoredListings(args.roomIds);
    const comparison = await compareStoredListings(args.roomIds);
    const metaByRoomId = await loadListingMetaMap(storedListings.map((listing) => listing.roomId));
    await Bun.write(compareAnalysisPath(), JSON.stringify(comparison, null, 2));
    console.log(`📊 Comparison stored in ${compareAnalysisPath()}`);
    await writeCompareReportHtml(comparison, compareReportPath(), metaByRoomId);
    console.log(`📄 Comparison report stored in ${compareReportPath()}`);
    await openReportHtml(compareReportPath());
    return;
  }

  if (args.roomIds.length === 0) {
    throw new Error('Provide at least one room ID, e.g. bun index.ts 42879191');
  }

  for (const roomId of args.roomIds) {
    await processRoom(roomId, args);
  }

  if (args.roomIds.length === 1) {
    const roomId = args.roomIds[0];
    if (roomId) {
      await openReportHtml(reportPath(roomId));
    }
  }
}

main().catch((err) => {
  console.error('❌ Operation failed:', err);
});
