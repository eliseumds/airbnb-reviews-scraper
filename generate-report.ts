export interface Review {
  authorName: string;
  date: string;
  text: string;
  rating: number;
  /** Host's public reply to the review, or null when they did not respond. */
  hostResponse?: string | null;
}

export interface ListingAmenity {
  title: string;
  available: boolean;
  group: string | null;
}

export interface ListingMeta {
  roomId: string;
  listingUrl: string;
  featuredImageUrl: string | null;
  title: string | null;
  description: string | null;
  amenities: ListingAmenity[];
}

export interface QuoteRef {
  text: string;
  reviewIndex: number;
}

export interface TopicAnalysis {
  topic: string;
  sentiment: 'positive' | 'negative' | 'neutral' | 'mixed' | 'not_mentioned';
  score: number | null;
  mentionCount: number;
  summary: string;
  quotes: QuoteRef[];
}

export interface WorstAspect {
  aspect: string;
  severity: 'minor' | 'moderate' | 'significant';
  mentionCount: number;
  summary: string;
  quotes: QuoteRef[];
}

export interface ReviewsAnalysis {
  roomId?: string;
  analyzedAt: string;
  reviewCount: number;
  overallSummary: string;
  topics: TopicAnalysis[];
  worstAspects?: WorstAspect[];
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/\.\.\./g, ' ')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeQuote(quote: QuoteRef | string): QuoteRef {
  if (typeof quote === 'string') {
    return { text: quote, reviewIndex: -1 };
  }
  return quote;
}

function normalizeQuotes(quotes: Array<QuoteRef | string>): QuoteRef[] {
  return quotes.map(normalizeQuote);
}

function findMatchingReviewIndices(quoteText: string, reviews: Review[]): number[] {
  const quoteNorm = normalize(quoteText);
  const quoteWords = quoteNorm.split(' ').filter((word) => word.length > 2);

  const scored = reviews.map((review, index) => {
    const textNorm = normalize([review.text, review.hostResponse ?? ''].filter(Boolean).join(' '));
    if (quoteNorm && textNorm.includes(quoteNorm)) {
      return { index, score: 100 };
    }

    if (quoteWords.length === 0) {
      return { index, score: 0 };
    }

    const matched = quoteWords.filter((word) => textNorm.includes(word)).length;
    return { index, score: (matched / quoteWords.length) * 100 };
  });

  const matches = scored
    .filter(({ score }) => score >= 45)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);

  if (matches.length > 0) {
    return matches.map(({ index }) => index);
  }

  const fallback = scored
    .filter(({ score }) => score >= 25)
    .sort((a, b) => b.score - a.score)
    .slice(0, 1);

  return fallback.map(({ index }) => index);
}

function formatDate(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString('en-AU', {
    month: 'short',
    year: 'numeric',
  });
}

