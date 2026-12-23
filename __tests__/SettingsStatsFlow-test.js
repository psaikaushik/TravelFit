import React from 'react'
import { AppState, Linking, Pressable as NativePressable } from 'react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import moment from 'moment'
import renderer, { act } from 'react-test-renderer'
import NotificationSettings from '../src/screens/NotificationSettings'
import WeeklyStats from '../src/screens/WeeklyStats'
import { getStepsNumAtDate } from '../src/services/helpers'
import { canDisplayNotifications, clearNotifications, getNotificationPrefs, registerNotifications, saveNotificationPrefs } from '../src/services/notifications'

const mockToast = { show: jest.fn() }
let mockUid

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn() })
}))
jest.mock('native-base', () => ({
  Box: 'Box',
  Text: 'Text',
  VStack: 'VStack',
  HStack: 'HStack',
  Flex: 'Flex',
  Switch: 'Switch',
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  useToast: () => mockToast
}))
jest.mock('../src/assets/icons/back.svg', () => 'BackIcon')
jest.mock('../src/services/helpers', () => ({
  getStepsNumAtDate: jest.fn(),
  prettifyNum: (steps) => String(steps),
  stepsToDistance: () => '0.0'
}))
jest.mock('../src/services/database', () => ({ getCurrentAccountId: () => mockUid }))
jest.mock('../src/services/notifications', () => ({
  canDisplayNotifications: jest.fn(),
  clearNotifications: jest.fn(),
  getNotificationPrefs: jest.fn(),
  registerNotifications: jest.fn(),
  saveNotificationPrefs: jest.fn()
}))

const defaults = {
  enabled: false,
  milestoneAlerts: true,
  dailyGoalReminder: true,
  quietHoursStart: 22,
  quietHoursEnd: 7
}
const findSwitch = (tree, label) =>
  tree.root.findAllByType(NativePressable).find(({ props }) => props.accessibilityLabel === label)
const flush = () => new Promise((resolve) => setTimeout(resolve, 20))
const render = async (Screen) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, cacheTime: 0 } } })
  let tree
  await act(async () => {
    tree = renderer.create(<QueryClientProvider client={client}><Screen /></QueryClientProvider>)
  })
  await act(flush)
  return tree
}

let tree
beforeEach(() => {
  jest.resetAllMocks()
  mockUid = 'walker'
  AppState.addEventListener.mockReturnValue({ remove: jest.fn() })
  canDisplayNotifications.mockResolvedValue(true)
  let saved = { ...defaults }
  getNotificationPrefs.mockImplementation(async () => saved)
  saveNotificationPrefs.mockImplementation(async (prefs) => { saved = prefs })
})
afterEach(() => act(() => tree?.unmount()))

test('master preference enables native registration, saves event preferences and clears delivered alerts when disabled', async () => {
  tree = await render(NotificationSettings)
  const master = () => findSwitch(tree, 'Toggle all notifications')
  const milestones = () => findSwitch(tree, 'Toggle milestone alerts')
  expect(master().props.accessibilityState.checked).toBe(false)
  expect(milestones().props.disabled).toBe(true)
  await act(async () => { await master().props.onPress() })
  expect(registerNotifications).toHaveBeenCalledTimes(1)
  expect(milestones().props.disabled).toBe(false)
  await act(async () => { await milestones().props.onPress() })
  expect(saveNotificationPrefs).toHaveBeenLastCalledWith({ ...defaults, enabled: true, milestoneAlerts: false }, 'walker')
  await act(async () => { await master().props.onPress() })
  expect(clearNotifications).toHaveBeenCalledTimes(1)
  expect(saveNotificationPrefs).toHaveBeenLastCalledWith({ ...defaults, enabled: false, milestoneAlerts: false }, 'walker')
})

test('notification storage failure restores the previous setting and keeps native side effects untouched', async () => {
  saveNotificationPrefs.mockRejectedValueOnce(new Error('Storage unavailable'))
  tree = await render(NotificationSettings)
  const master = () => findSwitch(tree, 'Toggle all notifications')
  await act(async () => { await master().props.onPress() })
  expect(master().props.accessibilityState.checked).toBe(false)
  expect(registerNotifications).not.toHaveBeenCalled()
  expect(mockToast.show).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }))
})

test('a denied alert prompt offers iOS Settings and rechecks permission on return', async () => {
  Linking.openSettings.mockResolvedValue()
  registerNotifications.mockResolvedValue(false)
  canDisplayNotifications.mockResolvedValue(false)
  tree = await render(NotificationSettings)
  const master = () => findSwitch(tree, 'Toggle all notifications')
  const settingsButtons = () => tree.root.findAllByProps({ accessibilityLabel: 'Open iOS Settings' })
  await act(async () => { await master().props.onPress() })
  await act(flush)
  expect(settingsButtons()).toHaveLength(1)
  await act(async () => { await settingsButtons()[0].props.onPress() })
  expect(Linking.openSettings).toHaveBeenCalledTimes(1)
  canDisplayNotifications.mockResolvedValue(true)
  await act(async () => { AppState.addEventListener.mock.calls[0][1]('active') })
  await act(flush)
  expect(settingsButtons()).toHaveLength(0)
  expect(master().props.accessibilityState.checked).toBe(true)
})

