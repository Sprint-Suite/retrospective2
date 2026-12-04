const { defineConfig, devices } = require('@playwright/test');
const os = require('os');
const path = require('path');

const port = Number.parseInt(process.env.PLAYWRIGHT_PORT || '3101', 10);
const baseUrl = `http://127.0.0.1:${port}`;
const dataDir = path.join(os.tmpdir(), `retro-e2e-${port}`);
const localBrowserLibs = path.join(
  __dirname,
  '.playwright-libs',
  'extract',
  'usr',
  'lib',
  'x86_64-linux-gnu',
);

module.exports = defineConfig({
  testDir: './tests/e2e',
  // One server and one creation limiter serve every test, so files run one at a time.
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: baseUrl,
    trace: 'retain-on-failure',
    launchOptions: {
      env: {
        ...process.env,
        LD_LIBRARY_PATH: [localBrowserLibs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
      },
    },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: /board-touch\.spec\.js/,
    },
    {
      name: 'ipad',
      use: { ...devices['iPad Pro 11'], hasTouch: true },
      testMatch: /board-(touch|retro)\.spec\.js/,
    },
    ...(process.env.PERF
      ? [
          {
            name: 'firefox',
            use: { ...devices['Desktop Firefox'] },
            testMatch: /board-perf\.spec\.js/,
          },
        ]
      : []),
    ...(process.env.PW_WEBKIT
      ? [
          {
            name: 'webkit',
            use: { ...devices['Desktop Safari'] },
            testMatch: /board-(canvas|editor)\.spec\.js/,
          },
        ]
      : []),
  ],
  webServer: {
    command: `rm -rf ${JSON.stringify(dataDir)} && node server.js`,
    url: `${baseUrl}/health`,
    reuseExistingServer: false,
    timeout: 15000,
    env: {
      // Keeps a developer's own env file out of the test server.
      RETRO_ENV_FILE: '/dev/null',
      NODE_ENV: 'test',
      PORT: String(port),
      PUBLIC_ORIGIN: baseUrl,
      WHITEBOARD_DB_PATH: path.join(dataDir, 'whiteboard.db'),
      RETRO_TOKEN_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      CREATE_LIMIT_PER_HOUR: '1000',
      // Cloudflare's always-pass test keys; its test secret reports hostname example.com.
      TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      TURNSTILE_EXPECTED_HOSTNAME: 'example.com',
    },
  },
});
