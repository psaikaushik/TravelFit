/** Check the modules Metro actually shipped, including compiled SVG imports. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { parseSync } = require('@babel/core')
const { transform } = require('@svgr/core')

function checkBundle({ sources, sourcesContent }) {
  assert.ok(sources.length > 0 && sources.length === sourcesContent.length, 'Expected a complete Metro source map')
  const paths = sources.map(source => source.replaceAll('\\', '/'))
  const excluded = [
    'css-what', 'domutils', 'decode-uri-component', 'lodash.pick',
    '@stripe/stripe-react-native', 'react-native-iap'
  ]
  for (const name of excluded) {
    assert.ok(!paths.some(p => p.includes('node_modules/' + name + '/')), 'Found excluded module ' + name)
  }
  assert.ok(!paths.some(p => p.endsWith('scripts/ios-simulator-fixture.js')), 'Found simulator fixtures')
  const getSource = file => {
    const index = paths.findIndex(p => p.endsWith(file))
    assert.ok(index >= 0 && sourcesContent[index], 'Missing ' + file)
    return sourcesContent[index]
  }

  const parse = src => parseSync(src, {
    configFile: false, babelrc: false, parserOpts: { plugins: ['jsx'] }
  }).program.body
  const shapes = new Set()
  for (const declaration of parse(getSource('src/compat/iconElements.js'))) {
    for (const specifier of declaration.specifiers) shapes.add(specifier.exported.name)
  }
  assert.ok(shapes.has('default'), 'SVG icons require a default export')
  const nativeIcons = getSource('native-base/src/components/primitives/Icon/nbSvg.tsx')
  const bindings = parse(nativeIcons).find(decl => decl.source?.value === 'react-native-svg')
  assert.ok(bindings, 'Expected NativeBase to re-export the native icon primitives')
  for (const { local } of bindings.specifiers) {
    assert.ok(shapes.has(local.name), 'NativeBase requires ' + local.name)
  }
  let count = 0
  for (const [index, file] of paths.entries()) {
    if (!file.endsWith('.svg')) continue
    const component = transform.sync(sourcesContent[index], {
      native: true, plugins: ['@svgr/plugin-jsx'], runtimeConfig: false
    })
    const bindings = parse(component).find(decl => decl.source?.value === 'react-native-svg')
    assert.ok(bindings, 'Missing native SVG imports in ' + file)
    for (const { imported } of bindings.specifiers) {
      if (imported) assert.ok(shapes.has(imported.name), file + ' requires ' + imported.name)
    }
    count++
  }
  assert.ok(count > 0, 'Expected bundled route icons')
  console.log('Verified iOS module exclusions and ' + count + ' bundled SVG icons.')
}

checkBundle(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')))
