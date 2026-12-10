// End-to-end tests: the real Go backend, a real PostgreSQL database and the
// production web build, driven through Chromium.
//
// Run:   E2E_DB_NAME=kk_e2e E2E_DB_USER=<user> npm run test:e2e
//
// The database must be a throwaway one. Tests never delete anything, but they
// add a fresh user with thousands of transactions on every run.
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT || 8765);
const BASE_URL = `http://127.0.0.1:${PORT}`;

if (!process.env.E2E_DB_NAME) {
    throw new Error('E2E_DB_NAME is not set. Point it at a throwaway database, e.g. E2E_DB_NAME=kk_e2e');
}

export default defineConfig({
    testDir: '.',
    globalSetup: './global-setup.js',
    fullyParallel: false,
    workers: 1, // one shared seeded account; refresh-token rotation is per session
    timeout: 120_000,
    expect: { timeout: 15_000 },
    reporter: [['list']],
    use: {
        baseURL: BASE_URL,
        timezoneId: 'Asia/Jakarta',
        locale: 'id-ID',
        serviceWorkers: 'block',
        trace: 'retain-on-failure',
        ...devices['Pixel 7'], // the app is used on phones
    },
    webServer: {
        command: process.env.E2E_SERVER_CMD || 'go -C backend build -o ../e2e/.bin/kk-server ./cmd/server && ./e2e/.bin/kk-server',
        cwd: '..',
        url: `${BASE_URL}/health`,
        reuseExistingServer: false,
        timeout: 180_000,
        stdout: 'ignore',
        stderr: 'pipe',
        env: {
            APP_PORT: String(PORT),
            APP_ENV: 'development',
            DB_HOST: process.env.E2E_DB_HOST || 'localhost',
            DB_PORT: process.env.E2E_DB_PORT || '5432',
            DB_NAME: process.env.E2E_DB_NAME,
            DB_USER: process.env.E2E_DB_USER || 'postgres',
            DB_PASS: process.env.E2E_DB_PASS || '',
            JWT_SECRET: 'e2e-only-secret-not-for-production-0123456789',
            CORS_ORIGINS: BASE_URL,
            TURNSTILE_SECRET_KEY: '',
            AI_API_KEY: '',
            RATE_LIMIT_MAX: '100000',
            AUTH_RATE_LIMIT_MAX: '100000',
        },
    },
});
