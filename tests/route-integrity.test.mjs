import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const appRoot = join(root, 'app');
const sourceRoots = ['app', 'components'];

function filesUnder(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? filesUnder(path) : /\.(?:tsx|ts|jsx|js)$/.test(name) ? [path] : [];
  });
}

function routeFromPage(path) {
  const rel = relative(appRoot, path).replace(/\\/g, '/').replace(/\/page\.(?:tsx|ts|jsx|js)$/, '');
  const segments = rel.split('/').filter((segment) => segment && !/^\([^/]+\)$/.test(segment));
  return '/' + segments.map((segment) => /^\[\.\.\./.test(segment) ? '*' : /^\[/.test(segment) ? ':' + segment.slice(1, -1) : segment).join('/');
}

function matchesRoute(path, routes) {
  const target = path.replace(/\/$/, '') || '/';
  const parts = target.split('/').filter(Boolean);
  return routes.some((route) => {
    const routeParts = route.split('/').filter(Boolean);
    if (routeParts.length !== parts.length && routeParts.at(-1) !== '*') return false;
    return routeParts.every((part, index) => part === '*' || part.startsWith(':') || part === parts[index]);
  });
}

test('all literal internal navigation links resolve to an app page or public asset', () => {
  const pages = filesUnder(appRoot).filter((path) => /\/page\.(?:tsx|ts|jsx|js)$/.test(path));
  const routes = pages.map(routeFromPage);
  const sourceFiles = sourceRoots.flatMap((directory) => filesUnder(join(root, directory)));
  const missing = [];
  for (const file of sourceFiles) {
    const source = readFileSync(file, 'utf8');
    const matches = [
      ...source.matchAll(/(?:href\s*=\s*["']|href\s*=\s*\{\s*["'])(\/(?!\/)[^"'{}]*)["']/g),
      ...source.matchAll(/(?:router\.(?:push|replace)|redirect)\(\s*["'](\/(?!\/)[^"'{}]*)["']/g),
    ];
    for (const match of matches) {
      const href = match[1];
      const path = href.split(/[?#]/, 1)[0] || '/';
      if (path.startsWith('/api/') || path.startsWith('/_next/')) continue;
      if (existsSync(join(root, 'public', path.replace(/^\//, '')))) continue;
      if (!matchesRoute(path, routes)) missing.push(relative(root, file) + ' -> ' + href);
    }
  }
  assert.deepEqual(missing, [], 'Broken internal navigation: ' + missing.join('; '));
});

test('MT5 Account Link returns to the canonical desk root, never the retired /desk route', () => {
  const page = readFileSync(join(appRoot, 'accounts/page.tsx'), 'utf8');
  assert.match(page, /<Link href="\/"[^>]*>[\s\S]*?Return to Desk/);
  assert.doesNotMatch(page, /href=["']\/desk["']/);
});
