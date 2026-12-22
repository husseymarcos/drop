import { describe, expect, it } from 'bun:test';
import { fillSiteUrls } from '../../site/fill-site-urls.ts';

const page = '<link rel="canonical" href="{{SITE_URL}}/"><code>curl -fsSL {{INSTALL_URL}} | sh</code>';

describe('fillSiteUrls', () => {
  it('serves the installer from the production domain', () => {
    expect(fillSiteUrls(page, 'usedrop.example')).toBe(
      '<link rel="canonical" href="https://usedrop.example/"><code>curl -fsSL https://usedrop.example/install.sh | sh</code>',
    );
  });

  it('falls back to the installer on GitHub when there is no domain', () => {
    expect(fillSiteUrls(page, undefined)).toContain(
      'curl -fsSL https://raw.githubusercontent.com/husseymarcos/drop/main/install.sh | sh',
    );
  });
});
