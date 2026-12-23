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

  let refresh = false
  const saved = await withStreakUpdate(uid, async (data) => {
    refresh = goal !== data.dailyGoal &&
      !!(data.calculatedMidnight || data.currentStreak || data.goalReachedToday)
    data.dailyGoal = goal
    return await saveStreakData(data, uid) ? data : null
  })
  if (!saved || uid !== getCurrentAccountId()) return null
  // An in-flight calculation reads the new goal inside its write transaction.
  // Let that refresh finish without blocking Profile on the same Health read.
  if (!refresh || historyReads.has(uid)) return saved

  // Save the preference first, then refresh any cached streak outside the
  // write queue. A missing Health response must not undo the goal change.
  const updated = await calculateStreak(uid)
  return uid === getCurrentAccountId() ? (updated || saved) : null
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

// Midnight is an instant in the original zone. After flying west it may be
// yesterday locally, even though the walker has already celebrated this date.
const celebratedOn = (data, day) => data.goalReachedDay
  ? data.goalReachedDay === day.format('YYYY-MM-DD')
  : !!data.goalReachedDate && day.isSame(data.goalReachedDate, 'day')

// Progress, Profile and a foreground sync may request the same year of data.
// Only share a pending read. Never reuse a finished snapshot for a later walk.
const historyReads = new Map()
const readHistory = (uid, start) => {
  const pending = historyReads.get(uid)
  if (pending?.start === start) return pending.promise
  const promise = getStepsNumAtDate(start, uid).catch(() => null).finally(() => {
    if (historyReads.get(uid)?.promise === promise) historyReads.delete(uid)
  })
  historyReads.set(uid, { start, promise })
  return promise
}

// If today's goal is still in progress, a streak can continue from yesterday.
const calculateStreak = async (uid = getCurrentAccountId(), markGoal = false) => {
  if (!uid || uid !== getCurrentAccountId()) return null
  const today = moment().startOf('day')
  const midnight = today.toISOString()
  const earliest = today.clone().subtract(364, 'days')
  const samples = await readHistory(uid, earliest.toISOString())
  if (uid !== getCurrentAccountId()) return null
  if (!samples?.length) {
    const cached = await getStreakData(uid, { strict: true }).catch(() => null)
    return uid === getCurrentAccountId() ? cached : null
  }

  const totals = new Map()
  for (const sample of samples) {
    const date = moment(sample.startDate).format('YYYY-MM-DD')
    totals.set(date, (totals.get(date) || 0) + (Number(sample.value) || 0))
  }

  return withStreakUpdate(uid, async (data) => {
    if (midnight !== moment().startOf('day').toISOString()) return null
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
    const claim = markGoal && goalReachedToday && !celebratedOn(data, today)
    const updatedData = {
      ...data,
      calculatedMidnight: midnight,
      calculatedGoal: data.dailyGoal,
      currentStreak: streak,
      longestStreak,
      goalReachedToday,
      goalReachedDate: claim ? midnight : data.goalReachedDate,
      goalReachedDay: claim ? today.format('YYYY-MM-DD') : data.goalReachedDay,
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
  let data = await getStreakData(uid)
  if (!uid || uid !== getCurrentAccountId()) return { isFirstTimeToday: false }
  const goalMet = todaySteps >= data.dailyGoal
  const today = moment().startOf('day')
  const shouldClaim = goalMet && !celebratedOn(data, today)

  // A missed day must break the streak even before the next goal is met.
  // A different local midnight also means Health's day boundaries changed.
  const stale = data.calculatedMidnight !== today.toISOString() || data.calculatedGoal !== data.dailyGoal
  if (stale || shouldClaim || (goalMet && !data.goalReachedToday)) {
    data = await calculateStreak(uid, shouldClaim)
    if (!data || uid !== getCurrentAccountId()) return { isFirstTimeToday: false }
  }

  return {
    goalMet: todaySteps >= data.dailyGoal,
    isFirstTimeToday: shouldClaim && data.isFirstTimeToday === true &&
      todaySteps >= data.dailyGoal && data.goalReachedDate === today.toISOString(),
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
