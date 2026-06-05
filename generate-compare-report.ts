export interface CompareListingEntry {
  roomId: string;
  rank: number;
  summary: string;
  topStrengths: string[];
  topWeaknesses: string[];
}

export interface TopicComparisonEntry {
  topic: string;
  summary: string;
  bestRoomId: string;
  rankings: Array<{
    roomId: string;
    score: number | null;
    mentionCount: number;
  }>;
}

export interface CrossListingInsight {
  insight: string;
  relevantRoomIds: string[];
}

export interface CompareAnalysis {
  analyzedAt: string;
  listingCount: number;
  overallSummary: string;
  recommendation: string;
  listings: CompareListingEntry[];
  topicComparison: TopicComparisonEntry[];
  crossListingInsights: CrossListingInsight[];
}

export interface CompareListingMeta {
  roomId: string;
  listingUrl: string;
  featuredImageUrl: string | null;
  title: string | null;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatAnalyzedAt(isoDate: string): string {
  return new Date(isoDate).toLocaleString('en-AU', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function renderStars(score: number | null): string {
  if (score === null) return '—';
  return '★'.repeat(score) + '☆'.repeat(5 - score);
}

function listingImageSrc(meta: CompareListingMeta | undefined): string | null {
  return meta?.featuredImageUrl ?? null;
}

function listingAirbnbUrl(meta: CompareListingMeta | undefined, roomId: string): string {
  return meta?.listingUrl ?? `https://www.airbnb.com.au/rooms/${roomId}`;
}

interface ListingIndexRegistry {
  indexByRoomId: Map<string, number>;
  label: (roomId: string) => string;
  replaceInText: (text: string) => string;
}

function buildListingIndexRegistry(listings: CompareListingEntry[]): ListingIndexRegistry {
  const sorted = [...listings].sort((a, b) => a.rank - b.rank || a.roomId.localeCompare(b.roomId));

  const indexByRoomId = new Map<string, number>();
  sorted.forEach((listing, index) => {
    indexByRoomId.set(listing.roomId, index + 1);
  });

  const roomIdsByLength = [...indexByRoomId.keys()].sort((a, b) => b.length - a.length);

  return {
    indexByRoomId,
    label: (roomId: string) => {
      const index = indexByRoomId.get(roomId);
      return index ? `#${index}` : roomId;
    },
    replaceInText: (text: string) => {
      let result = text;
      for (const roomId of roomIdsByLength) {
        const index = indexByRoomId.get(roomId);
        if (index) {
          result = result.replaceAll(roomId, `#${index}`);
        }
      }
      return result;
    },
  };
}

interface ListingTooltipContext {
  summaryByRoomId: Map<string, string>;
  metaByRoomId: Map<string, CompareListingMeta>;
}

function buildListingTooltipContext(
  listings: CompareListingEntry[],
  metaByRoomId: Map<string, CompareListingMeta>,
): ListingTooltipContext {
  return {
    summaryByRoomId: new Map(listings.map((listing) => [listing.roomId, listing.summary])),
    metaByRoomId,
  };
}

function truncateSummary(text: string, maxLength = 140): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1)}…`;
}

function renderListingTooltip(roomId: string, ctx: ListingTooltipContext): string {
  const meta = ctx.metaByRoomId.get(roomId);
  const summary = ctx.summaryByRoomId.get(roomId) ?? '';
  const title = meta?.title ?? 'Untitled listing';
  const imageSrc = listingImageSrc(meta);

  const imageHtml = imageSrc
    ? `<img class="listing-tooltip-image" src="${escapeHtml(imageSrc)}" alt="">`
    : `<div class="listing-tooltip-image listing-tooltip-image-placeholder" aria-hidden="true"></div>`;

  return `
    <span class="listing-tooltip" role="tooltip">
      ${imageHtml}
      <span class="listing-tooltip-body">
        <strong class="listing-tooltip-title">${escapeHtml(title)}</strong>
        <span class="listing-tooltip-summary">${escapeHtml(truncateSummary(summary))}</span>
      </span>
    </span>`;
}

function renderListingRefLink(
  roomId: string,
  href: string,
  linkText: string,
  ctx: ListingTooltipContext,
  attrs: { className?: string; target?: string; rel?: string } = {},
): string {
  const classAttr = attrs.className ? ` class="${escapeHtml(attrs.className)}"` : '';
  const targetAttr = attrs.target ? ` target="${escapeHtml(attrs.target)}"` : '';
  const relAttr = attrs.rel ? ` rel="${escapeHtml(attrs.rel)}"` : '';

  return `<span class="listing-ref"><a href="${escapeHtml(href)}"${classAttr}${targetAttr}${relAttr}>${escapeHtml(linkText)}</a>${renderListingTooltip(roomId, ctx)}</span>`;
}

function renderListingCards(
  listings: CompareListingEntry[],
  registry: ListingIndexRegistry,
  metaByRoomId: Map<string, CompareListingMeta>,
  tooltipCtx: ListingTooltipContext,
): string {
  return listings
    .sort((a, b) => (registry.indexByRoomId.get(a.roomId) ?? 0) - (registry.indexByRoomId.get(b.roomId) ?? 0))
    .map((listing) => {
      const meta = metaByRoomId.get(listing.roomId);
      const imageSrc = listingImageSrc(meta);
      const airbnbUrl = listingAirbnbUrl(meta, listing.roomId);
      const title = meta?.title ?? 'Untitled listing';
      const indexLabel = registry.label(listing.roomId);

      return `
    <article class="listing-card">
      ${imageSrc ? `<img class="listing-image" src="${escapeHtml(imageSrc)}" alt="${escapeHtml(title)}">` : ''}
      <div class="listing-body">
        <header class="listing-header">
          <div>
            <span class="rank">${escapeHtml(indexLabel)}</span>
            <h3>${escapeHtml(title)}</h3>
            <div class="listing-links">
              ${renderListingRefLink(listing.roomId, `${listing.roomId}.html`, 'Analysis report', tooltipCtx)}
              ${renderListingRefLink(listing.roomId, airbnbUrl, 'View on Airbnb ↗', tooltipCtx, {
                target: '_blank',
                rel: 'noopener noreferrer',
              })}
            </div>
          </div>
        </header>
        <p class="listing-summary">${escapeHtml(listing.summary)}</p>
        <div class="listing-columns">
          <div>
            <h4>Strengths</h4>
            <ul>${listing.topStrengths.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
          </div>
          <div>
            <h4>Weaknesses</h4>
            <ul>${listing.topWeaknesses.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
          </div>
        </div>
      </div>
    </article>`;
    })
    .join('');
}

function renderTopicComparison(
  topics: TopicComparisonEntry[],
  registry: ListingIndexRegistry,
  metaByRoomId: Map<string, CompareListingMeta>,
  tooltipCtx: ListingTooltipContext,
): string {
  return topics
    .map(
      (topic) => `
    <article class="topic-compare-card">
      <header>
        <h3>${escapeHtml(topic.topic)}</h3>
        <span class="best-badge">Best: ${escapeHtml(registry.label(topic.bestRoomId))}</span>
      </header>
      <p>${escapeHtml(registry.replaceInText(topic.summary))}</p>
      <table>
        <thead>
          <tr>
            <th>Listing</th>
            <th>Score</th>
            <th>Mentions</th>
          </tr>
        </thead>
        <tbody>
          ${topic.rankings
            .map((ranking) => {
              const meta = metaByRoomId.get(ranking.roomId);
              const airbnbUrl = listingAirbnbUrl(meta, ranking.roomId);
              const indexLabel = registry.label(ranking.roomId);
              return `
            <tr${ranking.roomId === topic.bestRoomId ? ' class="best-row"' : ''}>
              <td>
                ${renderListingRefLink(ranking.roomId, `${ranking.roomId}.html`, indexLabel, tooltipCtx)}
                · ${renderListingRefLink(ranking.roomId, airbnbUrl, 'Airbnb', tooltipCtx, {
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  className: 'listing-ref-airbnb',
                })}
              </td>
              <td>${renderStars(ranking.score)}</td>
              <td>${ranking.mentionCount}</td>
            </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    </article>`,
    )
    .join('');
}

function renderInsights(
  insights: CrossListingInsight[],
  registry: ListingIndexRegistry,
  metaByRoomId: Map<string, CompareListingMeta>,
  tooltipCtx: ListingTooltipContext,
): string {
  if (insights.length === 0) {
    return `<p class="muted">No cross-listing insights generated.</p>`;
  }

  return insights
    .map(
      (item) => `
    <article class="insight-card">
      <p>${escapeHtml(registry.replaceInText(item.insight))}</p>
      <div class="insight-tags">
        ${item.relevantRoomIds
          .map((roomId) => {
            const meta = metaByRoomId.get(roomId);
            const airbnbUrl = listingAirbnbUrl(meta, roomId);
            const indexLabel = registry.label(roomId);
            return `${renderListingRefLink(roomId, `${roomId}.html`, indexLabel, tooltipCtx, { className: 'tag' })}${renderListingRefLink(
              roomId,
              airbnbUrl,
              'Airbnb',
              tooltipCtx,
              {
                className: 'tag tag-airbnb',
                target: '_blank',
                rel: 'noopener noreferrer',
              },
            )}`;
          })
          .join('')}
      </div>
    </article>`,
    )
    .join('');
}

export function buildCompareReportHtml(
  analysis: CompareAnalysis,
  metaByRoomId: Map<string, CompareListingMeta> = new Map(),
): string {
  const registry = buildListingIndexRegistry(analysis.listings);
  const tooltipCtx = buildListingTooltipContext(analysis.listings, metaByRoomId);
  const listingCards = renderListingCards(analysis.listings, registry, metaByRoomId, tooltipCtx);
  const topicCards = renderTopicComparison(analysis.topicComparison, registry, metaByRoomId, tooltipCtx);
  const insightCards = renderInsights(analysis.crossListingInsights, registry, metaByRoomId, tooltipCtx);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Listing Comparison</title>
  <style>
    :root {
      --bg: #faf8f5;
      --surface: #ffffff;
      --ink: #1f1f1f;
      --muted: #6b6b6b;
      --line: #ebe6df;
      --accent: #e0394e;
      --positive: #0f7b4a;
      --positive-bg: #e8f6ef;
      --shadow: 0 18px 50px rgba(31, 31, 31, 0.08);
      --radius: 18px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", "Liberation Sans", Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji";
      color: var(--ink);
      background: linear-gradient(180deg, #fff 0%, var(--bg) 100%);
      line-height: 1.6;
    }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .listing-ref {
      position: relative;
      display: inline-block;
      vertical-align: baseline;
    }
    .listing-ref::before {
      content: "";
      position: absolute;
      left: -6px;
      right: -6px;
      bottom: 100%;
      height: 10px;
    }
    .listing-ref .listing-tooltip {
      visibility: hidden;
      opacity: 0;
      position: absolute;
      bottom: calc(100% + 6px);
      left: 50%;
      transform: translateX(-50%);
      z-index: 200;
      display: flex;
      gap: 0.65rem;
      width: max-content;
      max-width: min(280px, 90vw);
      padding: 0.55rem;
      border-radius: 12px;
      border: 1px solid var(--line);
      background: var(--surface);
      box-shadow: 0 12px 32px rgba(31, 31, 31, 0.16);
      pointer-events: none;
      text-align: left;
      text-decoration: none;
      transition: opacity 0.12s ease, visibility 0.12s ease;
    }
    .listing-ref:hover .listing-tooltip,
    .listing-ref:focus-within .listing-tooltip {
      visibility: visible;
      opacity: 1;
    }
    .listing-tooltip-image {
      width: 72px;
      height: 54px;
      object-fit: cover;
      border-radius: 8px;
      flex-shrink: 0;
    }
    .listing-tooltip-image-placeholder {
      background: linear-gradient(135deg, #f3f3f3, #e8e8e8);
    }
    .listing-tooltip-body {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      min-width: 0;
    }
    .listing-tooltip-title {
      font-size: 0.78rem;
      font-weight: 700;
      line-height: 1.25;
      color: var(--ink);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .listing-tooltip-summary {
      font-size: 0.74rem;
      line-height: 1.35;
      color: var(--muted);
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .listing-ref > a.tag {
      display: inline-block;
      padding: 0.18rem 0.55rem;
      border-radius: 999px;
      background: #fff;
      border: 1px solid var(--line);
      font-size: 0.82rem;
      font-weight: 600;
    }
    .listing-ref > a.tag-airbnb { color: var(--accent); }
    .shell { width: min(1120px, calc(100% - 2rem)); margin: 0 auto; padding: 2rem 0 4rem; }
    h1, h2, h3, h4 { font-family: Georgia, serif; line-height: 1.15; margin: 0; }
    .hero {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: calc(var(--radius) + 6px);
      box-shadow: var(--shadow);
      padding: 2.2rem;
      margin-bottom: 1.5rem;
    }
    .eyebrow {
      display: inline-block;
      font-size: 0.78rem;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--accent);
      margin-bottom: 0.75rem;
    }
    .hero-summary, .recommendation { color: #333; }
    .recommendation {
      margin-top: 1rem;
      padding: 1rem 1.1rem;
      border-radius: var(--radius);
      background: var(--positive-bg);
      border: 1px solid rgba(15, 123, 74, 0.18);
    }
    .section-head { margin: 2rem 0 1rem; }
    .section-head p { margin: 0.35rem 0 0; color: var(--muted); }
    .listings-grid, .topics-grid, .insights-grid {
      display: grid;
      gap: 1rem;
      margin-bottom: 2rem;
    }
    .listings-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .topics-grid { grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); }
    .listing-card, .topic-compare-card, .insight-card {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: var(--radius);
      box-shadow: 0 8px 24px rgba(31, 31, 31, 0.04);
      overflow: visible;
    }
    .topic-compare-card, .insight-card { padding: 1.25rem; }
    .listing-card { display: grid; grid-template-columns: 150px minmax(0, 1fr); }
    .listing-image {
      width: 100%;
      height: 100%;
      min-height: 220px;
      object-fit: cover;
      display: block;
      border-top-left-radius: var(--radius);
      border-bottom-left-radius: var(--radius);
    }
    .listing-body { padding: 1.25rem; }
    .listing-header { display: flex; justify-content: space-between; margin-bottom: 0.75rem; }
    .listing-links {
      display: flex;
      flex-wrap: wrap;
      gap: 0.65rem;
      margin-top: 0.45rem;
      font-size: 0.88rem;
    }
    .rank {
      display: inline-block;
      font-size: 0.78rem;
      font-weight: 700;
      color: var(--accent);
      margin-bottom: 0.35rem;
    }
    .listing-summary { margin: 0 0 1rem; }
    .listing-columns { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
    .listing-columns h4 { font-size: 0.92rem; margin-bottom: 0.45rem; }
    .listing-columns ul { margin: 0; padding-left: 1.1rem; }
    .topic-compare-card header {
      display: flex;
      justify-content: space-between;
      gap: 1rem;
      align-items: start;
      margin-bottom: 0.75rem;
    }
    .best-badge {
      font-size: 0.82rem;
      font-weight: 600;
      color: var(--positive);
      background: var(--positive-bg);
      padding: 0.2rem 0.55rem;
      border-radius: 999px;
      white-space: nowrap;
    }
    table { width: 100%; border-collapse: collapse; margin-top: 0.75rem; }
    th, td { text-align: left; padding: 0.55rem 0.35rem; border-top: 1px solid var(--line); font-size: 0.92rem; }
    .best-row { background: rgba(15, 123, 74, 0.06); }
    .insight-card p { margin: 0 0 0.75rem; }
    .insight-tags { display: flex; flex-wrap: wrap; gap: 0.45rem; align-items: center; }
    .tag {
      display: inline-block;
      padding: 0.18rem 0.55rem;
      border-radius: 999px;
      background: #fff;
      border: 1px solid var(--line);
      font-size: 0.82rem;
      font-weight: 600;
    }
    .tag-airbnb { color: var(--accent); }
    .footer { margin-top: 2rem; text-align: center; color: var(--muted); font-size: 0.88rem; }
    .muted { color: var(--muted); }
    @media (max-width: 720px) {
      .listings-grid { grid-template-columns: 1fr; }
      .listing-card { grid-template-columns: 1fr; }
      .listing-columns { grid-template-columns: 1fr; }
      .topic-compare-card header { flex-direction: column; }
    }
  </style>
</head>
<body>
  <div class="shell">
    <section class="hero">
      <span class="eyebrow">Listing comparison</span>
      <h1>Compare ${analysis.listingCount} listings</h1>
      <p class="hero-summary">${escapeHtml(registry.replaceInText(analysis.overallSummary))}</p>
      <div class="recommendation">
        <strong>Recommendation:</strong> ${escapeHtml(registry.replaceInText(analysis.recommendation))}
      </div>
    </section>

    <div class="section-head">
      <h2>Ranked listings</h2>
      <p>Click a listing to open its full report.</p>
    </div>
    <section class="listings-grid">${listingCards}</section>

    <div class="section-head">
      <h2>Topic comparison</h2>
      <p>How each listing performs on shared topics.</p>
    </div>
    <section class="topics-grid">${topicCards}</section>

    <div class="section-head">
      <h2>Cross-listing insights</h2>
      <p>Patterns and trade-offs across listings.</p>
    </div>
    <section class="insights-grid">${insightCards}</section>

    <p class="footer">Generated ${escapeHtml(formatAnalyzedAt(analysis.analyzedAt))}</p>
  </div>
</body>
</html>`;
}

export async function writeCompareReportHtml(
  analysis: CompareAnalysis,
  outputPath: string,
  metaByRoomId: Map<string, CompareListingMeta> = new Map(),
): Promise<void> {
  await Bun.write(outputPath, buildCompareReportHtml(analysis, metaByRoomId));
}
