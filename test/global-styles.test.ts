import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import postcss, { type AcceptedPlugin } from 'postcss';
import { describe, expect, test } from 'vitest';

const require = createRequire(import.meta.url);
const root = path.resolve(__dirname, '..');
const stylesheet = path.join(root, 'src/styles/globals.css');

/** Load the plugins the build uses, from postcss.config.cjs. */
function buildPlugins(): AcceptedPlugin[] {
  const { plugins } = require('../postcss.config.cjs') as {
    plugins: Record<string, object>;
  };
  return Object.entries(plugins).map(([name, options]) => require(name)(options));
}

function appMarkup(): string {
  const appDir = path.join(root, 'src/app');
  return readdirSync(appDir, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx'))
    .map((file) => readFileSync(path.join(appDir, file), 'utf8'))
    .join('\n');
}

describe('global stylesheet', () => {
  test('generates the utility classes the pages use', async () => {
    const { css } = await postcss(buildPlugins()).process(
      readFileSync(stylesheet, 'utf8'),
      { from: stylesheet },
    );
    const markup = appMarkup();

    for (const utility of ['max-w-4xl', 'rounded-2xl', 'bg-slate-950', 'space-y-8', 'text-sky-700']) {
      expect(markup).toContain(utility);
      expect(css).toContain(`.${utility}`);
    }

    // The design tokens from @theme, as used by src/app/ui and the layout.
    for (const utility of [
      'bg-surface', 'bg-subtle', 'border-line', 'border-line-strong', 'text-ink',
      'text-muted', 'bg-accent', 'bg-accent-soft', 'text-accent', 'bg-danger', 'text-danger',
      'bg-danger-soft', 'text-success', 'bg-success-soft',
    ]) {
      expect(markup).toContain(utility);
      expect(css).toContain(`.${utility}`);
    }
    expect(css).toContain('--color-page');
    expect(css).toMatch(/color-scheme:\s*light/);
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*3px solid/);
  }, 30_000);
});
