const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

const template = path.resolve(__dirname, '../../../templates/dimm-city/index.html');

// In forced colours the browser draws a solid backplate behind text over an image, so the Dimm City
// template hides its cover art and shade there: header and hero text sit on Canvas.
describe('Dimm City template in forced colours', function() {
    this.timeout(30000);
    let browser;
    before(async function() {
        browser = await chromium.launch({
            ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
            headless: true, chromiumSandbox: true
        });
    });
    after(async function() { if (browser) await browser.close(); });

    for (const colorScheme of ['light', 'dark']) {
        it(`draws no cover art behind text in a ${colorScheme} forced theme`, async function() {
            const page = await browser.newPage({ forcedColors: 'active', colorScheme });
            await page.goto(pathToFileURL(template).href);
            assert.equal(await page.locator('.world').isVisible(), false);
            await page.emulateMedia({ forcedColors: 'none' });
            assert.equal(await page.locator('.world').isVisible(), true);
            await page.close();
        });
    }
});
