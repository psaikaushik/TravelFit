import moment from 'moment'
import AppleHealthKit from 'react-native-health'
import { buildCuratedTrip, VIRTUAL_ROUTES } from '../src/data/curatedRoutes'
import { getCurrentAccountId, getData, getUserData, getUserSettings, setUserSettings, storeData } from '../src/services/database'
import { calcProgress, calcSteps, checkFlow, getStepsNumAtDate, getTripProgressIndex, stepsToDistance, updateProgress } from '../src/services/helpers'
import { calculateStreak, checkDailyGoal, getStreakSummary, setDailyGoal } from '../src/services/streak'

jest.mock('react-native-health', () => ({ getDailyStepCountSamples: jest.fn() }))
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn() }))
jest.mock('../src/services/database', () => ({
  getCurrentAccountId: jest.fn(),
  getData: jest.fn(),
  getUserData: jest.fn(),
  getUserSettings: jest.fn(),
  setUserSettings: jest.fn(),
  storeData: jest.fn()
}))
jest.mock('../src/services/subscription', () => ({ hasActiveSubscription: jest.fn() }))
jest.mock('../src/services/maps', () => ({}))

const startedTime = '2026-11-23T12:00:00.000Z'

beforeEach(() => {
  jest.clearAllMocks()
  getCurrentAccountId.mockReturnValue('walker')
  getUserData.mockResolvedValue({ createdTime: '2026-01-01T00:00:00.000Z' })
})

it('opens the route selector after skipping Health and rejects legacy map data', async () => {
  getUserSettings.mockResolvedValue({ healthSetupCompleted: true, health: false, route: [{}], distance: 3 })
  await expect(checkFlow({ uid: 'walker' })).resolves.toBe('Trip')
  await expect(getStepsNumAtDate(startedTime)).resolves.toBeNull()
  expect(AppleHealthKit.getDailyStepCountSamples).not.toHaveBeenCalled()
})

it('reads from the trip start and unlocks a curated landmark', async () => {
  const trip = buildCuratedTrip(VIRTUAL_ROUTES[0])
  const steps = Math.ceil((trip.badges[0].distance + 0.02) * 1200)
  getUserSettings.mockResolvedValue({ ...trip, startedTime, health: true, steps: 0 })
  AppleHealthKit.getDailyStepCountSamples.mockImplementation((_, callback) => callback(null, [{ value: steps }]))

  await expect(updateProgress()).resolves.toMatchObject({
    status: 'ready',
    alerts: [{ name: trip.badges[0].name }]
  })
  expect(AppleHealthKit.getDailyStepCountSamples).toHaveBeenCalledWith({ startDate: startedTime }, expect.any(Function))
  expect(setUserSettings).toHaveBeenCalledWith(expect.objectContaining({ steps }), 'walker')
  expect(getTripProgressIndex(steps, trip.distance, trip.route)).toBeGreaterThan(0)
})

it('keeps saved progress when HealthKit supplies no samples', async () => {
  const trip = buildCuratedTrip(VIRTUAL_ROUTES[1])
  getUserSettings.mockResolvedValue({ ...trip, startedTime, health: true, steps: 1234 })
  AppleHealthKit.getDailyStepCountSamples.mockImplementation((_, callback) => callback(null, []))

  await expect(updateProgress()).resolves.toMatchObject({ status: 'empty' })
  expect(setUserSettings).not.toHaveBeenCalled()
})

it('discards samples returned after an account change', async () => {
  const trip = buildCuratedTrip(VIRTUAL_ROUTES[0])
  getUserSettings.mockResolvedValue({ ...trip, startedTime, health: true, steps: 0 })
  AppleHealthKit.getDailyStepCountSamples.mockImplementation((_, callback) => {
    getCurrentAccountId.mockReturnValue('other-walker')
    callback(null, [{ value: 4000 }])
  })

  await expect(updateProgress()).resolves.toMatchObject({ status: 'unavailable' })
  expect(setUserSettings).not.toHaveBeenCalled()
})

it('updates current goal progress when a walker raises a goal they already reached', async () => {
  const now = new Date().toISOString()
  let streak = JSON.stringify({ dailyGoal: 5000, goalReachedToday: true, goalReachedDate: now })
  getData.mockImplementation(async () => streak)
  storeData.mockImplementation(async (_key, value) => { streak = value })
  getUserSettings.mockResolvedValue({ health: true })
  AppleHealthKit.getDailyStepCountSamples.mockImplementation((_, callback) => callback(null, [
    { startDate: now, value: 6000 }
  ]))

  await expect(getStreakSummary()).resolves.toMatchObject({ goalReachedToday: true, progress: 100 })
  await setDailyGoal(20000)
  await expect(getStreakSummary()).resolves.toMatchObject({ goalReachedToday: false, progress: 30 })
})

