'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

test('lash removal line is set in capitals via the le-removal class', () => {
  const html = readFileSync('New Perfection/services/lash-extensions/index.html', 'utf8');
  const css = readFileSync('New Perfection/css/type-case.css', 'utf8');
  assert.match(html, /<p class="le-removal">Lash removal <strong>\$30<\/strong><\/p>/);
  assert.match(css, /\.le-service-foot p\.le-removal\s*\{[^}]*text-transform:\s*uppercase/);
});
