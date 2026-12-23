import moment from 'moment'
import { getCurrentAccountId, getData, storeData } from '../src/services/database'
import { getStepsNumAtDate } from '../src/services/helpers'
import { calculateStreak, checkDailyGoal, getStreakData, getStreakSummary, setDailyGoal } from '../src/services/streak'

jest.mock('../src/services/database', () => ({
  getCurrentAccountId: jest.fn(),
  getData: jest.fn(),
  storeData: jest.fn()
}))
jest.mock('../src/services/helpers', () => ({ getStepsNumAtDate: jest.fn() }))

let record, samples, clock
const noon = (date) => moment(date + 'T12:00:00')
const walk = (date, value) => ({ startDate: noon(date).toISOString(), value })

beforeEach(() => {
  jest.resetAllMocks()
  clock = jest.spyOn(moment, 'now').mockReturnValue(noon('2026-12-23').valueOf())
  record = { dailyGoal: 5000 }
  samples = [walk('2026-12-23', 6500)]
  getCurrentAccountId.mockReturnValue('walker')
  getData.mockImplementation(async () => JSON.stringify(record))
  storeData.mockImplementation(async (_, value) => { record = JSON.parse(value) })
  getStepsNumAtDate.mockImplementation(async (start) => samples.filter((s) => s.startDate >= start))
})

afterEach(() => clock.mockRestore())

it('keeps one alert per calendar date after travelling west across time zones', async () => {
  await expect(checkDailyGoal()).resolves.toMatchObject({ isFirstTimeToday: true })
  expect(record.goalReachedDay).toBe('2026-12-23')

  // In the arrival zone the departure midnight is 9pm on the previous day.
  const originalMidnight = moment().startOf('day').subtract(3, 'hours').toISOString()
  record.goalReachedDate = originalMidnight
  record.calculatedMidnight = originalMidnight
  await expect(checkDailyGoal()).resolves.toMatchObject({ isFirstTimeToday: false, goalMet: true })
  expect(record.calculatedMidnight).toBe(moment().startOf('day').toISOString())
  expect(record.goalReachedDate).toBe(originalMidnight)

  clock.mockReturnValue(noon('2026-12-24').valueOf())
  samples.push(walk('2026-12-24', 6000))
  await expect(checkDailyGoal()).resolves.toMatchObject({ isFirstTimeToday: true, currentStreak: 2 })
})

it('honors legacy ISO-only celebrations during upgrade', async () => {
  record.goalReachedDate = moment().startOf('day').toISOString()
  await expect(checkDailyGoal()).resolves.toMatchObject({ isFirstTimeToday: false, currentStreak: 1 })
})

it('expires a missed day on foreground before opening Progress and reads history only once that day', async () => {
  await checkDailyGoal()
  clock.mockReturnValue(noon('2026-12-25').valueOf())
  samples.push(walk('2026-12-25', 25))
  getStepsNumAtDate.mockClear()
  await expect(checkDailyGoal()).resolves.toMatchObject({
    currentStreak: 0, longestStreak: 1, isFirstTimeToday: false
  })
  await expect(getStreakData()).resolves.toMatchObject({ currentStreak: 0, longestStreak: 1 })
  await expect(getStreakSummary()).resolves.toMatchObject({ currentStreak: 0, todaySteps: 25 })
  await checkDailyGoal()
  const midnight = moment().startOf('day').toISOString()
  expect(getStepsNumAtDate.mock.calls.filter(([start]) => start < midnight)).toHaveLength(1)
})

it('updates Profile and Progress after raising the goal, without a duplicate alert when reached again', async () => {
  await checkDailyGoal()
  await expect(setDailyGoal(10000)).resolves.toMatchObject({
    dailyGoal: 10000, currentStreak: 0, longestStreak: 1, goalReachedToday: false
  })
  await expect(getStreakSummary()).resolves.toMatchObject({ currentStreak: 0, progress: 65 })
  samples.push(walk('2026-12-23', 3500))
  await expect(checkDailyGoal()).resolves.toMatchObject({
    goalMet: true, currentStreak: 1, isFirstTimeToday: false
  })
})

it('saves the new goal when Health is unavailable and retries recalculating on recovery', async () => {
  await checkDailyGoal()
  getStepsNumAtDate.mockResolvedValueOnce(null)
  await expect(setDailyGoal(10000)).resolves.toMatchObject({
    dailyGoal: 10000, currentStreak: 1, longestStreak: 1
  })
  await expect(checkDailyGoal()).resolves.toMatchObject({
    dailyGoal: 10000, currentStreak: 0, longestStreak: 1
  })
})

it('does not block a goal change on a pending refresh of an existing streak', async () => {
  await checkDailyGoal()
  getStepsNumAtDate.mockClear()
  let release
  getStepsNumAtDate.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
  const progress = calculateStreak()
  await expect(setDailyGoal(10000)).resolves.toMatchObject({ dailyGoal: 10000 })
  expect(getStepsNumAtDate).toHaveBeenCalledTimes(1)
  release(samples)
  await expect(progress).resolves.toMatchObject({ dailyGoal: 10000, currentStreak: 0, longestStreak: 1 })
})

it('retains a lower goal after a failed Health read and leaves its first alert available', async () => {
  record.dailyGoal = 10000
  await calculateStreak()
  getStepsNumAtDate.mockRejectedValueOnce(new Error('Health unavailable'))
  await expect(setDailyGoal(5000)).resolves.toMatchObject({ dailyGoal: 5000 })
  await expect(checkDailyGoal()).resolves.toMatchObject({ isFirstTimeToday: true, currentStreak: 1 })
  await expect(checkDailyGoal()).resolves.toMatchObject({ isFirstTimeToday: false, currentStreak: 1 })
})

it('shares overlapping history reads and discards both results on account change', async () => {
  await checkDailyGoal()
  getStepsNumAtDate.mockClear()
  let release
  const started = new Promise((resolve) => {
    getStepsNumAtDate.mockImplementationOnce(() => new Promise((finish) => {
      release = finish
      resolve()
    }))
  })
  const edit = setDailyGoal(10000)
  await started
  const progress = calculateStreak()
  expect(getStepsNumAtDate).toHaveBeenCalledTimes(1)
  getCurrentAccountId.mockReturnValue('replacement')
  storeData.mockClear()
  release(samples)
  await expect(Promise.all([edit, progress])).resolves.toEqual([null, null])
  expect(storeData).not.toHaveBeenCalled()
})

it('does not commit a stale history result after local midnight', async () => {
  getStepsNumAtDate.mockImplementationOnce(async () => {
    clock.mockReturnValue(noon('2026-12-24').valueOf())
    return samples
  })
  await expect(calculateStreak()).resolves.toBeNull()
  expect(storeData).not.toHaveBeenCalled()
})