it('unlocks Refresh after a missing native callback and discards a late response', async () => {
  const originalTimeout = global.setTimeout
  const timeout = jest.spyOn(global, 'setTimeout').mockImplementation((callback, delay, ...args) =>
    originalTimeout(callback, delay === 15000 ? 1 : delay, ...args))
  try {
    const trip = buildCuratedTrip(VIRTUAL_ROUTES[0])
    getUserSettings.mockResolvedValue({ ...trip, startedTime, health: true, steps: 0 })
    let lateResponse
    AppleHealthKit.getDailyStepCountSamples
      .mockImplementationOnce((_, callback) => { lateResponse = callback })
      .mockImplementationOnce((_, callback) => callback(null, [{ value: 100 }]))
    const stalled = updateProgress()
    await expect(stalled).resolves.toMatchObject({ status: 'unavailable' })
    await expect(updateProgress()).resolves.toMatchObject({ status: 'ready' })
    lateResponse(null, [{ value: 5000 }])
    expect(setUserSettings).toHaveBeenCalledTimes(1)
    expect(setUserSettings).toHaveBeenCalledWith(expect.objectContaining({ steps: 100 }), 'walker')
  } finally {
    timeout.mockRestore()
  }
})

it('reads the replacement route when its map mounts during the previous Health query', async () => {
  const first = { ...buildCuratedTrip(VIRTUAL_ROUTES[0]), health: true, startedTime }
  const second = { ...buildCuratedTrip(VIRTUAL_ROUTES[1]), health: true, startedTime: '2026-11-24T12:00:00.000Z' }
  getUserSettings.mockResolvedValue(first)
  let finishPrevious
  const started = new Promise((resolve) => {
    AppleHealthKit.getDailyStepCountSamples
      .mockImplementationOnce((_, callback) => { finishPrevious = callback; resolve() })
      .mockImplementationOnce((_, callback) => callback(null, [{ value: 50 }]))
  })
  const oldSync = updateProgress()
  await started
  getUserSettings.mockResolvedValue(second)
  const nextSync = updateProgress()
  finishPrevious(null, [{ value: 700 }])
  await expect(oldSync).resolves.toMatchObject({ status: 'no-trip' })
  await expect(nextSync).resolves.toMatchObject({ status: 'ready' })
  expect(setUserSettings).toHaveBeenCalledTimes(1)
  expect(setUserSettings).toHaveBeenCalledWith(expect.objectContaining({
    steps: 50, startedTime: second.startedTime
  }), 'walker')
})

it('does not combine a saved goal with Health samples from a replacement session', async () => {
  getData.mockImplementationOnce(async () => {
    getCurrentAccountId.mockReturnValue('replacement')
    return JSON.stringify({ dailyGoal: 5000 })
  })
  await expect(getStreakSummary()).resolves.toBeNull()
  expect(AppleHealthKit.getDailyStepCountSamples).not.toHaveBeenCalled()
})

it('keeps the first daily goal alert available after opening Progress and consumes it only once', async () => {
  let streak = JSON.stringify({ dailyGoal: 5000 })
  getData.mockImplementation(async () => streak)
  storeData.mockImplementation(async (_key, value) => { streak = value })
  getUserSettings.mockResolvedValue({ health: true })
  AppleHealthKit.getDailyStepCountSamples.mockImplementation((_, callback) =>
    callback(null, [{ startDate: new Date().toISOString(), value: 6000 }]))
  await calculateStreak()
  await expect(checkDailyGoal()).resolves.toMatchObject({ isFirstTimeToday: true, dailyGoal: 5000 })
  await calculateStreak()
  await expect(checkDailyGoal()).resolves.toMatchObject({ isFirstTimeToday: false })
})

it.each(VIRTUAL_ROUTES.map((route) => [route.title, route]))(
  'unlocks each landmark on %s at the exact step threshold, including the finish',
  async (_, route) => {
    let trip = { ...buildCuratedTrip(route), health: true, startedTime, steps: 0 }
    getUserSettings.mockImplementation(async () => trip)
    setUserSettings.mockImplementation(async (next) => { trip = next })
    let steps = 0
    AppleHealthKit.getDailyStepCountSamples.mockImplementation((_, callback) => callback(null, [{ value: steps }]))

    for (const [index, badge] of trip.badges.entries()) {
      steps = Math.ceil(badge.distance * 1200) - 1
      await expect(updateProgress()).resolves.toMatchObject({ status: 'ready', alerts: [] })
      expect(trip.badges[index].progress).toBeLessThan(100)
      expect(calcProgress(steps, trip.distance)).toBeLessThan(100)
      expect(getTripProgressIndex(steps, trip.distance, trip.route)).toBeLessThan(trip.route.length - 1)
      steps++
      const last = index === trip.badges.length - 1
      await expect(updateProgress()).resolves.toMatchObject({
        status: last ? 'complete' : 'ready', alerts: [{ name: badge.name }]
      })
      expect(trip.badges[index].progress).toBe(100)
      expect(!!trip.completed).toBe(last)
    }
    expect(calcProgress(steps, trip.distance)).toBe(100)
    expect(getTripProgressIndex(steps, trip.distance, trip.route)).toBe(trip.route.length - 1)
  }
)

