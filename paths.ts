import { mkdir } from 'node:fs/promises';

export const OUTPUT_DIR = 'output';
export const AIRBNB_REVIEWS_URL = 'https://www.airbnb.com.au/rooms';

export function reviewsPath(roomId: string): string {
  return `${OUTPUT_DIR}/${roomId}_reviews.json`;
}

export function analysisPath(roomId: string): string {
  return `${OUTPUT_DIR}/${roomId}_analysis.json`;
}

export function reportPath(roomId: string): string {
  return `${OUTPUT_DIR}/${roomId}.html`;
}

export function compareAnalysisPath(): string {
  return `${OUTPUT_DIR}/compare_analysis.json`;
}

export function compareReportPath(): string {
  return `${OUTPUT_DIR}/compare.html`;
}

export function listingReviewsUrl(roomId: string): string {
  return `${AIRBNB_REVIEWS_URL}/${roomId}/reviews`;
}

export function listingUrl(roomId: string): string {
  return `${AIRBNB_REVIEWS_URL}/${roomId}`;
}

export function metaPath(roomId: string): string {
  return `${OUTPUT_DIR}/${roomId}_meta.json`;
}

export function roomIdFromAnalysisFilename(filename: string): string | null {
  const match = filename.match(/^(\d+)_analysis\.json$/);
  return match?.[1] ?? null;
}

export async function ensureOutputDir(): Promise<void> {
  await mkdir(OUTPUT_DIR, { recursive: true });
}
