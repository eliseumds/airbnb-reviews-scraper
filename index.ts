import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

import { fetchListingReviews } from './airbnb-api';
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
  listingUrl,
  metaPath,
  OUTPUT_DIR,
  reportPath,
  reviewsPath,
  roomIdFromAnalysisFilename,
} from './paths';

const MODEL_ID = 'gemini-3-flash-preview';
const OPENROUTER_MODEL = `google/${MODEL_ID}`;

type LlmProvider = 'gemini' | 'openrouter';
const SEED_TOPICS = ['Noise', 'Cleanliness', 'Location', 'Garage', 'Workspace', 'Shower', 'Bed'];

const QUOTE_SCHEMA = {
  type: 'object',
  properties: {
    text: {
      type: 'string',
      description: 'Verbatim excerpt from the guest review or hostResponse',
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
  provider: LlmProvider;
  roomIds: string[];
}

interface AnalysisLLMResponse {
  overallSummary: string;
  topics: TopicAnalysis[];
  worstAspects: WorstAspect[];
}

interface StoredListing {
  roomId: string;
  analysis: ReviewsAnalysis;
  reviews: Review[];
  meta: ListingMeta | null;
}

function resolveProvider(value: string | undefined): LlmProvider {
  const provider = value ?? process.env.LLM_PROVIDER ?? 'gemini';
  if (provider === 'gemini' || provider === 'openrouter') {
    return provider;
  }
  throw new Error(`Invalid provider: ${provider}. Use gemini or openrouter.`);
}

function modelLabel(provider: LlmProvider): string {
  return provider === 'openrouter' ? `openrouter/${OPENROUTER_MODEL}` : MODEL_ID;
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
      description:
        'Compare listings after processing room IDs, or compare stored analyses in output/ when no room IDs are given',
      default: false,
    })
    .option('provider', {
      type: 'string',
      choices: ['gemini', 'openrouter'] as const,
      description: 'LLM provider for analysis (default: gemini, or LLM_PROVIDER env)',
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
    provider: resolveProvider(argv.provider),
    roomIds: argv._.map(String),
  };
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

  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL_ID}:generateContent`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify(body),
  });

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

async function callOpenRouter(
  messages: { role: 'system' | 'user'; content: string }[],
  schema: Record<string, unknown>,
  schemaName: string,
): Promise<string> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY is not set');
  }

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'X-OpenRouter-Title': 'AirbnbReviews',
    },
    body: JSON.stringify({
      model: OPENROUTER_MODEL,
      messages,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: schemaName,
          strict: true,
          schema,
        },
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenRouter request failed (${response.status}): ${await response.text()}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('OpenRouter returned an empty response');
  }

  return content;
}

async function callLlm(
  provider: LlmProvider,
  messages: { role: 'system' | 'user'; content: string }[],
  schema: Record<string, unknown>,
  schemaName: string,
): Promise<string> {
  if (provider === 'openrouter') {
    return callOpenRouter(messages, schema, schemaName);
  }
  return callGemini(messages, schema);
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
    description: null,
    amenities: [],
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

function listingPromptContext(meta: ListingMeta | null | undefined) {
  return {
    title: meta?.title ?? null,
    description: meta?.description ?? null,
    amenities: (meta?.amenities ?? []).map((amenity) => ({
      title: amenity.title,
      available: amenity.available,
      group: amenity.group,
    })),
  };
}

async function analyzeReviews(
  reviews: Review[],
  roomId: string,
  provider: LlmProvider,
  meta: ListingMeta,
): Promise<ReviewsAnalysis> {
  console.log(`🧠 Analyzing ${reviews.length} reviews for ${roomId} with ${modelLabel(provider)}...`);

  const compactReviews = reviews.map((review, index) => ({
    i: index,
    author: review.authorName,
    date: review.date,
    rating: review.rating,
    text: review.text,
    hostResponse: review.hostResponse ?? null,
  }));

  const content = await callLlm(
    provider,
    [
      {
        role: 'system',
        content: `You analyze Airbnb guest reviews for a rental property. Most listings you review are highly rated (4.5+ stars), so your job is not only to summarize praise but also to surface downsides that guests mention.

Rules:
- Always include these topics first, in this order: ${SEED_TOPICS.join(', ')}.
- Add any other relevant topics you find (e.g. Host, Check-in, WiFi, Kitchen, Balcony, View, Building staff, Value).
- Use the provided listing description and amenities as ground truth for what the host advertises. Cross-check guest feedback against these claims (e.g. amenities guests expected but found lacking, or positives not mentioned in the listing).
- Alert prominently when important essentials are missing, insufficient, worn, dirty, or unreliable. High-priority items include: bed linens, pillows, towels (bath and hand), toilet paper, soap/shampoo, heating/AC, hot water, WiFi, kitchen basics (cookware, dishes), iron, hangers, and trash bags. Flag if guests report any of these missing or if the listing omits an essential you'd normally expect for this type of stay. Put confirmed issues in worstAspects (moderate or significant) and call them out in overallSummary.
- Beach equipment is not important.
- Extra points to apartments in high floors.
- Host replies (hostResponse on each review) are a signal of how much the host cares. Factor them into the Host topic, overallSummary, and worstAspects when relevant:
  - Thoughtful, specific replies that address the guest's points are a positive signal.
  - Missing replies on critical or negative reviews are a mild negative signal.
  - Templated, generic, or copy-paste replies (e.g. the same "Thanks for staying!" across many reviews, or replies that ignore complaints) are a clear negative — treat them as evidence the host is going through the motions rather than engaging. Call this out in the Host topic and, when widespread, in worstAspects.
- score reflects guest satisfaction for that topic (5 = excellent, 1 = poor). Use null when sentiment is not_mentioned.
- mentionCount must reflect how many reviews mention the topic.
- Each quote must include reviewIndex matching the review's i field from the input.
- quotes must be verbatim excerpts from the provided reviews (guest text or hostResponse), at most 3 per topic or worst aspect.
- worstAspects must list every meaningful criticism, caveat, friction point, or recurring downside guests mention — even if buried in otherwise glowing 5-star reviews. Include implied negatives (e.g. strict rules, small quirks, missing amenities, noise caveats, barking dogs, check-in hassles) and host-reply quality issues when they apply. Use severity: minor for small nuisances, moderate for recurring annoyances, significant for issues that materially affect stays. Return an empty array only if no guest mentions any downside at all.
- Be concise and factual.`,
      },
      {
        role: 'user',
        content: JSON.stringify({
          listing: listingPromptContext(meta),
          reviews: compactReviews,
        }),
      },
    ],
    ANALYSIS_RESPONSE_SCHEMA,
    'review_analysis',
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

async function compareStoredListings(filterRoomIds: string[] = [], provider: LlmProvider): Promise<CompareAnalysis> {
  const listings = await loadStoredListings(filterRoomIds);
  if (listings.length < 2) {
    throw new Error('Need at least 2 stored analyses in output/ to compare listings.');
  }

  console.log(`🔀 Comparing ${listings.length} listings with ${modelLabel(provider)}...`);

  const payload = listings.map(({ roomId, analysis, reviews, meta }) => ({
    roomId,
    listing: listingPromptContext(meta),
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

  const content = await callLlm(
    provider,
    [
      {
        role: 'system',
        content: `You compare multiple Airbnb listings based on their pre-computed review analyses.
Rank the listings from best to worst for a discerning guest who cares about both strengths and hidden downsides.
Use each listing's description and amenities alongside the review analysis to judge fit and whether guest experience matches what is advertised.
Call out any listing where guests report missing essentials (towels, pillows, linens, toilet paper, soap, hot water, WiFi, kitchen basics, etc.) or where advertised amenities don't match reality.
When analyses mention host reply quality, prefer hosts who respond thoughtfully over those with templated/generic replies or silent hosts on complaints.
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
    'listing_comparison',
  );

  const parsed = parseJsonResponse<Omit<CompareAnalysis, 'analyzedAt' | 'listingCount'>>(content);

  return {
    analyzedAt: new Date().toISOString(),
    listingCount: listings.length,
    ...parsed,
  };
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
    const scraped = await fetchListingReviews(roomId);
    reviews = scraped.reviews;
    meta = scraped.meta;
    await Bun.write(reviewsPath(roomId), JSON.stringify(reviews, null, 2));
    console.log(`💾 Reviews stored in ${reviewsPath(roomId)}`);
    await Bun.write(metaPath(roomId), JSON.stringify(meta, null, 2));
    console.log(`🖼️ Meta stored in ${metaPath(roomId)}`);
  }

  const analysis = await analyzeReviews(reviews, roomId, args.provider, meta);
  await Bun.write(analysisPath(roomId), JSON.stringify(analysis, null, 2));
  console.log(`📊 Analysis stored in ${analysisPath(roomId)}`);

  await writeReportHtml(analysis, reviews, reportPath(roomId), roomId, meta);
  console.log(`📄 Report stored in ${reportPath(roomId)}`);
}