it('rounds kilometers only for display, not when awarding a 1 km milestone', () => {
  expect(stepsToDistance(1199)).toBe('1.00')
  expect(Number(calcSteps(1199))).toBeLessThan(1)
  expect(Number(calcSteps(1200))).toBe(1)
})

it('awards one daily goal alert when two foreground syncs overlap', async () => {
  let streak = JSON.stringify({ dailyGoal: 5000 })
  getData.mockImplementation(async () => streak)
  storeData.mockImplementation(async (_key, value) => { streak = value })
  getUserSettings.mockResolvedValue({ health: true })
  AppleHealthKit.getDailyStepCountSamples.mockImplementation((_, callback) =>
    callback(null, [{ startDate: new Date().toISOString(), value: 6000 }]))
  const results = await Promise.all([checkDailyGoal(), checkDailyGoal()])
  expect(results.filter((goal) => goal.isFirstTimeToday)).toHaveLength(1)
  expect(results.every((goal) => goal.goalMet)).toBe(true)
})

it('uses older completed runs for the best streak and keeps yesterday active until today ends', async () => {
  let streak = JSON.stringify({ dailyGoal: 5000 })
  getData.mockImplementation(async () => streak)
  storeData.mockImplementation(async (_key, value) => { streak = value })
  getUserSettings.mockResolvedValue({ health: true })
  const samples = [0, 1, 4, 5, 6].map((daysAgo) => ({
    startDate: moment().startOf('day').subtract(daysAgo, 'days').toISOString(),
    value: daysAgo === 0 ? 500 : 6000
  }))
  AppleHealthKit.getDailyStepCountSamples.mockImplementation((_, callback) => callback(null, samples))
  await expect(calculateStreak()).resolves.toMatchObject({
    currentStreak: 1, longestStreak: 3, goalReachedToday: false
  })
  samples[0].value = 5500
  await expect(calculateStreak()).resolves.toMatchObject({
    currentStreak: 2, longestStreak: 3, goalReachedToday: true
  })
})

it('honors a raised goal while the earlier achievement check is reading Health history', async () => {
  let streak = JSON.stringify({ dailyGoal: 5000 })
  getData.mockImplementation(async () => streak)
  storeData.mockImplementation(async (_key, value) => { streak = value })
  getUserSettings.mockResolvedValue({ health: true })
  const samples = [{ startDate: new Date().toISOString(), value: 6000 }]
  let finish
  const readingHistory = new Promise((resolve) => {
    AppleHealthKit.getDailyStepCountSamples
      .mockImplementationOnce((_, callback) => callback(null, samples))
      .mockImplementationOnce((_, callback) => { finish = callback; resolve() })
  })
  const check = checkDailyGoal()
  await readingHistory
  await setDailyGoal(10000)
  finish(null, samples)
  await expect(check).resolves.toMatchObject({
    goalMet: false, isFirstTimeToday: false, dailyGoal: 10000
  })
  expect(JSON.parse(streak).dailyGoal).toBe(10000)
})

it('rejects failed goal writes without blocking the next edit', async () => {
  getData.mockResolvedValue(JSON.stringify({ dailyGoal: 7000, longestStreak: 8 }))
  storeData.mockRejectedValueOnce(new Error('full disk')).mockResolvedValueOnce()
  await expect(setDailyGoal(9000)).rejects.toThrow('full disk')
  await expect(setDailyGoal(12000)).resolves.toMatchObject({ dailyGoal: 12000, longestStreak: 8 })
  expect(storeData).toHaveBeenLastCalledWith('streak_data', expect.any(String), 'walker')
})

it('does not replace an unreadable streak record with defaults while changing the goal', async () => {
  getData.mockRejectedValueOnce(new Error('storage unavailable'))
  await expect(setDailyGoal(7000)).rejects.toThrow('storage unavailable')
  expect(getData).toHaveBeenCalledWith('streak_data', 'walker', { strict: true })
  getData.mockResolvedValueOnce('unreadable')
  await expect(setDailyGoal(8000)).rejects.toThrow()
  expect(storeData).not.toHaveBeenCalled()
})

it('aborts a pending goal edit and queued goal changes after switching walkers', async () => {
  getData.mockImplementationOnce(async () => {
    getCurrentAccountId.mockReturnValue('replacement')
    return JSON.stringify({ dailyGoal: 8000 })
  })
  await expect(Promise.all([setDailyGoal(9000), setDailyGoal(10000)])).resolves.toEqual([null, null])
  expect(getData).toHaveBeenCalledTimes(1)
  expect(storeData).not.toHaveBeenCalled()
  getCurrentAccountId.mockReturnValue(null)
  await expect(setDailyGoal(9000)).resolves.toBeNull()
  expect(getData).toHaveBeenCalledTimes(1)
})

it('does not report a successful goal edit to a replacement session', async () => {
  getData.mockResolvedValueOnce(null)
  storeData.mockImplementationOnce(async () => {
    getCurrentAccountId.mockReturnValue('replacement')
  })
  await expect(setDailyGoal(8000)).resolves.toBeNull()
  expect(storeData).toHaveBeenCalledWith('streak_data', expect.any(String), 'walker')
})
