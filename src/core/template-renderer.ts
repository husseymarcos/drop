import countdownJs from '../views/countdown.js' with { type: 'text' };
import downloadHtml from '../views/download.html' with { type: 'text' };
import expiredHtml from '../views/expired.html' with { type: 'text' };
import figtreeFont from '../views/fonts/figtree.woff2' with { type: 'file' };
import fredokaFont from '../views/fonts/fredoka.woff2' with { type: 'file' };
import fontsCss from '../views/fonts.css' with { type: 'text' };
import faviconSvg from '../views/favicon.svg' with { type: 'text' };
import notFoundHtml from '../views/not-found.html' with { type: 'text' };
import rootHtml from '../views/root.html' with { type: 'text' };
import ticketCss from '../views/ticket.css' with { type: 'text' };
import ticketJs from '../views/ticket.js' with { type: 'text' };
import uploadJs from '../views/upload.js' with { type: 'text' };

export type TemplateName = 'root' | 'download' | 'not-found' | 'expired';

export type TemplateContext = {
  filename?: string;
  size?: string;
  path?: string;
  expiresAt?: string;
};

const templates: Record<TemplateName, string> = {
  'root': asText(rootHtml),
  'download': asText(downloadHtml),
  'not-found': asText(notFoundHtml),
  'expired': asText(expiredHtml),
};

type StaticAsset = { body: string | Blob; contentType: string };

const cssType = 'text/css; charset=utf-8';
const scriptType = 'application/javascript; charset=utf-8';

export const staticAssets = new Map<string, StaticAsset>([
  ['/_/fonts.css', { body: asText(fontsCss), contentType: cssType }],
  ['/_/ticket.css', { body: asText(ticketCss), contentType: cssType }],
  ['/_/countdown.js', { body: asText(countdownJs), contentType: scriptType }],
  ['/_/ticket.js', { body: asText(ticketJs), contentType: scriptType }],
  ['/_/upload.js', { body: asText(uploadJs), contentType: scriptType }],
  ['/_/favicon.svg', { body: asText(faviconSvg), contentType: 'image/svg+xml' }],
  ['/_/fonts/figtree.woff2', { body: Bun.file(figtreeFont), contentType: 'font/woff2' }],
  ['/_/fonts/fredoka.woff2', { body: Bun.file(fredokaFont), contentType: 'font/woff2' }],
]);

const LONG_NAME_LENGTH = 16;

export function renderTemplate(name: TemplateName, context: TemplateContext): string {
  const filename = context.filename ?? '';
  const values: Record<string, string> = {
    FILENAME: escapeHtml(filename),
    BREAKABLE_FILENAME: breakableName(filename),
    NAME_CLASS: filename.length > LONG_NAME_LENGTH ? 'is-long' : '',
    EXTENSION: extensionLabel(filename),
    SIZE: escapeHtml(context.size ?? ''),
    PATH: escapeHtml(context.path ?? ''),
    EXPIRES_AT: escapeHtml(context.expiresAt ?? ''),
  };
  return templates[name].replace(/{{([A-Z_]+)}}/g, (_, key: string) => values[key] ?? '');
}

export function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export function renderNotFound(): Response {
  return htmlResponse(renderTemplate('not-found', {}), 404);
}

export function renderExpired(): Response {
  return htmlResponse(renderTemplate('expired', {}), 410);
}

function extensionLabel(filename: string): string {
  return (filename.match(/\.([a-z0-9]{1,4})$/i)?.[1] ?? 'file').toUpperCase();
}

function breakableName(filename: string): string {
  return filename.split(/(?=[_.-])/).map(escapeHtml).join('<wbr>');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function asText(module: unknown): string {
  return module as string;
}
