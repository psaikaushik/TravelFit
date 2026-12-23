import { Alert, Platform } from 'react-native'
import database from '@react-native-firebase/database'
import auth from '@react-native-firebase/auth'
import { clearLocalAccountData, getCurrentAccountId, getUserData, setUserData } from './database'
import { deleteAccount } from './api'
import { checkFlow } from './helpers'
import { clearNotifications } from './notifications'

const isPermissionDenied = (error) => error?.code === 'database/permission-denied'

// An offline Realtime Database read can wait indefinitely for a connection.
// Bound the read itself so a late response cannot start a profile write or deletion.
const readAccountValue = async (path) => {
  let timer
  try {
    const snapshot = await Promise.race([
      database().ref(path).once('value'),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('Account lookup timed out.'), {
          code: 'auth/network-request-failed'
        })), 15000)
      })
    ])
    return snapshot.val()
  } finally {
    clearTimeout(timer)
  }
}

export const getProfile = (uid = auth().currentUser.uid) =>
  readAccountValue(`users/${uid}`)

export const setProfile = async (data, uid = auth().currentUser.uid) =>
  database().ref(`users/${uid}`).set(data)

export const finishPendingAccountDeletion = async (uid) => {
  if (!uid || getCurrentAccountId() !== uid) return false

  let marker
  try {
    marker = await readAccountValue(`account_deletions/${uid}`)
  } catch (error) {
    if (isPermissionDenied(error)) return false
    throw error
  }
  if (marker !== true || getCurrentAccountId() !== uid) return false

  try {
    await deleteAccount(uid)
  } catch {
    throw Object.assign(new Error('An interrupted deletion is pending.'), { code: 'account/deletion-pending' })
  }
  await finishLocalDeletion(uid)
  return true
}

const clearSignedOutAlerts = () => {
  if (Platform.OS !== 'ios') return true
  try {
    clearNotifications()
    return true
  } catch {
    return false
  }
}

const finishLocalDeletion = async (uid) => {
  let localCleared = true
  try {
    await clearLocalAccountData(uid)
  } catch {
    localCleared = false
  }
  if (getCurrentAccountId() === uid) await auth().signOut()
  if (!getCurrentAccountId()) {
    if (!clearSignedOutAlerts()) localCleared = false
    Alert.alert('Account deleted', localCleared
      ? 'TravelFit finished deleting your account.'
      : 'TravelFit deleted your account. Removing the app clears any remaining local data.')
  }
}

// An interrupted signup can leave a Firebase Auth user without a profile.
export const cacheAccountProfile = async (user, name = user.displayName) => {
  let profile
  try {
    profile = await getProfile(user.uid)
    if (getCurrentAccountId() !== user.uid) return null
    if (!profile?.name) {
      // Apple and existing Auth accounts can supply names outside the database limits.
      const displayName = name?.trim()
      profile = {
        name: displayName && displayName.length <= 100 ? displayName : 'TravelFit Walker',
        email: user.email || profile?.email || '',
        createdTime: profile?.createdTime || user.metadata?.creationTime || new Date().toISOString()
      }
      await setProfile(profile, user.uid)
    }
  } catch (error) {
    if (isPermissionDenied(error) && await finishPendingAccountDeletion(user.uid)) return null
    throw error
  }
  if (getCurrentAccountId() !== user.uid) return null
  await setUserData(profile, user.uid)
  return profile
}

export const getAccountEntryRoute = async (user, name) => {
  if (await cacheAccountProfile(user, name) === null) {
    return getCurrentAccountId() ? null : 'Welcome'
  }
  if (getCurrentAccountId() !== user.uid) return null
  const route = await checkFlow(user)
  return getCurrentAccountId() === user.uid ? route : null
}

export const getInitialRoute = async (user) => {
  if (!user) return checkFlow(user)
  const { uid } = user
  const cached = await getUserData(uid)
  if (getCurrentAccountId() !== uid) return null

  // The request may have reached Firebase even if the app never got a response.
  // Only the server marker authorizes a retry. A local flag just forces a check.
  if (cached.deletionPending) {
    try {
      await user.reload()
    } catch (error) {
      if (error.code === 'auth/user-not-found') {
        await finishLocalDeletion(uid)
        return getCurrentAccountId() ? null : 'Welcome'
      }
      if (error.code === 'auth/user-token-expired' || error.code === 'auth/invalid-user-token') {
        if (getCurrentAccountId() === uid) await auth().signOut()
        if (getCurrentAccountId()) return null
        if (!clearSignedOutAlerts()) {
          Alert.alert('Signed out', 'Some TravelFit alerts may remain in Notification Center.')
        }
        return 'Welcome'
      }
      throw error
    }
    if (getCurrentAccountId() !== uid) return null
    return getAccountEntryRoute(user)
  }
  if (!cached.name) return getAccountEntryRoute(user)
  const route = await checkFlow(user)
  return getCurrentAccountId() === uid ? route : null
}

export const updateProfile = async (data) =>
  database().ref(`users/${auth().currentUser.uid}`).update(data)

export default { getProfile, setProfile, updateProfile }
