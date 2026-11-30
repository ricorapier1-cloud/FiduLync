import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const appRoot = join(root, 'app');
const publicRoot = join(root, 'public');

function walk(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function normalizeRoute(path) {
  const clean = path.replace(/\/$/, '') || '/';
  return clean.split('/').filter(Boolean);
}

function routeMatches(pattern, target) {
  const p = normalizeRoute(pattern);
  const t = normalizeRoute(target);
  let i = 0;
  for (let j = 0; j < p.length; j += 1) {
    const segment = p[j];
    if (/^\[\[\.\.\..+\]\]$/.test(segment)) return true;
    if (/^\[\.\.\..+\]$/.test(segment)) return t.length >= i + 1;
    if (/^\[.+\]$/.test(segment)) {
      if (!t[i]) return false;
      i += 1;
      continue;
    }
    if (segment !== t[i]) return false;
    i += 1;
  }
  return i === t.length;
}

test('all literal internal navigation targets resolve to an App Router route or public asset', () => {
  const files = walk(appRoot);
  const routes = files.flatMap((file) => {
    const name = file.split(/[\\/]/).at(-1) ?? '';
    if (!/^page\.(tsx|ts|jsx|js)$/.test(name) && !/^route\.(ts|js)$/.test(name)) return [];
    const relativePath = relative(appRoot, file).replace(/\\/g, '/');
    const directory = relativePath.replace(/(^|\/)(page|route)\.(tsx|ts|jsx|js)$/, '');
    const segments = directory.split('/').filter(Boolean).filter((segment) => !/^\(.+\)$/.test(segment));
    return ['/' + segments.join('/')];
  });
  const violations = [];
  const pattern = /(?:href\s*=\s*|router\.(?:push|replace)\s*\(\s*|redirect\s*\(\s*)['"](\/[^'"?#]*)/g;
  for (const file of files.filter((item) => /\.(tsx|ts|jsx|js)$/.test(item))) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(pattern)) {
      const target = match[1];
      if (target.startsWith('/_next/')) continue;
      if (/\.[a-z0-9]{2,8}$/i.test(target)) {
        if (!existsSync(join(publicRoot, target.slice(1)))) violations.push({ file: relative(root, file), target });
        continue;
      }
      if (!routes.some((route) => routeMatches(route, target))) {
        violations.push({ file: relative(root, file), target });
      }
    }
  }
  assert.deepEqual(violations, [], 'Broken internal navigation targets: ' + JSON.stringify(violations));
});

test('MT5 Account Link returns to the canonical desk route', () => {
  const page = readFileSync(join(appRoot, 'accounts/page.tsx'), 'utf8');
  assert.match(page, /href="\/"[^>]*>\s*Return to Desk/);
  assert.doesNotMatch(page, /href="\/desk"[^>]*>\s*Return to Desk/);
});
