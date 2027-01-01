# Time Tracker

A minimalist, offline-first stopwatch with a memory. Built with vanilla TypeScript, HTML, CSS, and Vite — no backend, no accounts, no runtime dependencies.

## Features

- **Focused stopwatch**: Enter a tag (with automatic first-letter capitalization and optional browser voice input), start the timer, pause, resume, and end. Only one session runs at a time, and the tag stays locked until the session ends.
- **Keyboard shortcuts** (also viewable in-app via the `?` button):
  - `/` — Focus the tag input with the cursor at the end of existing text.
  - `Enter` — Start the timer (when idle and a tag is entered).
  - `Space` — Pause / resume the active session (prevents page scrolling).
  - `E` — End and save the current session.
  - `S` — Open / close Statistics (preserving the selected period).
  - `Ctrl + Shift + D` — Toggle voice input via the browser's native Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`). Note: Chrome and some Chromium browsers may reserve `Ctrl + Shift + D` for bookmarking all tabs and intercept it before the page receives the event — in that case, use the microphone button beside the tag input as the reliable fallback.
  - `Esc` — Close overlays / stop voice recognition (never ends or deletes a session).
- **Timestamp-accurate tracking**: Uses `Date.now()` intervals as the source of truth (`setInterval` only refreshes the display), so time stays accurate across background tabs, sleep, page reloads, and browser restarts.
- **Floating Picture-in-Picture timer**: On Chromium browsers supporting the Document Picture-in-Picture API (Chrome, Brave, Edge over HTTPS/localhost), starting a session via **Start** or **`Enter`** automatically opens a compact floating stopwatch synced in real time with pause, resume, end, return-to-app, and keyboard shortcuts. Closing the floating window never stops the timer, and a subtle **Float** button lets you reopen it manually while a session is active. Unsupported browsers continue working normally in-page.
- **Statistics dashboard**: Explore **Day**, **Week** (Monday start), **Month**, and **Year** views with date navigation (future periods disabled), all-time and period duration summaries, a consistent-color donut chart, a stacked SVG activity bar chart with an active-bucket average line and tooltips, and grouped session history cards. Handles active sessions, paused-time exclusion, midnight/year crossings, local timezones, DST transitions, and case/whitespace-insensitive tag grouping.
- **Local persistence & backup**: Saves all history and active session state in `localStorage`, with JSON export and validated import (preview + merge or replace — never silently overwrites existing data).
- **Offline-ready**: Self-contained assets with no external requests and a lightweight service worker registered in production builds.

## Project structure

```text
src/
  types.ts        Core session and statistics types
  timer.ts        Session lifecycle (start, pause, resume, end) & HH:MM:SS formatting
  aggregation.ts  Local date ranges, interval overlap math, tag grouping & formatting
  storage.ts      localStorage persistence, schema validation, JSON export/import
  ui.ts           Minimal DOM rendering, events, and statistics panel
  styles.css      Tokyo Night inspired dark theme
  main.ts         App bootstrap and service worker registration
tests/
  timer.test.ts
  aggregation.test.ts
  storage.test.ts
public/
  sw.js           Lightweight offline asset cache
.github/workflows/
  deploy.yml      Automatic GitHub Pages deployment
```

## Local development

Prerequisites: Node.js 20+ and npm.

```bash
# Install dependencies
npm install

# Start the development server
npm run dev

# Run unit tests
npm test

# Type-check and build for production
npm run build

# Preview the production build locally
npm run preview
```

## Deploying to GitHub Pages

Vite is configured with `base: './'`, so the compiled bundle works seamlessly at both root domains and GitHub Pages repository subpaths (`https://<username>.github.io/<repo>/`).

1. Push this repository to GitHub with your default branch named `main`.
2. Open **Settings → Pages** in your GitHub repository.
3. Under **Build and deployment → Source**, select **GitHub Actions**.
4. Push to `main` (or trigger the **Deploy to GitHub Pages** workflow manually from the **Actions** tab).

The workflow installs dependencies, runs the test suite, builds the production bundle into `dist/`, and publishes it to GitHub Pages.

