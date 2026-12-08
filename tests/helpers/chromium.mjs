import { existsSync } from "node:fs";
import { chromium } from "playwright";

const SYSTEM_CHROMIUM_PATHS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
];

export function resolveChromiumExecutablePath() {
  if (process.env.SPARKBOX_TEST_CHROMIUM && existsSync(process.env.SPARKBOX_TEST_CHROMIUM)) {
    return process.env.SPARKBOX_TEST_CHROMIUM;
  }
  try {
    const bundled = chromium.executablePath();
    if (bundled && existsSync(bundled)) {
      return undefined;
    }
  } catch {
    // Fall back to system Chromium/Edge if Playwright browser cache is absent.
  }
  return SYSTEM_CHROMIUM_PATHS.find(existsSync);
}

export function launchChromium(options = {}) {
  const executablePath = options.executablePath ?? resolveChromiumExecutablePath();
  return chromium.launch({
    ...options,
    ...(executablePath ? { executablePath } : {})
  });
}

export function closeServer(server) {
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}
