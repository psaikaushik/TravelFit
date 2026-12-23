import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, NativeEventEmitter, NativeModules, Platform } from 'react-native'
import { Notifications } from 'react-native-notifications'
import { useQueryClient } from '@tanstack/react-query'
import { updateProgress } from './helpers'
import { checkDailyGoal } from './streak'
import { getNotificationPrefs, isInQuietHours } from './notifications'
import { getCurrentAccountId } from './database'

const useBackgroundTasks = () => {
  const queryClient = useQueryClient()
  const mounted = useRef(false)
  const syncing = useRef(false)
  const syncQueued = useRef(false)
  const { current: uid } = useRef(getCurrentAccountId())
  const [status, setStatus] = useState('syncing')

  const sync = useCallback(async () => {
    if (!mounted.current || !uid || getCurrentAccountId() !== uid) return
    if (syncing.current) {
      syncQueued.current = true
      return
    }
    syncing.current = true
    setStatus('syncing')
    let result
    try {
      result = await updateProgress(queryClient)
      if (!mounted.current || getCurrentAccountId() !== uid) return
      setStatus(result.status)

      // Daily totals can change after a route finishes, or before the first
      // sample on a newly selected route. Refresh all visible Health views.
      if (!['ready', 'complete', 'empty'].includes(result.status)) return

      const goal = await checkDailyGoal()
      if (!mounted.current || getCurrentAccountId() !== uid) return
      await Promise.all([
        queryClient.invalidateQueries(['stats']),
        queryClient.invalidateQueries(['weekly-stats']),
        queryClient.invalidateQueries(['monthly-stats']),
        queryClient.invalidateQueries(['streak']),
        queryClient.invalidateQueries(['streak-profile'])
      ])
      if (!mounted.current || getCurrentAccountId() !== uid) return
      // Preferences may have changed while Health and the views refreshed.
      const prefs = await getNotificationPrefs(uid)
      if (!mounted.current || getCurrentAccountId() !== uid) return
      if (!prefs.enabled || isInQuietHours(prefs)) return

      if (prefs.milestoneAlerts) {
        for (const { name } of result.alerts || []) {
          Notifications.postLocalNotification({
            title: `${name} Badge`,
            body: `You've reached ${name} on your virtual route.`,
            category: 'BADGE',
            accountId: uid,
            silent: false
          })
        }
      }

      if (prefs.dailyGoalReminder && goal.isFirstTimeToday) {
        Notifications.postLocalNotification({
          title: 'Daily Goal Reached!',
          body: `You hit ${goal.dailyGoal.toLocaleString()} steps today!`,
          category: 'GOAL',
          accountId: uid,
          silent: false
        })
      }
    } catch {
      // An alert delivery failure does not undo saved walking progress.
      if (!result && mounted.current && getCurrentAccountId() === uid) setStatus('unavailable')
    } finally {
      // A step event can arrive after the ongoing query took its snapshot.
      const runAgain = syncQueued.current && mounted.current && getCurrentAccountId() === uid
      syncQueued.current = false
      syncing.current = false
      if (runAgain) void sync()
    }
  }, [queryClient, uid])

  useEffect(() => {
    mounted.current = true
    // RCTEventEmitter drops events when its native listener count is zero.
    const health = Platform.OS === 'ios' && NativeModules.AppleHealthKit
    const steps = health && new NativeEventEmitter(health).addListener('healthKit:StepCount:new', sync)
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync()
    })
    sync()

    return () => {
      mounted.current = false
      if (steps) steps.remove()
      appState.remove()
    }
  }, [sync])

  return { status, sync }
}

export default useBackgroundTasks
