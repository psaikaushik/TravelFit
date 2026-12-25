/**
 * Metro configuration for React Native
 * https://github.com/facebook/react-native
 *
 * @format
 */

const { getDefaultConfig } = require('metro-config')

// Scope replacements to the iOS clients of the affected legacy packages.
// Node tooling and the separate Android build retain their own resolution.
const resolveRequest = (context, name, platform) => {
  if (platform === 'ios') {
    const origin = context.originModulePath
    if (name === 'react-native-svg') {
      return { type: 'sourceFile', filePath: require.resolve('./src/compat/iconElements') }
    }
    if (name === 'lodash.pick' && origin.includes('/node_modules/native-base/')) {
      return { type: 'sourceFile', filePath: require.resolve('./src/compat/pickThemeProps') }
    }
    if (name === 'decode-uri-component' && origin.includes('/node_modules/query-string/')) {
      return { type: 'sourceFile', filePath: require.resolve('./src/compat/decodeQueryValue') }
    }
  }
  return context.resolveRequest(context, name, platform)
}

module.exports = (async () => {
  const {
    resolver: { sourceExts, assetExts }
  } = await getDefaultConfig()
  return {
    transformer: {
      babelTransformerPath: require.resolve('react-native-svg-transformer'),
      getTransformOptions: async () => ({
        transform: {
          experimentalImportSupport: false,
          inlineRequires: true
        }
      })
    },
    resolver: {
      resolveRequest,
      assetExts: assetExts.filter((ext) => ext !== 'svg'),
      sourceExts: [...sourceExts, 'svg']
    }
  }
})()
