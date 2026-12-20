import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { defaultConfig } from '../src/core/config.js';
import { EXAMPLES_DIR, exampleChangeSet, listExamples } from '../src/examples.js';
import { renderTerminal } from '../src/report/terminal.js';
import { writeReports } from '../src/report/write.js';
import { runReview } from '../src/run.js';
import { pathToFileURL } from 'node:url';

const outDir = join(EXAMPLES_DIR, 'output');
const shotsDir = join(EXAMPLES_DIR, '..', 'docs', 'screenshots');
await mkdir(shotsDir, { recursive: true });

const browser = await chromium.launch();
try {
  for (const name of await listExamples()) {
    const changeSet = await exampleChangeSet(name);
    const result = await runReview(changeSet, { config: defaultConfig() });
    console.log(renderTerminal(result, false), '\n');
    const [html] = await writeReports(result, changeSet, outDir, ['html', 'md', 'json'], name);
    if (!html) continue;

    for (const scheme of ['light', 'dark'] as const) {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 1000 },
        colorScheme: scheme,
        deviceScaleFactor: 2,
      });
      await page.goto(pathToFileURL(html).href);
      await page.screenshot({ path: join(shotsDir, `${name}-${scheme}.png`) });
      await page.close();
    }
  }
} finally {
  await browser.close();
}
