const REPOSITORY_INSTALLER = 'https://raw.githubusercontent.com/husseymarcos/drop/main/install.sh';

export function fillSiteUrls(html: string, domain: string | undefined): string {
  const siteUrl = domain ? `https://${domain}` : '';
  const installUrl = domain ? `${siteUrl}/install.sh` : REPOSITORY_INSTALLER;
  return html
    .replaceAll('{{SITE_URL}}', siteUrl)
    .replaceAll('{{INSTALL_URL}}', installUrl);
}
