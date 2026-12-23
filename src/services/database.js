import AsyncStorage from '@react-native-async-storage/async-storage'
import auth from '@react-native-firebase/auth'

const clearedAccounts = new Set()

export const getCurrentAccountId = () => auth().currentUser?.uid

const accountPrefix = (uid) => `travelfit:account:${encodeURIComponent(uid)}:`

const canUseAccount = (uid) =>
  !!uid && uid === getCurrentAccountId() && !clearedAccounts.has(uid)

const getData = async (type, accountId, { strict = false } = {}) => {
  const uid = typeof accountId === 'string' ? accountId : getCurrentAccountId()
  if (!canUseAccount(uid)) return null

  try {
    const value = await AsyncStorage.getItem(accountPrefix(uid) + type)
    return canUseAccount(uid) ? value : null
  } catch (error) {
    if (strict) throw error
    return null
  }
}

const storeData = async (type, value, uid = getCurrentAccountId()) => {
  if (!canUseAccount(uid)) return
  await AsyncStorage.setItem(accountPrefix(uid) + type, value)
}

const removeData = async (type, uid = getCurrentAccountId()) => {
  if (!canUseAccount(uid)) return
  await AsyncStorage.removeItem(accountPrefix(uid) + type)
}

const getListData = async (type, uid, options) => {
  try {
    const raw = await getData(type, uid, options)
    if (raw == null) return {}
    const data = JSON.parse(raw)
    if (options?.strict && (!data || typeof data !== 'object' || Array.isArray(data))) {
      throw new Error('Invalid saved account data')
    }
    return data || {}
  } catch (error) {
    // Only a missing record may initialize settings during a read-modify-write.
    if (options?.strict) throw error
    return {}
  }
}

const setListData = async (type, value, uid) => {
  await storeData(type, JSON.stringify(value), uid)
}

const getUserData = async (uid) => {
  return getListData('user_data', uid)
}

const setUserData = async (value, uid) => {
  return setListData('user_data', value, uid)
}

const getUserSettings = async (uid, options) => {
  return getListData('user_settings', uid, options)
}

const setUserSettings = async (value, uid) => {
  return setListData('user_settings', value, uid)
}

export const clearLocalAccountData = async (uid) => {
  if (!uid) return

  clearedAccounts.add(uid)
  const prefix = accountPrefix(uid)
  const keys = (await AsyncStorage.getAllKeys()).filter((key) =>
    key.startsWith(prefix)
  )
  if (keys.length) await AsyncStorage.multiRemove(keys)
}

export {
  getData,
  storeData,
  removeData,
  getListData,
  setListData,
  getUserData,
  setUserData,
  getUserSettings,
  setUserSettings
}