test('month statistics include today and yesterday, plus the earlier four weeks', async () => {
  const today = moment().startOf('day')
  getStepsNumAtDate.mockResolvedValue([
    { startDate: today.clone().subtract(29, 'days').toISOString(), value: 150 },
    { startDate: today.clone().subtract(1, 'day').toISOString(), value: 275 },
    { startDate: today.toISOString(), value: 360 }
  ])
  tree = await render(WeeklyStats)
  const walkTexts = () => tree.root.findAllByType('Text').map(({ props }) => props.children)
  expect(walkTexts()).toContain('635')
  act(() => tree.root.findAllByType('Pressable').find(({ props }) =>
    props.accessibilityLabel === 'Show month stats').props.onPress())
  expect(walkTexts()).toContain('30-Day Total')
  expect(walkTexts()).toContain('785')
  expect(walkTexts()).toContain('635')
})

test('statistics show an empty state when Health samples are unavailable', async () => {
  getStepsNumAtDate.mockResolvedValueOnce(null).mockResolvedValueOnce([])
  tree = await render(WeeklyStats)
  const walkTexts = () => tree.root.findAllByType('Text').map(({ props }) => props.children)
  const empty = 'No Apple Health step samples for this period. Check access in the Health app.'
  expect(walkTexts()).toContain(empty)
  expect(walkTexts()).not.toContain('Total Steps')
  act(() => tree.root.findAllByType('Pressable').find(({ props }) =>
    props.accessibilityLabel === 'Show month stats').props.onPress())
  expect(walkTexts()).toContain(empty)
  expect(walkTexts()).not.toContain('30-Day Total')
})

test('native registration failure leaves the saved preference visible', async () => {
  registerNotifications.mockImplementation(() => { throw new Error('Native service unavailable') })
  tree = await render(NotificationSettings)
  const master = () => findSwitch(tree, 'Toggle all notifications')
  await act(async () => { await master().props.onPress() })
  expect(saveNotificationPrefs).toHaveBeenCalledWith({ ...defaults, enabled: true }, 'walker')
  expect(master().props.accessibilityState.checked).toBe(true)
  expect(mockToast.show).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringMatching(/Preference saved/) }))
})

test('an in-flight preference write disables switches and ignores a duplicate toggle', async () => {
  let finishSave
  saveNotificationPrefs.mockImplementationOnce(() => new Promise((resolve) => { finishSave = resolve }))
  tree = await render(NotificationSettings)
  const master = () => findSwitch(tree, 'Toggle all notifications')
  let toggling
  act(() => { toggling = master().props.onPress() })
  expect(master().props.disabled).toBe(true)
  await act(async () => { await master().props.onPress() })
  expect(saveNotificationPrefs).toHaveBeenCalledTimes(1)
  await act(async () => {
    finishSave()
    await toggling
  })
  expect(master().props.disabled).toBe(false)
  expect(master().props.accessibilityState.checked).toBe(true)
})

test('account switch during a preference write does not alter replacement cache or register notifications', async () => {
  let finishSave
  saveNotificationPrefs.mockImplementationOnce(() => new Promise((resolve) => { finishSave = resolve }))
  tree = await render(NotificationSettings)
  const client = tree.root.findByType(QueryClientProvider).props.client
  const master = () => findSwitch(tree, 'Toggle all notifications')
  let toggling
  act(() => { toggling = master().props.onPress() })
  expect(saveNotificationPrefs).toHaveBeenCalledWith({ ...defaults, enabled: true }, 'walker')
  mockUid = 'replacement'
  client.setQueryData(['notification-prefs', mockUid], { ...defaults })
  await act(async () => {
    tree.update(<QueryClientProvider client={client}><NotificationSettings /></QueryClientProvider>)
    finishSave()
    await toggling
  })
  expect(registerNotifications).not.toHaveBeenCalled()
  expect(client.getQueryData(['notification-prefs', 'replacement'])).toEqual(defaults)
  expect(master().props.accessibilityState.checked).toBe(false)
})

test('alert rows remain stable and persist both choices after iOS denies delivery', async () => {
  registerNotifications.mockResolvedValue(false)
  canDisplayNotifications.mockResolvedValue(false)
  tree = await render(NotificationSettings)
  const milestones = () => findSwitch(tree, 'Toggle milestone alerts')
  const goal = () => findSwitch(tree, 'Toggle daily goal alerts')
  const blocked = () => tree.root.findAllByProps({ testID: 'notifications-system-settings' })
  await act(async () => { await milestones().props.onPress() })
  expect(saveNotificationPrefs).not.toHaveBeenCalled()
  await act(async () => { await findSwitch(tree, 'Toggle all notifications').props.onPress() })
  await act(flush)
  expect(blocked()).toHaveLength(1)
  let finish
  saveNotificationPrefs.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  let saving
  act(() => { saving = milestones().props.onPress() })
  expect(blocked()).toHaveLength(1)
  expect(goal().props.disabled).toBe(true)
  await act(async () => {
    finish()
    await saving
  })
  expect(milestones().props.accessibilityState).toEqual({ checked: false, disabled: false })
  await act(async () => { await goal().props.onAccessibilityTap() })
  expect(saveNotificationPrefs).toHaveBeenLastCalledWith({
    ...defaults, enabled: true, milestoneAlerts: false, dailyGoalReminder: false
  }, 'walker')
  expect(goal().props.accessibilityState).toEqual({ checked: false, disabled: false })
  expect(blocked()).toHaveLength(1)
})
