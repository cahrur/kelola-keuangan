import { defineConfig } from 'vitest/config';

// Money tests compare against the old Date-based code, which depends on the
// local time zone. Pin it to WIB on every machine (works on Windows too, where
// `TZ=... vitest` in an npm script would not).
process.env.TZ = 'Asia/Jakarta';

export default defineConfig({
    test: {
        include: ['src/**/*.test.{js,jsx}'],
        environment: 'node',
    },
});
