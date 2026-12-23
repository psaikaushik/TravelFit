import React from 'react'
import { Alert } from 'react-native'
import renderer, { act } from 'react-test-renderer'
import { appleAuth, AppleButton } from '@invertase/react-native-apple-authentication'
import Welcome from '../src/screens/Welcome'
import AuthScreen from '../src/components/AuthScreen'
import { getAccountEntryRoute } from '../src/services/users'

const mockNavigation = { reset: jest.fn(), navigate: jest.fn(), goBack: jest.fn() }
const mockToast = { show: jest.fn() }
const mockCredential = jest.fn()
const mockSignIn = jest.fn()
const user = { uid: 'apple-walker', displayName: 'Saved Name' }
const response = { identityToken: 'demo-token', nonce: 'demo-nonce' }

jest.mock('@react-native-firebase/auth', () => Object.assign(
  () => ({ signInWithCredential: mockSignIn }),
  { AppleAuthProvider: { credential: (...args) => mockCredential(...args) } }
))
jest.mock('@invertase/react-native-apple-authentication', () => ({
  appleAuth: {
    isSupported: true,
    Error: { CANCELED: '1001' },
    Operation: { LOGIN: 1 },
    Scope: { EMAIL: 0, FULL_NAME: 1 },
    performRequest: jest.fn()
  },
  AppleButton: Object.assign(() => null, {
    Style: { BLACK: 0, WHITE: 1 },
    Type: { SIGN_IN: 0 }
  })
}))
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useIsFocused: () => false
}))
jest.mock('native-base', () => ({
  Flex: 'Flex', Pressable: 'Pressable', Container: 'Container', Text: 'Text',
  useToast: () => mockToast
}))
jest.mock('react-native/Libraries/Components/Touchable/TouchableOpacity', () => 'TouchableOpacity')
jest.mock('../src/assets/icons/back.svg', () => 'BackIcon')
jest.mock('react-native-keyboard-aware-scroll-view', () => ({ KeyboardAwareScrollView: 'AuthScroll' }))
jest.mock('../src/services/users', () => ({ getAccountEntryRoute: jest.fn() }))

describe.each([
  ['Welcome', <Welcome />],
  ['shared login and signup form', <AuthScreen title="Welcome" appleEnabled />]
])('Apple sign-in from %s', (_, screen) => {
  let tree
  const onPress = () => tree.root.findByType(AppleButton).props.onPress
  const press = () => act(async () => { await onPress()() })

  beforeEach(() => {
    jest.resetAllMocks()
    jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    mockCredential.mockReturnValue('apple-credential')
    mockSignIn.mockResolvedValue({ user })
    getAccountEntryRoute.mockResolvedValue('AppleHealth')
    act(() => { tree = renderer.create(screen) })
  })

  afterEach(() => {
    act(() => tree.unmount())
    jest.restoreAllMocks()
  })

  test('passes the first authorization name and the token and nonce to Firebase', async () => {
    appleAuth.performRequest.mockResolvedValue({
      ...response, fullName: { givenName: 'Avery', familyName: 'Walker' }
    })
    await press()
    expect(appleAuth.performRequest).toHaveBeenCalledWith({
      requestedOperation: appleAuth.Operation.LOGIN,
      requestedScopes: expect.arrayContaining([appleAuth.Scope.EMAIL, appleAuth.Scope.FULL_NAME])
    })
    expect(mockCredential).toHaveBeenCalledWith(response.identityToken, response.nonce)
    expect(mockSignIn).toHaveBeenCalledWith('apple-credential')
    expect(getAccountEntryRoute).toHaveBeenCalledWith(user, 'Avery Walker')
    expect(mockNavigation.reset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'AppleHealth' }] })
  })

  test('cancelling leaves the form usable and the next login can lack the first-time Apple name', async () => {
    appleAuth.performRequest.mockRejectedValueOnce({ code: appleAuth.Error.CANCELED }).mockResolvedValueOnce(response)
    await press()
    expect(mockSignIn).not.toHaveBeenCalled()
    expect(mockToast.show).not.toHaveBeenCalled()
    expect(Alert.alert).not.toHaveBeenCalled()
    expect(mockNavigation.reset).not.toHaveBeenCalled()
    getAccountEntryRoute.mockResolvedValue('Main')
    await press()
    expect(getAccountEntryRoute).toHaveBeenCalledWith(user, user.displayName)
    expect(mockNavigation.reset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Main' }] })
  })

  test('a missing identity token shows an error without creating a Firebase session', async () => {
    appleAuth.performRequest.mockResolvedValue({ nonce: response.nonce })
    await press()
    expect(mockCredential).not.toHaveBeenCalled()
    expect(mockSignIn).not.toHaveBeenCalled()
    expect(mockNavigation.reset).not.toHaveBeenCalled()
    expect(Alert.alert.mock.calls.length + mockToast.show.mock.calls.length).toBe(1)
    expect(onPress()).toEqual(expect.any(Function))
  })

  test('a rejected Apple token gives Apple recovery advice instead of a password error', async () => {
    appleAuth.performRequest.mockResolvedValue(response)
    mockSignIn.mockRejectedValue({ code: 'auth/invalid-credential' })
    await press()
    const message = Alert.alert.mock.calls[0]?.[1] || mockToast.show.mock.calls[0]?.[0].description
    expect(message).toBe('Could not sign in with Apple. Try again.')
    expect(mockNavigation.reset).not.toHaveBeenCalled()
  })

  test('a pending authorization disables repeat taps and a superseded session cannot navigate', async () => {
    let finish
    appleAuth.performRequest.mockReturnValue(new Promise(resolve => { finish = resolve }))
    getAccountEntryRoute.mockResolvedValue(null)
    let pending
    act(() => { pending = onPress()() })
    expect(onPress()).toBeUndefined()
    await act(async () => {
      finish(response)
      await pending
    })
    expect(mockSignIn).toHaveBeenCalledTimes(1)
    expect(mockNavigation.reset).not.toHaveBeenCalled()
    expect(onPress()).toEqual(expect.any(Function))
  })
})
