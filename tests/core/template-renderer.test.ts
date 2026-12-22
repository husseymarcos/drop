import { describe, expect, it } from 'bun:test';
import { renderTemplate } from '../../src/core/template-renderer.ts';

describe('renderTemplate', () => {
  it('substitutes placeholders in download template', () => {
    const html = renderTemplate('download', {
      filename: 'report.pdf',
      size: '2.4 MB',
      path: '/swift-wave',
      expiresAt: '2030-01-01T00:00:00.000Z',
    });
    expect(html).toContain('report.pdf');
    expect(html).toContain('2.4 MB');
    expect(html).toContain('/swift-wave');
    expect(html).toContain('2030-01-01T00:00:00.000Z');
    expect(html).not.toMatch(/{{[A-Z_]+}}/);
  });

  it('leaves empty strings for missing context keys', () => {
    const html = renderTemplate('not-found', {});
    expect(html).not.toMatch(/{{[A-Z_]+}}/);
  });

  it('names the file type on the ticket', () => {
    const labelFor = (filename: string): string | undefined =>
      renderTemplate('download', { filename }).match(/data-extension="([^"]*)"/)?.[1];

    expect(labelFor('report.pdf')).toBe('PDF');
    expect(labelFor('photos.tar')).toBe('TAR');
    expect(labelFor('Makefile')).toBe('FILE');
    expect(labelFor('notes.something')).toBe('FILE');
  });

  it('lets long names wrap at their separators and stay escaped', () => {
    const html = renderTemplate('download', { filename: 'q4_report_<b>final</b>-v7.pdf' });

    expect(html).toContain('q4<wbr>_report<wbr>_&lt;b&gt;final&lt;/b&gt;<wbr>-v7<wbr>.pdf');
    expect(html).not.toContain('<b>final');
    expect(html).toContain('class="is-long"');
    expect(renderTemplate('download', { filename: 'report.pdf' })).not.toContain('class="is-long"');
  });

  it('shows names that contain replacement patterns or placeholders as they are', () => {
    const html = renderTemplate('download', { filename: '$&{{SIZE}}.txt', size: '3 KB' });

    expect(html).toContain('<title>$&amp;{{SIZE}}.txt · Drop</title>');
  });
});
