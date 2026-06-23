import { chromium } from 'playwright';
import { listingReviewsUrl } from './paths';

const roomId = process.argv[2] ?? '42879191';
const reviewsTargetUrl = listingReviewsUrl(roomId);

interface Captured {
  url: string;
  method: string;
  resourceType: string;
  operation?: string;
  status?: number;
  postData?: string;
  reviewCount?: number;
}

const captured: Captured[] = [];

function extractOperation(url: string): string | undefined {
  const m = url.match(/\/api\/v3\/([A-Za-z0-9_]+)/);
  return m?.[1];
}

async function main() {
  console.log(`🚀 Launching browser (CDP-instrumented) for ${roomId}...`);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();

  // Raw CDP session so we observe exactly what Chromium sees on the wire.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');

  const reqMeta = new Map<string, { url: string; method: string; type: string; postData?: string }>();

  cdp.on('Network.requestWillBeSent', (e) => {
    reqMeta.set(e.requestId, {
      url: e.request.url,
      method: e.request.method,
      type: e.type ?? 'Other',
      postData: e.request.postData,
    });
  });

  cdp.on('Network.responseReceived', async (e) => {
    const meta = reqMeta.get(e.requestId);
    if (!meta) return;
    const url = meta.url;
    // Only care about Airbnb XHR/Fetch API traffic, not images/css/fonts.
    const isApi = /\/api\//.test(url) || /graphql/i.test(url);
    if (!isApi && meta.type !== 'XHR' && meta.type !== 'Fetch') return;
    if (/\.(png|jpe?g|webp|gif|svg|css|woff2?|ico)/i.test(url)) return;

    const entry: Captured = {
      url,
      method: meta.method,
      resourceType: meta.type,
      operation: extractOperation(url),
      status: e.response.status,
      postData: meta.postData,
    };

    // Peek at the body to see whether reviews live in this response.
    try {
      const body = await cdp.send('Network.getResponseBody', { requestId: e.requestId });
      const text = body.body ?? '';
      if (/review/i.test(text)) {
        const matches = text.match(/"__typename":"Review"/g) ?? text.match(/"reviewId"/g);
        entry.reviewCount = matches?.length;
      }
    } catch {
      // body not available (e.g. preflight) — ignore
    }

    captured.push(entry);
  });

  console.log(`🌐 Navigating to ${reviewsTargetUrl}...`);
  await page.goto(reviewsTargetUrl, { waitUntil: 'networkidle', timeout: 45000 });

  // Mirror the real pipeline: find reviews + infinite scroll to trigger paging requests.
  try {
    const firstReview = await page.waitForSelector('div[data-review-id]', { timeout: 10000 });
    const scrollable = await firstReview.evaluateHandle((el) => {
      let current = el.parentElement;
      while (current && current !== document.body) {
        const style = window.getComputedStyle(current);
        if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && current.scrollHeight > current.clientHeight) {
          return current;
        }
        current = current.parentElement;
      }
      return document.body;
    });

    let previousHeight = 0;
    let currentHeight = await page.evaluate((el: Element) => el.scrollHeight, scrollable);
    let retries = 0;
    while (retries < 3) {
      previousHeight = currentHeight;
      await page.evaluate((el: Element) => el.scrollTo(0, el.scrollHeight), scrollable);
      await page.waitForTimeout(2000);
      currentHeight = await page.evaluate((el: Element) => el.scrollHeight, scrollable);
      if (currentHeight === previousHeight) retries++;
      else retries = 0;
    }
  } catch (err) {
    console.warn('⚠️ Could not run scroll loop:', (err as Error).message);
  }

  await browser.close();

  // Summarize by operation/endpoint.
  console.log(`\n📡 Captured ${captured.length} API/XHR requests.\n`);
  const byOp = new Map<string, Captured[]>();
  for (const c of captured) {
    const key = c.operation ?? c.url.split('?')[0] ?? c.url;
    byOp.set(key, [...(byOp.get(key) ?? []), c]);
  }
  for (const [op, list] of [...byOp.entries()].sort()) {
    const withReviews = list.filter((c) => c.reviewCount);
    const tag = withReviews.length ? `  ⭐ contains reviews (${withReviews.map((c) => c.reviewCount).join(',')})` : '';
    console.log(`• ${op}  ×${list.length}  [${list[0]?.method} ${list[0]?.resourceType}]${tag}`);
  }

  await Bun.write('output/_cdp_capture.json', JSON.stringify(captured, null, 2));
  console.log('\n💾 Full capture written to output/_cdp_capture.json');
}

main().catch((err) => console.error('❌ Capture failed:', err));