function formatAnalyzedAt(isoDate: string): string {
  return new Date(isoDate).toLocaleString('en-AU', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function sentimentLabel(sentiment: TopicAnalysis['sentiment']): string {
  switch (sentiment) {
    case 'positive':
      return 'Positive';
    case 'negative':
      return 'Negative';
    case 'neutral':
      return 'Neutral';
    case 'mixed':
      return 'Mixed';
    case 'not_mentioned':
      return 'Not mentioned';
  }
}

function renderStars(rating: number): string {
  return '★'.repeat(rating) + '☆'.repeat(5 - rating);
}

function renderTopicScore(score: number | null): string {
  if (score === null) {
    return `<span class="score score-muted">—</span>`;
  }

  return `<span class="score" title="${score} out of 5">${renderStars(score)}</span>`;
}

function renderReviewRef(reviews: Review[], index: number): string {
  const review = reviews[index];
  if (!review) return '';

  return `<a class="review-ref" href="#review-${index}">${escapeHtml(review.authorName)} · ${formatDate(review.date)}</a>`;
}

function renderQuoteRefs(quote: QuoteRef, reviews: Review[]): string {
  if (quote.reviewIndex >= 0 && reviews[quote.reviewIndex]) {
    return renderReviewRef(reviews, quote.reviewIndex);
  }

  const indices = findMatchingReviewIndices(quote.text, reviews);
  if (indices.length === 0) {
    return `<span class="quote-unmatched">Source review not matched</span>`;
  }

  return indices.map((index) => renderReviewRef(reviews, index)).join('');
}

function severityLabel(severity: WorstAspect['severity']): string {
  switch (severity) {
    case 'minor':
      return 'Minor';
    case 'moderate':
      return 'Moderate';
    case 'significant':
      return 'Significant';
  }
}

function renderQuotesBlock(quotes: Array<QuoteRef | string>, reviews: Review[]): string {
  const normalized = normalizeQuotes(quotes);
  if (normalized.length === 0) {
    return `<p class="no-quotes">No direct guest quotes available.</p>`;
  }

  return normalized
    .map(
      (quote) => `
        <figure class="quote">
          <blockquote>${escapeHtml(quote.text)}</blockquote>
          <figcaption>${renderQuoteRefs(quote, reviews)}</figcaption>
        </figure>`,
    )
    .join('');
}

function renderWorstAspectCard(aspect: WorstAspect, reviews: Review[]): string {
  const slug = slugify(aspect.aspect);

  return `
    <article class="concern-card severity-${aspect.severity}" id="concern-${slug}">
      <header class="concern-header">
        <div>
          <h3>${escapeHtml(aspect.aspect)}</h3>
          <span class="severity severity-${aspect.severity}">${severityLabel(aspect.severity)}</span>
        </div>
        <span class="mentions">${aspect.mentionCount} mention${aspect.mentionCount === 1 ? '' : 's'}</span>
      </header>
      <p class="concern-summary">${escapeHtml(aspect.summary)}</p>
      <div class="quotes">${renderQuotesBlock(aspect.quotes, reviews)}</div>
    </article>`;
}

function renderTopicCard(topic: TopicAnalysis, reviews: Review[]): string {
  const slug = slugify(topic.topic);
  const isMuted = topic.sentiment === 'not_mentioned' || topic.mentionCount === 0;
  const quotesHtml =
    topic.quotes.length > 0
      ? renderQuotesBlock(topic.quotes, reviews)
      : `<p class="no-quotes">No direct guest quotes for this topic.</p>`;

  return `
    <article class="topic-card ${isMuted ? 'topic-muted' : ''}" id="topic-${slug}" data-sentiment="${topic.sentiment}">
      <header class="topic-header">
        <div>
          <h3>${escapeHtml(topic.topic)}</h3>
          <span class="sentiment sentiment-${topic.sentiment}">${sentimentLabel(topic.sentiment)}</span>
        </div>
        <div class="topic-meta">
          ${renderTopicScore(topic.score)}
          <span class="mentions">${topic.mentionCount} mention${topic.mentionCount === 1 ? '' : 's'}</span>
        </div>
      </header>
      <p class="topic-summary">${escapeHtml(topic.summary)}</p>
      <div class="quotes">${quotesHtml}</div>
    </article>`;
}

function renderReviewCard(review: Review, index: number): string {
  const hostResponse = review.hostResponse?.trim()
    ? `<blockquote class="host-response">
        <p class="host-response-label">Host response</p>
        <p class="host-response-text">${escapeHtml(review.hostResponse)}</p>
      </blockquote>`
    : '';

  return `
    <article class="review-card" id="review-${index}">
      <header class="review-header">
        <div>
          <h3>${escapeHtml(review.authorName)}</h3>
          <time datetime="${escapeHtml(review.date)}">${formatDate(review.date)}</time>
        </div>
        <span class="review-rating" title="${review.rating} out of 5">${renderStars(review.rating)}</span>
      </header>
      <p class="review-text">${escapeHtml(review.text)}</p>
      ${hostResponse}
    </article>`;
}

function averageRating(reviews: Review[]): number {
  if (reviews.length === 0) return 0;
  const total = reviews.reduce((sum, review) => sum + review.rating, 0);
  return Math.round((total / reviews.length) * 10) / 10;
}

function mentionedTopics(topics: TopicAnalysis[]): number {
  return topics.filter((topic) => topic.mentionCount > 0).length;
}

function renderHeroImage(meta: ListingMeta | null | undefined): string {
  if (!meta) return '';

  const imageSrc = meta.featuredImageUrl;
  if (!imageSrc) return '';

  const alt = meta.title ? escapeHtml(meta.title) : `Listing ${escapeHtml(meta.roomId)}`;
  return `<img class="hero-image" src="${escapeHtml(imageSrc)}" alt="${alt}">`;
}

function renderListingLink(meta: ListingMeta | null | undefined, roomId?: string): string {
  const url = meta?.listingUrl ?? (roomId ? `https://www.airbnb.com.au/rooms/${roomId}` : null);
  if (!url) return '';

  return `<a class="listing-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">View on Airbnb ↗</a>`;
}

export function buildReportHtml(
  analysis: ReviewsAnalysis,
  reviews: Review[],
  roomId?: string,
  meta?: ListingMeta | null,
): string {
  const worstAspects = analysis.worstAspects ?? [];
  const listingLabel = roomId ?? analysis.roomId;
  const listingMeta =
    meta ??
    (listingLabel
      ? {
          roomId: listingLabel,
          listingUrl: `https://www.airbnb.com.au/rooms/${listingLabel}`,
          featuredImageUrl: null,
          title: null,
          description: null,
          amenities: [],
        }
      : null);
  const sortedReviews = reviews
    .map((review, index) => ({ review, index }))
    .sort((a, b) => new Date(b.review.date).getTime() - new Date(a.review.date).getTime());

  const concernsNav = worstAspects.length > 0 ? `<a href="#concerns" class="nav-concerns">Concerns</a>` : '';

  const topicNav = analysis.topics
    .map((topic) => {
      const slug = slugify(topic.topic);
      return `<a href="#topic-${slug}">${escapeHtml(topic.topic)}</a>`;
    })
    .join('');

  const concernCards = worstAspects.map((aspect) => renderWorstAspectCard(aspect, reviews)).join('');

  const concernsSection =
    worstAspects.length > 0
      ? `
    <div class="section-head" id="concerns">
      <h2>Areas of concern</h2>
      <p>Downsides and caveats mentioned by guests, including in otherwise positive reviews.</p>
    </div>
    <section class="concerns-grid">${concernCards}</section>`
      : `
    <section class="concerns-empty" id="concerns">
      <h2>Areas of concern</h2>
      <p>No meaningful downsides or complaints were mentioned across the reviewed stays.</p>
    </section>`;

  const topicCards = analysis.topics.map((topic) => renderTopicCard(topic, reviews)).join('');
  const reviewCards = sortedReviews.map(({ review, index }) => renderReviewCard(review, index)).join('');

  const avgRating = averageRating(reviews);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Review Analysis${listingLabel ? ` · ${escapeHtml(listingLabel)}` : ''}</title>
  <style>
    :root {
      --bg: #faf8f5;
      --surface: #ffffff;
      --ink: #1f1f1f;
      --muted: #6b6b6b;
      --line: #ebe6df;
      --accent: #e0394e;
      --accent-soft: #fdecee;
      --positive: #0f7b4a;
      --positive-bg: #e8f6ef;
      --negative: #b42318;
      --negative-bg: #fdecec;
      --neutral: #5c5c5c;
      --neutral-bg: #f3f3f3;
      --mixed: #9a6700;
      --mixed-bg: #fff7e0;
      --shadow: 0 18px 50px rgba(31, 31, 31, 0.08);
      --radius: 18px;
      --sticky-nav-offset: 4.5rem;
    }

    * { box-sizing: border-box; }
    html {
      scroll-behavior: smooth;
      scroll-padding-top: var(--sticky-nav-offset);
    }

    body {
      margin: 0;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", "Liberation Sans", Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji";
      color: var(--ink);
      background:
        radial-gradient(circle at top left, rgba(224, 57, 78, 0.08), transparent 28%),
        linear-gradient(180deg, #fff 0%, var(--bg) 100%);
      line-height: 1.6;
    }

    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }

    .shell {
      width: min(1120px, calc(100% - 2rem));
      margin: 0 auto;
      padding: 2rem 0 4rem;
    }

    .hero {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: calc(var(--radius) + 6px);
      box-shadow: var(--shadow);
      padding: 2.2rem;
      margin-bottom: 1.5rem;
    }

    .hero-grid {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 280px;
      gap: 1.5rem;
      align-items: start;
    }

    .hero-image {
      width: 100%;
      aspect-ratio: 4 / 3;
      object-fit: cover;
      border-radius: var(--radius);
      border: 1px solid var(--line);
      box-shadow: 0 10px 30px rgba(31, 31, 31, 0.12);
    }

    .listing-link {
      display: inline-flex;
      align-items: center;
      margin-top: 1rem;
      padding: 0.55rem 0.9rem;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: var(--surface);
      font-size: 0.92rem;
      font-weight: 600;
      color: var(--ink);
    }

    .listing-link:hover {
      border-color: var(--accent);
      color: var(--accent);
      text-decoration: none;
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

    h1, h2, h3 {
      font-family: "Fraunces", Georgia, serif;
      line-height: 1.15;
      margin: 0;
    }

    h1 {
      font-size: clamp(2rem, 4vw, 3rem);
      margin-bottom: 0.75rem;
    }

    .hero-summary {
      font-size: 1.08rem;
      color: #333;
      max-width: 72ch;
      margin: 0 0 0.5rem;
    }

    .hero-copy .stats {
      margin-top: 1.25rem;
    }

    .stats {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 1rem;
    }

    .stat {
      background: var(--bg);
      border: 1px solid var(--line);
      border-radius: var(--radius);
      padding: 1rem 1.1rem;
    }

    .stat-label {
      display: block;
      font-size: 0.82rem;
      color: var(--muted);
      margin-bottom: 0.35rem;
    }

    .stat-value {
      font-size: 1.5rem;
      font-weight: 700;
    }

    .topic-nav {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      gap: 0.55rem;
      overflow-x: auto;
      padding: 0.85rem 0 1.2rem;
      background: rgba(250, 248, 245, 0.92);
      backdrop-filter: blur(10px);
      scrollbar-width: none;
    }

    .topic-nav::-webkit-scrollbar { display: none; }

    .topic-nav a {
      flex: 0 0 auto;
      padding: 0.45rem 0.85rem;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: var(--surface);
      color: var(--ink);
      font-size: 0.92rem;
      font-weight: 500;
    }

    .topic-nav a:hover {
      border-color: var(--accent);
      color: var(--accent);
      text-decoration: none;
    }

    .topic-nav .nav-concerns {
      border-color: rgba(180, 35, 24, 0.25);
      color: var(--negative);
      background: var(--negative-bg);
    }

    .concerns-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 1rem;
      margin-bottom: 2.5rem;
    }

    .concerns-empty {
      background: var(--positive-bg);
      border: 1px solid rgba(15, 123, 74, 0.18);
      border-radius: var(--radius);
      padding: 1.25rem 1.35rem;
      margin-bottom: 2.5rem;
      scroll-margin-top: var(--sticky-nav-offset);
    }

    .concerns-empty h2 {
      font-size: 1.35rem;
      margin-bottom: 0.45rem;
    }

    .concerns-empty p {
      margin: 0;
      color: #234a37;
    }

    .concern-card {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: var(--radius);
      padding: 1.25rem;
      box-shadow: 0 8px 24px rgba(31, 31, 31, 0.04);
      scroll-margin-top: var(--sticky-nav-offset);
    }

    .concern-card.severity-significant {
      border-color: rgba(180, 35, 24, 0.28);
      background: linear-gradient(180deg, #fffdfd 0%, #fff8f8 100%);
    }

    .concern-card.severity-moderate {
      border-color: rgba(154, 103, 0, 0.22);
      background: linear-gradient(180deg, #fffefb 0%, #fffbf0 100%);
    }

    .concern-header {
      display: flex;
      justify-content: space-between;
      gap: 1rem;
      align-items: start;
      margin-bottom: 0.85rem;
    }

    .concern-header h3 {
      font-size: 1.25rem;
      margin-bottom: 0.45rem;
    }

    .concern-summary {
      margin: 0 0 1rem;
      color: #333;
    }

    .severity {
      display: inline-block;
      padding: 0.18rem 0.55rem;
      border-radius: 999px;
      font-size: 0.76rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    .severity-minor { background: var(--neutral-bg); color: var(--neutral); }
    .severity-moderate { background: var(--mixed-bg); color: var(--mixed); }
    .severity-significant { background: var(--negative-bg); color: var(--negative); }

    .concern-card .quote {
      border-left-color: #c48800;
      background: #fffaf0;
    }

    .section-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 1rem;
      margin: 0.5rem 0 1rem;
      scroll-margin-top: var(--sticky-nav-offset);
    }

    .section-head p {
      margin: 0;
      color: var(--muted);
      font-size: 0.95rem;
    }

    .topics-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 1rem;
      margin-bottom: 2.5rem;
    }

    .topic-card {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: var(--radius);
      padding: 1.25rem;
      box-shadow: 0 8px 24px rgba(31, 31, 31, 0.04);
      scroll-margin-top: var(--sticky-nav-offset);
    }

    .topic-muted {
      opacity: 0.72;
    }

    .topic-header {
      display: flex;
      justify-content: space-between;
      gap: 1rem;
      align-items: start;
      margin-bottom: 0.85rem;
    }

    .topic-header h3 {
      font-size: 1.35rem;
      margin-bottom: 0.45rem;
    }

    .topic-meta {
      display: flex;
      flex-direction: column;
      align-items: end;
      gap: 0.35rem;
      min-width: 7rem;
    }

    .score {
      color: #c48800;
      letter-spacing: 0.06em;
      font-size: 0.95rem;
      white-space: nowrap;
    }

    .score-muted { color: var(--muted); }

    .mentions {
      font-size: 0.82rem;
      color: var(--muted);
    }

    .sentiment {
      display: inline-block;
      padding: 0.18rem 0.55rem;
      border-radius: 999px;
      font-size: 0.76rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    .sentiment-positive { background: var(--positive-bg); color: var(--positive); }
    .sentiment-negative { background: var(--negative-bg); color: var(--negative); }
    .sentiment-neutral { background: var(--neutral-bg); color: var(--neutral); }
    .sentiment-mixed { background: var(--mixed-bg); color: var(--mixed); }
    .sentiment-not_mentioned { background: var(--neutral-bg); color: var(--muted); }

    .topic-summary {
      margin: 0 0 1rem;
      color: #333;
    }

    .quote {
      margin: 0 0 0.85rem;
      padding: 0.85rem 0.95rem;
      border-left: 3px solid var(--accent);
      background: var(--accent-soft);
      border-radius: 0 12px 12px 0;
    }

    .quote blockquote {
      margin: 0 0 0.55rem;
      font-style: italic;
      color: #402028;
    }

    .quote figcaption {
      display: flex;
      flex-wrap: wrap;
      gap: 0.45rem;
    }

    .review-ref {
      display: inline-flex;
      align-items: center;
      padding: 0.18rem 0.55rem;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.85);
      border: 1px solid rgba(224, 57, 78, 0.18);
      font-size: 0.82rem;
      font-weight: 600;
    }

    .review-ref:hover {
      background: #fff;
      text-decoration: none;
    }

    .quote-unmatched {
      font-size: 0.82rem;
      color: var(--muted);
    }

    .no-quotes {
      margin: 0;
      font-size: 0.92rem;
      color: var(--muted);
    }

    .reviews-list {
      display: grid;
      gap: 0.85rem;
    }

    .review-card {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: var(--radius);
      padding: 1.1rem 1.2rem;
      scroll-margin-top: var(--sticky-nav-offset);
      transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
    }

    .review-card:target {
      border-color: var(--accent);
      box-shadow: 0 0 0 4px rgba(224, 57, 78, 0.12);
      background: #fffdfd;
    }

    .review-header {
      display: flex;
      justify-content: space-between;
      gap: 1rem;
      align-items: start;
      margin-bottom: 0.65rem;
    }

    .review-header h3 {
      font-size: 1.05rem;
      margin-bottom: 0.15rem;
    }

    .review-header time {
      font-size: 0.86rem;
      color: var(--muted);
    }

    .review-rating {
      color: #c48800;
      letter-spacing: 0.06em;
      white-space: nowrap;
    }

    .review-text {
      margin: 0;
      color: #2d2d2d;
    }

    .host-response {
      margin: 0.85rem 0 0;
      padding: 0.75rem 0.9rem;
      border-left: 3px solid var(--accent);
      background: #faf7f7;
      border-radius: 0 0.4rem 0.4rem 0;
    }

    .host-response-label {
      margin: 0 0 0.35rem;
      font-size: 0.78rem;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--muted);
    }

    .host-response-text {
      margin: 0;
      color: #2d2d2d;
      font-size: 0.95rem;
      white-space: pre-wrap;
    }

    .footer {
      margin-top: 2rem;
      text-align: center;
      color: var(--muted);
      font-size: 0.88rem;
    }

    @media (max-width: 720px) {
      .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .hero-grid { grid-template-columns: 1fr; }
      .topic-header, .review-header, .concern-header { flex-direction: column; }
      .topic-meta { align-items: start; }
    }
  </style>
</head>
<body>
  <div class="shell">
    <section class="hero">
      <div class="hero-grid">
        <div class="hero-copy">
          <span class="eyebrow">Airbnb review analysis${listingLabel ? ` · Listing ${escapeHtml(listingLabel)}` : ''}</span>
          <h1>${listingMeta?.title ? escapeHtml(listingMeta.title) : 'Guest sentiment report'}</h1>
          <p class="hero-summary">${escapeHtml(analysis.overallSummary)}</p>
          ${renderListingLink(listingMeta, listingLabel)}
          <div class="stats">
            <div class="stat">
              <span class="stat-label">Reviews analyzed</span>
              <span class="stat-value">${analysis.reviewCount}</span>
            </div>
            <div class="stat">
              <span class="stat-label">Average rating</span>
              <span class="stat-value">${avgRating}<span style="font-size:1rem;color:var(--muted)"> / 5</span></span>
            </div>
            <div class="stat">
              <span class="stat-label">Topics covered</span>
              <span class="stat-value">${mentionedTopics(analysis.topics)}</span>
            </div>
            <div class="stat">
              <span class="stat-label">Concerns flagged</span>
              <span class="stat-value">${worstAspects.length}</span>
            </div>
          </div>
        </div>
        ${renderHeroImage(listingMeta)}
      </div>
    </section>

    <nav class="topic-nav" aria-label="Topics">${concernsNav}${topicNav}</nav>

    ${concernsSection}

    <div class="section-head">
      <h2>Topic breakdown</h2>
      <p>Each quote links to the source review below.</p>
    </div>
    <section class="topics-grid">${topicCards}</section>

    <div class="section-head">
      <h2>All reviews</h2>
      <p>Sorted newest first · ${reviews.length} total</p>
    </div>
    <section class="reviews-list">${reviewCards}</section>

    <p class="footer">Generated ${escapeHtml(formatAnalyzedAt(analysis.analyzedAt))}</p>
  </div>
  <script>
    (function () {
      const nav = document.querySelector(".topic-nav");
      if (!nav) return;

      const updateOffset = () => {
        const gap = 6;
        document.documentElement.style.setProperty(
          "--sticky-nav-offset",
          nav.getBoundingClientRect().height + gap + "px",
        );
      };

      updateOffset();
      window.addEventListener("resize", updateOffset);
      if ("ResizeObserver" in window) {
        new ResizeObserver(updateOffset).observe(nav);
      }
    })();
  </script>
</body>
</html>`;
}

export async function writeReportHtml(
  analysis: ReviewsAnalysis,
  reviews: Review[],
  outputPath: string,
  roomId?: string,
  meta?: ListingMeta | null,
): Promise<void> {
  await Bun.write(outputPath, buildReportHtml(analysis, reviews, roomId, meta));
}

export async function openReportHtml(outputPath = 'report.html'): Promise<void> {
  const absolutePath = `${process.cwd()}/${outputPath}`.replace(/\/+/g, '/');

  if (process.platform === 'darwin') {
    await Bun.$`open ${absolutePath}`.quiet();
    return;
  }

  if (process.platform === 'win32') {
    await Bun.$`cmd /c start "" ${absolutePath}`.quiet();
    return;
  }

  await Bun.$`xdg-open ${absolutePath}`.quiet();
}
