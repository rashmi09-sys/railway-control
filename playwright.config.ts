import { defineConfig, devices } from "@playwright/test";

const PORT = 3200;
const LOST_PORT = 3201;

// Runs against a production build (`next start`) in clearly-labelled mock mode.
// Set CHROME_PATH to use an installed Chrome instead of `npx playwright install chromium`.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1, // one server, one simulated Railway: tests share state on purpose
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    { command: `npx next start -p ${PORT}`, url: `http://localhost:${PORT}/api/health`, reuseExistingServer: false, env: serverEnv("happy") },
    // A second simulated Railway where the first start times out and is never applied.
    { command: `npx next start -p ${LOST_PORT}`, url: `http://localhost:${LOST_PORT}/api/health`, reuseExistingServer: false, env: serverEnv("lost-start") },
  ],
});

function serverEnv(scenario: string): Record<string, string> {
  return {
    RAILWAY_MODE: "mock",
    MOCK_SCENARIO: scenario,
    OWNER_PASSPHRASE: "e2e-owner-passphrase",
    SESSION_SECRET: "e2e-session-secret-0123456789abcdefghij",
  };
}
