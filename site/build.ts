import { cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fillSiteUrls } from './fill-site-urls.ts';

const siteDirectory = import.meta.dir;
const outputDirectory = join(siteDirectory, '..', 'out', 'site');
const pages = ['index.html', 'sample.html'];

await rm(outputDirectory, { recursive: true, force: true });
await Bun.build({
  entrypoints: pages.map((page) => join(siteDirectory, page)),
  outdir: outputDirectory,
  publicPath: '/',
  minify: true,
});

const productionDomain = process.env.VERCEL_PROJECT_PRODUCTION_URL;
for (const page of pages) {
  const pagePath = join(outputDirectory, page);
  await Bun.write(pagePath, fillSiteUrls(await Bun.file(pagePath).text(), productionDomain));
}

await cp(join(siteDirectory, 'public'), outputDirectory, { recursive: true });
await cp(join(siteDirectory, '..', 'install.sh'), join(outputDirectory, 'install.sh'));
