import React from 'react'
import renderer, { act } from 'react-test-renderer'
import { useQuery } from '@tanstack/react-query'
import Achievements from '../src/screens/Achievements'
import PlaceModal from '../src/screens/PlaceModal'
import { buildCuratedTrip, VIRTUAL_ROUTES } from '../src/data/curatedRoutes'

const mockNavigation = { navigate: jest.fn(), goBack: jest.fn() }
jest.mock('react-native/Libraries/Components/Touchable/TouchableOpacity', () => 'TouchableOpacity')
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation }))
jest.mock('@tanstack/react-query', () => ({ useQuery: jest.fn() }))
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }))
jest.mock('../src/components/TabScreen', () => ({ children }) => children)
jest.mock('native-base', () => ({
  Button: 'Button', Flex: 'Flex', Progress: 'Progress', Pressable: 'Pressable',
  Text: 'Text', View: 'View', ScrollView: 'ScrollView'
}))
jest.mock('react-native-tab-view', () => {
  const React = require('react')
  return {
    SceneMap: (scenes) => ({ route }) => React.createElement(scenes[route.key], { route }),
    TabView: ({ navigationState, renderTabBar, renderScene }) => (
      <React.Fragment>
        {renderTabBar({ navigationState, position: { interpolate: () => 1 } })}
        {renderScene({ route: navigationState.routes[navigationState.index] })}
      </React.Fragment>
    )
  }
})
jest.mock('react-native-health', () => ({}))
jest.mock('@react-native-async-storage/async-storage', () => ({}))
jest.mock('../src/services/database', () => ({}))
jest.mock('../src/services/subscription', () => ({}))
jest.mock('../src/services/maps', () => ({}))

const goldenGate = buildCuratedTrip(VIRTUAL_ROUTES[1])
let screen
const find = (testID) => screen.root.findByProps({ testID })
const open = (data) => {
  useQuery.mockReturnValue({ data })
  act(() => { screen = renderer.create(<Achievements />) })
}

afterEach(() => {
  act(() => screen.unmount())
  jest.clearAllMocks()
})

test.each([0, 1199, 1200, 20000])('milestone tabs at %i route steps', (steps) => {
  open({ ...goldenGate, steps })
  act(() => find('achievements-milestones').props.onPress())
  expect(find('achievements-milestones').props.accessibilityState.selected).toBe(true)
  expect(screen.root.findAllByProps({ testID: 'milestone-empty' })).toHaveLength(steps < 1200 ? 1 : 0)
  expect(screen.root.findAllByProps({ testID: 'milestone-1' })).toHaveLength(steps >= 1200 ? 1 : 0)
  expect(screen.root.findAllByProps({ testID: 'milestone-10' })).toHaveLength(steps >= 12000 ? 1 : 0)
  act(() => find('achievements-landmarks').props.onPress())
  expect(find('Torpedo Wharf').props.accessibilityRole).toBe('button')
})

test.each([0, 50, 100])('opens and dismisses the correct landmark at %i percent', (progress) => {
  const badge = { ...goldenGate.badges[0], progress }
  open({ ...goldenGate, badges: [badge] })
  act(() => find(badge.name).props.onPress())
  expect(mockNavigation.navigate).toHaveBeenCalledWith('PlaceModal', { badge })
  act(() => screen.update(<PlaceModal route={{ params: { badge } }} navigation={mockNavigation} />))
  expect(find('landmark-details').props.children).toBe('Torpedo Wharf')
  expect(screen.root.findByType('Progress').props.value).toBe(progress)
  act(() => find('landmark-done').props.onPress())
  expect(mockNavigation.goBack).toHaveBeenCalledTimes(1)
})
