/**
 * make.mjs — redraws assets/people from Nearo's 3D people. See README.md.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const nearo = process.argv[2] && resolve(process.argv[2]);
if (!nearo) {
    console.error('Usage: node tools/people/make.mjs /path/to/nearo');
    process.exit(1);
}
const { chromium } = createRequire(join(nearo, 'package.json'))('playwright');

const SITE = 'http://people.local';
const fileFor = path => {
    if (path === '/cubes.js') return join(HERE, 'cubes.js');
    if (path.startsWith('/vendor/')) return join(nearo, 'node_modules/three/build', path.slice(8));
    return join(nearo, 'public', path);
};

const browser = await chromium.launch();
const page = await browser.newPage();
page.on('pageerror', e => console.error(e.message));
await page.route(`${SITE}/**`, route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
    return route.fulfill({ contentType: 'text/javascript', body: readFileSync(fileFor(pathname)) });
});
await page.goto(SITE);
for (const who of ['black', 'white']) {
    const url = await page.evaluate(async name => (await import('/cubes.js')).sheet(name), who);
    const file = join(HERE, '../../assets/people', `${who}.webp`);
    writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
    console.log(`Drew ${file}`);
}
await browser.close();
