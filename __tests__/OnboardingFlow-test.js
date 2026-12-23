import React from 'react'
import { Pressable, Text } from 'react-native'
import renderer, { act } from 'react-test-renderer'
import AsyncStorage from '@react-native-async-storage/async-storage'
import Onboarding from '../src/screens/Onboarding'

const mockReset = jest.fn()
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ reset: mockReset })
}))
jest.mock('native-base', () => ({ Flex: 'Flex', Box: 'Box' }))
jest.mock('@react-native-async-storage/async-storage', () => ({ setItem: jest.fn() }))

afterEach(jest.clearAllMocks)

test.each(['slow', 'failed', 'saved'])('Skip opens Welcome just once with a %s preference write', async (state) => {
  AsyncStorage.setItem.mockImplementationOnce(() => {
    if (state === 'slow') return new Promise(() => {})
    if (state === 'failed') return Promise.reject(new Error('storage unavailable'))
    return Promise.resolve()
  })
  let intro
  act(() => { intro = renderer.create(<Onboarding />) })
  const skip = intro.root.findAllByType(Pressable).find((view) => view.props.testID === 'onboarding-skip')
  expect(skip.props.style.minHeight).toBeGreaterThanOrEqual(44)
  expect(skip.props.style.minWidth).toBeGreaterThanOrEqual(44)
  await act(async () => {
    skip.props.onPress()
    skip.props.onAccessibilityTap()
  })
  expect(AsyncStorage.setItem).toHaveBeenCalledWith('onboarding_completed', 'true')
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1)
  expect(mockReset).toHaveBeenCalledTimes(1)
  expect(mockReset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Welcome' }] })
  act(() => intro.unmount())
})

test('Next displays page two immediately and Get Started completes the intro', () => {
  AsyncStorage.setItem.mockResolvedValueOnce()
  let intro
  act(() => { intro = renderer.create(<Onboarding />) })
  const next = () => intro.root.findAllByType(Pressable).find((view) => view.props.testID === 'onboarding-next')
  const heading = () => intro.root.findAllByType(Text).find((view) => view.props.accessibilityRole === 'header')
  expect(next().props.accessibilityLabel).toBe('Next')
  expect(heading().props.children).toBe('Take your steps somewhere new')
  act(() => next().props.onPress())
  expect(next().props.accessibilityLabel).toBe('Get Started')
  expect(heading().props.children).toBe('Discover a landmark as you walk')
  expect(mockReset).not.toHaveBeenCalled()
  act(() => next().props.onPress())
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1)
  expect(mockReset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Welcome' }] })
  act(() => intro.unmount())
})
