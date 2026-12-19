import { defineConfig } from 'cypress';

export default defineConfig({
  allowCypressEnv: false,
  video: false,
  screenshotOnRunFailure: true,
  screenshotsFolder: 'cypress/screenshots',
  e2e: {
    baseUrl: process.env.CYPRESS_BASE_URL || 'http://127.0.0.1:4173',
    specPattern: 'tests/e2e/**/*.cy.{js,mjs}',
    supportFile: false,
    fixturesFolder: false,
    downloadsFolder: 'cypress/downloads',
    videoFolder: 'cypress/videos',
    defaultCommandTimeout: 8000,
  },
});
