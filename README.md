# Airbnb Reviews Scraper

Download Airbnb guest reviews for one or more listings, summarize them with AI, and open a readable HTML report in your browser. You can also compare several listings side by side to help decide which one to book.

No coding experience required — you only need to copy and paste a few commands into Terminal (Mac) or Command Prompt (Windows).

---

## What you get

For each listing, the tool creates files in the `output` folder:

| File | What it is |
|------|------------|
| `{roomId}.html` | **The report** — open this in your browser. Summaries, topic scores, and quoted reviews. |
| `{roomId}_reviews.json` | Raw review data (author, date, rating, text). |
| `{roomId}_analysis.json` | AI analysis (topics, sentiment, worst aspects). |
| `{roomId}_meta.json` | Listing title and image URL. |

When comparing listings:

| File | What it is |
|------|------------|
| `compare.html` | Side-by-side comparison report (opens automatically). |
| `compare_analysis.json` | AI comparison data. |

---

## Before you start

You will need:

1. **This project folder** on your computer (download or clone the repo).
2. **Bun** — a small program that runs the scraper. [Install Bun](https://bun.com/docs/installation) (one-time).
3. **An API key** for AI analysis — either:
   - **Gemini** (free tier): [Google AI Studio](https://aistudio.google.com/)
   - **OpenRouter**: [openrouter.ai](https://openrouter.ai/) (same model: `google/gemini-3-flash-preview`)
4. **Internet connection** while downloading reviews and analyzing.

---

## One-time setup

Do these steps once after you have the project folder.

### 1. Install Bun

**Mac** — open Terminal (search “Terminal” in Spotlight), then paste:

```bash
curl -fsSL https://bun.sh/install | bash
```

Close and reopen Terminal, then check it worked:

```bash
bun --version
```

You should see a version number (for example `1.3.14`).

**Windows** — follow the install steps on [bun.com/docs/installation](https://bun.com/docs/installation), then open Command Prompt or PowerShell and run `bun --version`.

### 2. Go to the project folder

In Terminal, type `cd ` (with a space at the end), then **drag the project folder** into the Terminal window and press Enter.  
Or type the path manually, for example:

```bash
cd ~/Downloads/airbnb-reviews-scraper
```

### 3. Install dependencies

```bash
bun install
```

### 4. Add your API keys

Copy the example env file and fill in your keys:

```bash
cp .env.example .env
```

Then edit `.env`:

```
GEMINI_API_KEY=your-gemini-key-here
OPENROUTER_API_KEY=your-openrouter-key-here
LLM_PROVIDER=gemini
```

- Get a free Gemini key from [Google AI Studio](https://aistudio.google.com/).
- Get an OpenRouter key from [openrouter.ai](https://openrouter.ai/).
- Set `LLM_PROVIDER` to `gemini` (default) or `openrouter`.

You only need the key for the provider you use, but you can keep both configured and switch anytime.

Do not share your `.env` file or commit it to git.

---

## Find the listing ID (room ID)

Every Airbnb listing has a numeric ID in its URL.

Example URL:

```
https://www.airbnb.com.au/rooms/42879191
```

The room ID is **`42879191`** — the long number after `/rooms/`.

Copy that number; you will use it in the commands below.

---

## How to run

Always run commands from the project folder (the same place you ran `bun install`).

### Scrape, analyze, and open the report (most common)

Replace `42879191` with your listing’s room ID:

```bash
bun run index.ts 42879191
```

What happens:

1. The tool downloads all reviews directly from Airbnb's API (usually a few seconds, even for listings with many reviews).
2. Reviews are saved under `output/`.
3. AI analyzes themes (noise, cleanliness, location, etc.).
4. On Mac, the HTML report opens automatically in your default browser.

To process **several listings in one go**:

```bash
bun run index.ts 42879191 43131942 1375446564531576368
```

### Compare multiple listings

Scrape, analyze, and compare in one command:

```bash
bun run index.ts 42879191 43131942 1375446564531576368 --compare-listings
```

This processes each listing, then opens `output/compare.html`.

To compare listings you have already processed:

```bash
bun run index.ts --compare-listings
```

This uses every analysis already in `output/`. To compare only specific listings:

```bash
bun run index.ts --compare-listings 42879191 43131942
```

### Re-run AI analysis without downloading again

If you already have `{roomId}_reviews.json` and only want a fresh analysis:

```bash
bun run index.ts --analyze 42879191
```

### Regenerate the HTML report only

If reviews and analysis files already exist:

```bash
bun run index.ts --report 42879191
```

### Choose LLM provider

By default the tool uses Gemini. To use OpenRouter for a single run:

```bash
bun run index.ts --provider openrouter 42879191
```

Or set `LLM_PROVIDER=openrouter` in `.env` to make OpenRouter the default.

### See all options

```bash
bun run index.ts --help
```

---

## Opening reports manually

Reports live in the `output` folder inside the project.

- **Mac:** double-click `{roomId}.html` or `compare.html`, or run `open output/42879191.html` in Terminal.
- **Windows:** double-click the `.html` file in File Explorer.

---

## Troubleshooting

### `GEMINI_API_KEY is not set` or `OPENROUTER_API_KEY is not set`

Create or fix the `.env` file in the project root (see [step 4](#4-add-your-api-keys)). Make sure the line has no extra spaces around `=`, and that the key matches the provider you selected.

### `bun: command not found`

Bun is not installed or Terminal was not restarted after install. Run the Bun install command again, close Terminal, open a new window, and try `bun --version`.

### Downloading finds zero reviews or fails

The tool reads reviews from Airbnb's public API, refreshing its access key automatically when it expires. If it still fails:

1. Double-check the room ID is correct and the listing opens in your normal browser.
2. Try again in a minute — Airbnb occasionally rate-limits rapid requests.
3. Delete `output/.airbnb-api-key.txt` to force a fresh key on the next run.

### Analysis failed but the download worked

Your API key may be invalid or you may have hit a usage limit. Check your key and quota in [Google AI Studio](https://aistudio.google.com/). You can re-analyze later with:

```bash
bun run index.ts --analyze 42879191
```

### Wrong folder / `Cannot find module`

Run `cd` to the project folder (where `index.ts` and `package.json` are) before any `bun` command.

---

## For developers

Built with [Bun](https://bun.com) and the [Gemini API](https://ai.google.dev/gemini-api/docs) or [OpenRouter](https://openrouter.ai) (model: `gemini-3-flash-preview`). Topic seeds and model can be changed in `index.ts`.

Reviews are fetched directly from Airbnb's public `StaysPdpReviewsQuery` API (`airbnb-api.ts`) — no browser needed. The access key is scraped from the listing page, cached in `output/.airbnb-api-key.txt`, and re-fetched automatically when it stops working.

`cdp-capture.ts` is a [Playwright](https://playwright.dev)-based diagnostic that drives a real browser with CDP network logging to inspect Airbnb's under-the-hood requests — useful if the API shape changes. It needs the browser installed once:

```bash
bunx playwright install chromium
```

Run it with `bun run cdp-capture.ts <roomId>`.
