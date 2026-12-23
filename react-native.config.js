// The free iOS app has no checkout flow. Keep unused native payment modules
// out of the binary until their entitlements and purchase flows are ready.
module.exports = {
  dependencies: {
    '@stripe/stripe-react-native': { platforms: { ios: null } },
    'react-native-iap': { platforms: { ios: null } }
  }
}
