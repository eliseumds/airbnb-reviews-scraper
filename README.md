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
3. **A Gemini API key** — used for AI analysis. You can get a free key from [Google AI Studio](https://aistudio.google.com/). Keep it private.
4. **Internet connection** while scraping and analyzing.

Optional: an Airbnb account cookie if scraping fails (see [Troubleshooting](#troubleshooting)).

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

### 4. Install the browser used for scraping

```bash
bunx playwright install chromium
```

This downloads a Chrome-based browser Playwright uses in the background. It only needs to be done once.

### 5. Add your Gemini API key

1. Open [Google AI Studio](https://aistudio.google.com/) and sign in with a Google account.
2. Click **Get API key** (or go to **API keys** in the menu) and create a key.
3. In the project folder, create a file named `.env` (note the dot at the start) with this single line:

```
GEMINI_API_KEY=your-key-here
```

Replace `your-key-here` with the key from AI Studio.

**Mac — quick way in Terminal** (replace the key):

```bash
echo 'GEMINI_API_KEY=your-key-here' > .env
```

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

1. A browser runs in the background and loads all reviews (may take a few minutes for listings with many reviews).
2. Reviews are saved under `output/`.
3. AI analyzes themes (noise, cleanliness, location, etc.).
4. On Mac, the HTML report opens automatically in your default browser.

To process **several listings in one go**:

```bash
bun run index.ts 42879191 43131942 1375446564531576368
```

### Compare multiple listings

First scrape and analyze each listing (see above). Then:

```bash
bun run index.ts --compare-listings
```

This uses every analysis already in `output/`. To compare only specific listings:

```bash
bun run index.ts --compare-listings 42879191 43131942
```

The comparison report opens as `output/compare.html`.

### Re-run AI analysis without scraping again

If you already have `{roomId}_reviews.json` and only want a fresh analysis:

```bash
bun run index.ts --analyze 42879191
```

### Regenerate the HTML report only

If reviews and analysis files already exist:

```bash
bun run index.ts --report 42879191
```

### Watch the browser while scraping (debugging)

```bash
bun run index.ts --headed 42879191
```

Useful if scraping fails or you want to see what the tool is doing.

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

### `GEMINI_API_KEY is not set`

Create or fix the `.env` file in the project root (see [step 5](#5-add-your-gemini-api-key)). Make sure the line has no extra spaces around `=`.

### `bun: command not found`

Bun is not installed or Terminal was not restarted after install. Run the Bun install command again, close Terminal, open a new window, and try `bun --version`.

### Scraping finds zero reviews or times out

Airbnb sometimes blocks automated access. Try:

1. `--headed` so you can see the page: `bun run index.ts --headed 42879191`
2. Log into Airbnb in your normal browser, export cookies, and paste them into `COOKIE_STRING` near the top of `index.ts` (ask a technical friend if you are unsure how to copy cookies).

### Playwright / browser errors

Re-run:

```bash
bunx playwright install chromium
```

### Analysis failed but scraping worked

Your API key may be invalid or you may have hit a usage limit. Check your key and quota in [Google AI Studio](https://aistudio.google.com/). You can re-analyze later with:

```bash
bun run index.ts --analyze 42879191
```

### Wrong folder / `Cannot find module`

Run `cd` to the project folder (where `index.ts` and `package.json` are) before any `bun` command.

---

## For developers

Built with [Bun](https://bun.com), [Playwright](https://playwright.dev), and the [Gemini API](https://ai.google.dev/gemini-api/docs) (model: `gemini-3-flash-preview`). Topic seeds and model can be changed in `index.ts`.
