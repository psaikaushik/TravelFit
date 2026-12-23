import { getCurrentAccountId, getData, storeData } from './database'
import moment from 'moment'
import { getStepsNumAtDate } from './helpers'

const STREAK_KEY = 'streak_data'
const DEFAULT_DAILY_GOAL = 10000

const defaultStreak = () => ({
  dailyGoal: DEFAULT_DAILY_GOAL,
  currentStreak: 0,
  longestStreak: 0,
  lastStreakDate: null,
  goalReachedToday: false,
  goalReachedDate: null
})

const getStreakData = async (uid, { strict = false } = {}) => {
  try {
    const raw = await getData(STREAK_KEY, uid, { strict })
    if (raw == null || raw === 'null') return defaultStreak()
    const data = JSON.parse(raw)
    if (!Number.isFinite(data?.dailyGoal) || data.dailyGoal <= 0) throw new Error('Invalid saved goal')
    return data
  } catch (error) {
    // A failed read may render a fallback but must never overwrite the record.
    if (strict) throw error
    return defaultStreak()
  }
}

const saveStreakData = async (data, uid = getCurrentAccountId()) => {
  if (!uid || uid !== getCurrentAccountId()) return false
  await storeData(STREAK_KEY, JSON.stringify(data), uid)
  return uid === getCurrentAccountId()
}

// Progress, Profile and Health can update the same record concurrently.
// Serialize just the read-modify-write, leaving slow Health queries outside.
const pendingStreakWrites = new Map()
const withStreakUpdate = (uid, update) => {
  const next = (pendingStreakWrites.get(uid) || Promise.resolve()).catch(() => {}).then(async () => {
    if (!uid || uid !== getCurrentAccountId()) return null
    const data = await getStreakData(uid, { strict: true })
    if (uid !== getCurrentAccountId()) return null
    return update(data)
  })
  pendingStreakWrites.set(uid, next)
  return next.finally(() => {
    if (pendingStreakWrites.get(uid) === next) pendingStreakWrites.delete(uid)
  })
}

const setDailyGoal = async (goal) => {
  const uid = getCurrentAccountId()
  if (!uid) return null
  if (!Number.isSafeInteger(goal) || goal <= 0) throw new Error('Invalid daily goal')

  return withStreakUpdate(uid, async (data) => {
    data.dailyGoal = goal
    return await saveStreakData(data, uid) ? data : null
  })
}

const getTodaySteps = async (uid = getCurrentAccountId()) => {
  try {
    const startOfToday = moment().startOf('day').toISOString()
    const results = await getStepsNumAtDate(startOfToday, uid)
    if (!results || !Array.isArray(results)) return 0
    return results
      .filter((x) => moment().isSame(x.startDate, 'day'))
      .reduce((sum, item) => sum + item.value, 0)
  } catch (e) {
    console.log('getTodaySteps error:', e)
    return 0
  }
}

// If today's goal is still in progress, a streak can continue from yesterday.
const calculateStreak = async (uid = getCurrentAccountId(), markGoal = false) => {
  const today = moment().startOf('day')
  const earliest = today.clone().subtract(364, 'days')
  const samples = await getStepsNumAtDate(earliest.toISOString(), uid)
  if (!uid || uid !== getCurrentAccountId()) return null
  if (!samples?.length) return getStreakData(uid)

  const totals = new Map()
  for (const sample of samples) {
    const date = moment(sample.startDate).format('YYYY-MM-DD')
    totals.set(date, (totals.get(date) || 0) + (Number(sample.value) || 0))
  }

  return withStreakUpdate(uid, async (data) => {
    const goalReachedToday = (totals.get(today.format('YYYY-MM-DD')) || 0) >= data.dailyGoal
    const through = today.clone().subtract(goalReachedToday ? 0 : 1, 'days')
    let streak = 0
    let longestStreak = data.longestStreak || 0
    for (const day = earliest.clone(); !day.isAfter(through); day.add(1, 'day')) {
      const hit = (totals.get(day.format('YYYY-MM-DD')) || 0) >= data.dailyGoal
      streak = hit ? streak + 1 : 0
      longestStreak = Math.max(longestStreak, streak)
    }

    // Recheck the persisted marker inside the transaction. Two syncs may
    // both have seen an unclaimed goal before reading Health history.
    const claim = markGoal && goalReachedToday &&
      (!data.goalReachedDate || !today.isSame(data.goalReachedDate, 'day'))
    const updatedData = {
      ...data,
      currentStreak: streak,
      longestStreak,
      goalReachedToday,
      goalReachedDate: claim ? today.toISOString() : data.goalReachedDate,
      lastStreakDate: streak > 0 ? through.toISOString() : data.lastStreakDate
    }

    if (!await saveStreakData(updatedData, uid)) return null
    return markGoal ? { ...updatedData, isFirstTimeToday: claim } : updatedData
  }).catch(() => null) // Background refresh cannot claim an unsaved goal alert.
}

/**
 * Quick check: does today's step count meet the goal?
 * Also returns whether this is the FIRST time it was reached today (for celebration).
 */
const checkDailyGoal = async () => {
  const uid = getCurrentAccountId()
  const todaySteps = await getTodaySteps(uid)
  const data = await getStreakData(uid)
  if (!uid || uid !== getCurrentAccountId()) return { isFirstTimeToday: false }
  const goalMet = todaySteps >= data.dailyGoal
  const today = moment().startOf('day').toISOString()

  // Was goal already celebrated today?
  const alreadyCelebrated =
    data.goalReachedDate &&
    moment(data.goalReachedDate).isSame(today, 'day')

  const isFirstTimeToday = goalMet && !alreadyCelebrated

  if (isFirstTimeToday) {
    // Mark as celebrated and recalculate streak
    const updated = await calculateStreak(uid, true)
    if (!updated || uid !== getCurrentAccountId()) return { isFirstTimeToday: false }
    return {
      goalMet: todaySteps >= updated.dailyGoal,
      isFirstTimeToday: todaySteps >= updated.dailyGoal &&
        updated.isFirstTimeToday === true && updated.goalReachedDate === today,
      todaySteps,
      dailyGoal: updated.dailyGoal,
      currentStreak: updated.currentStreak,
      longestStreak: updated.longestStreak
    }
  }

  return {
    goalMet,
    isFirstTimeToday: false,
    todaySteps,
    dailyGoal: data.dailyGoal,
    currentStreak: data.currentStreak,
    longestStreak: data.longestStreak
  }
}

/**
 * Lightweight version: returns streak data + today's steps without
 * the expensive backwards calculation. Use for UI display.
 */
const getStreakSummary = async () => {
  const uid = getCurrentAccountId()
  if (!uid) return null
  const data = await getStreakData(uid)
  const todaySteps = await getTodaySteps(uid)
  if (uid !== getCurrentAccountId()) return null

  return {
    todaySteps,
    dailyGoal: data.dailyGoal,
    currentStreak: data.currentStreak,
    longestStreak: data.longestStreak || 0,
    goalReachedToday: todaySteps >= data.dailyGoal,
    progress: Math.min((todaySteps / data.dailyGoal) * 100, 100)
  }
}

export {
  getStreakData,
  saveStreakData,
  setDailyGoal,
  getTodaySteps,
  calculateStreak,
  checkDailyGoal,
  getStreakSummary,
  DEFAULT_DAILY_GOAL
}
