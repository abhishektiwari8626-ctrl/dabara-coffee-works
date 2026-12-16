import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/microsoft-edge',
].filter(Boolean);

/** Path to an installed Chromium-family browser, or null. No browser is ever downloaded. */
export function findBrowser() {
  // Test hook: pretend no browser is installed (used to prove that verify:tags refuses to run without one).
  if (process.env.HARNESS_NO_BROWSER === '1') return null;
  return CANDIDATES.find((p) => existsSync(p)) ?? null;
}

export async function launchBrowser(options = {}) {
  const executablePath = findBrowser();
  if (!executablePath) throw new Error('No Chrome, Edge or Chromium found. Set CHROME_PATH to a browser executable.');
  return chromium.launch({ executablePath, headless: true, ...options });
}
