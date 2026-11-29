const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Browsers sent "&" for "%26" in an image folder name, Cloudflare redirected
// back to "%26", and the images never loaded (redirect loop, 2026-11-29).
// Keep every published path free of characters that URLs must escape.
const ROOT = path.join(__dirname, '..', 'New Perfection');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    out.push(full);
    if (entry.isDirectory()) walk(full, out);
  }
  return out;
}

test('published file and folder names contain no & % # ? + or quote characters', () => {
  const bad = walk(ROOT).map((full) => path.relative(ROOT, full)).filter((rel) => /[&%#?+'"]/.test(rel));
  assert.deepEqual(bad, []);
});