async function runComparison(roomIds: string[], provider: LlmProvider): Promise<void> {
  const storedListings = await loadStoredListings(roomIds);
  const comparison = await compareStoredListings(roomIds, provider);
  const metaByRoomId = await loadListingMetaMap(storedListings.map((listing) => listing.roomId));
  await Bun.write(compareAnalysisPath(), JSON.stringify(comparison, null, 2));
  console.log(`📊 Comparison stored in ${compareAnalysisPath()}`);
  await writeCompareReportHtml(comparison, compareReportPath(), metaByRoomId);
  console.log(`📄 Comparison report stored in ${compareReportPath()}`);
  await openReportHtml(compareReportPath());
}

async function main() {
  const args = parseArgs();
  await ensureOutputDir();

  if (args.roomIds.length > 0) {
    for (const roomId of args.roomIds) {
      await processRoom(roomId, args);
    }

    if (args.compareListings) {
      await runComparison(args.roomIds, args.provider);
      return;
    }

    if (args.roomIds.length === 1) {
      const roomId = args.roomIds[0];
      if (roomId) {
        await openReportHtml(reportPath(roomId));
      }
    }
    return;
  }

  if (args.compareListings) {
    await runComparison(args.roomIds, args.provider);
    return;
  }

  throw new Error('Provide at least one room ID, e.g. bun index.ts 42879191');
}

main().catch((err) => {
  console.error('❌ Operation failed:', err);
});
