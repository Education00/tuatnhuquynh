import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import test from 'node:test'

test('storefront templates, styles and scripts do not display the former shop name', () => {
  const files = globSync(['**/*.html', 'assets/css/**/*.css', 'assets/js/**/*.{js,mjs}', 'assets/**/*.svg'],
    { exclude: ['node_modules/**', 'assets/vendor/**'] })
  assert.ok(files.includes('gioi-thieu/index.html'))
  // Previously saved frame selections use a private browser storage key.
  const oldBrand = /\bup[ ._-]*locket(?!-preview-frame\b)/i
  for (const file of files) {
    const content = readFileSync(file, 'utf8').normalize('NFC')
    assert.ok(!oldBrand.test(file) && !oldBrand.test(content), file)
    assert.doesNotMatch(content, /\bhữu\s+anh\b/iu, file)
  }
})
