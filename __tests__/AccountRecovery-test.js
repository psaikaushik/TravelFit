import { Alert } from 'react-native'
import { deleteAccount } from '../src/services/api'
import { clearLocalAccountData, getCurrentAccountId, getUserData, setUserData } from '../src/services/database'
import { checkFlow } from '../src/services/helpers'
import { clearNotifications } from '../src/services/notifications'
import { finishPendingAccountDeletion, getAccountEntryRoute, getInitialRoute } from '../src/services/users'

const mockRef = jest.fn()
const mockSignOut = jest.fn()
const user = { uid: 'walker', reload: jest.fn() }
const profile = { name: 'Demo Walker', email: 'walker@example.com', createdTime: '2026-11-25T00:00:00Z' }
const denied = Object.assign(new Error('Permission denied'), { code: 'database/permission-denied' })

jest.mock('@react-native-firebase/database', () => () => ({ ref: mockRef }))
jest.mock('@react-native-firebase/auth', () => () => ({ signOut: mockSignOut }))
jest.mock('../src/services/api', () => ({ deleteAccount: jest.fn() }))
jest.mock('../src/services/database', () => ({
  clearLocalAccountData: jest.fn(),
  getCurrentAccountId: jest.fn(),
  getUserData: jest.fn(),
  setUserData: jest.fn()
}))
jest.mock('../src/services/helpers', () => ({ checkFlow: jest.fn() }))
jest.mock('../src/services/notifications', () => ({ clearNotifications: jest.fn() }))

const snapshot = (value) => ({ once: async () => ({ val: () => value }) })
const rejection = (error) => ({ once: async () => { throw error } })

beforeEach(() => {
  jest.resetAllMocks()
  jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  getCurrentAccountId.mockReturnValue(user.uid)
  getUserData.mockResolvedValue({ ...profile, deletionPending: true })
  mockSignOut.mockImplementation(async () => { getCurrentAccountId.mockReturnValue(undefined) })
})

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

test('a normal relaunch can restore the saved trip without a network connection', async () => {
  getUserData.mockResolvedValue(profile)
  checkFlow.mockResolvedValue('Main')
  await expect(getInitialRoute(user)).resolves.toBe('Main')
  expect(user.reload).not.toHaveBeenCalled()
  expect(mockRef).not.toHaveBeenCalled()
})

test('relaunch after an interrupted deletion checks the server before resuming a cached trip', async () => {
  mockRef.mockReturnValueOnce(rejection(denied)).mockReturnValueOnce(snapshot(true))
  await expect(getInitialRoute(user)).resolves.toBe('Welcome')
  expect(user.reload).toHaveBeenCalledTimes(1)
  expect(deleteAccount).toHaveBeenCalledWith(user.uid)
  expect(clearLocalAccountData).toHaveBeenCalledWith(user.uid)
  expect(checkFlow).not.toHaveBeenCalled()
})

test('a local flag alone cannot authorize deletion if the original request never arrived', async () => {
  mockRef.mockReturnValue(snapshot(profile))
  checkFlow.mockResolvedValue('Main')
  await expect(getInitialRoute(user)).resolves.toBe('Main')
  expect(setUserData).toHaveBeenCalledWith(profile, user.uid)
  expect(deleteAccount).not.toHaveBeenCalled()
  expect(clearLocalAccountData).not.toHaveBeenCalled()
})

test('relaunch after Firebase already deleted the user completes only local cleanup', async () => {
  user.reload.mockRejectedValue({ code: 'auth/user-not-found' })
  await expect(getInitialRoute(user)).resolves.toBe('Welcome')
  expect(clearLocalAccountData).toHaveBeenCalledWith(user.uid)
  expect(mockSignOut).toHaveBeenCalledTimes(1)
  expect(mockRef).not.toHaveBeenCalled()
  expect(deleteAccount).not.toHaveBeenCalled()
})

test.each(['auth/user-token-expired', 'auth/invalid-user-token'])('%s clears signed-out alerts without deleting local trips', async (code) => {
  user.reload.mockRejectedValue({ code })
  await expect(getInitialRoute(user)).resolves.toBe('Welcome')
  expect(mockSignOut).toHaveBeenCalledTimes(1)
  expect(clearNotifications).toHaveBeenCalledTimes(1)
  expect(mockSignOut.mock.invocationCallOrder[0]).toBeLessThan(clearNotifications.mock.invocationCallOrder[0])
  expect(deleteAccount).not.toHaveBeenCalled()
  expect(clearLocalAccountData).not.toHaveBeenCalled()
})

test('a native alert cleanup failure cannot strand an expired session at startup', async () => {
  user.reload.mockRejectedValue({ code: 'auth/user-token-expired' })
  clearNotifications.mockImplementation(() => { throw new Error('Native notifications unavailable') })
  await expect(getInitialRoute(user)).resolves.toBe('Welcome')
  expect(Alert.alert).toHaveBeenCalledWith('Signed out', expect.stringContaining('Notification Center'))
  expect(deleteAccount).not.toHaveBeenCalled()
  expect(clearLocalAccountData).not.toHaveBeenCalled()
})

test('a token error after the current account changes leaves replacement alerts alone', async () => {
  user.reload.mockImplementation(async () => {
    getCurrentAccountId.mockReturnValue('replacement')
    throw Object.assign(new Error('Expired session'), { code: 'auth/invalid-user-token' })
  })
  await expect(getInitialRoute(user)).resolves.toBeNull()
  expect(mockSignOut).not.toHaveBeenCalled()
  expect(clearNotifications).not.toHaveBeenCalled()
  expect(deleteAccount).not.toHaveBeenCalled()
  expect(clearLocalAccountData).not.toHaveBeenCalled()
})

test('an offline deletion check neither opens nor erases the cached trip', async () => {
  user.reload.mockRejectedValue({ code: 'auth/network-request-failed' })
  await expect(getInitialRoute(user)).rejects.toMatchObject({ code: 'auth/network-request-failed' })
  expect(checkFlow).not.toHaveBeenCalled()
  expect(clearLocalAccountData).not.toHaveBeenCalled()
  expect(deleteAccount).not.toHaveBeenCalled()
})

test('healthy sign-in restores the account without looking for a deletion marker', async () => {
  mockRef.mockReturnValue(snapshot(profile))
  checkFlow.mockResolvedValue('Main')
  await expect(getAccountEntryRoute(user)).resolves.toBe('Main')
  expect(mockRef.mock.calls).toEqual([['users/walker']])
  expect(setUserData).toHaveBeenCalledWith(profile, user.uid)
  expect(deleteAccount).not.toHaveBeenCalled()
})

test('a provider display name longer than the database allows cannot block account creation', async () => {
  const set = jest.fn()
  mockRef.mockReturnValue({ ...snapshot(null), set })
  checkFlow.mockResolvedValue('AppleHealth')
  await expect(getAccountEntryRoute({ ...user, email: profile.email, displayName: 'x'.repeat(101) }))
    .resolves.toBe('AppleHealth')
  expect(set).toHaveBeenCalledWith(expect.objectContaining({ name: 'TravelFit Walker', email: profile.email }))
})

test('an offline profile read does not fall through to account deletion', async () => {
  const offline = Object.assign(new Error('Offline'), { code: 'database/network-error' })
  mockRef.mockReturnValue(rejection(offline))
  await expect(getAccountEntryRoute(user)).rejects.toBe(offline)
  expect(mockRef.mock.calls).toEqual([['users/walker']])
  expect(deleteAccount).not.toHaveBeenCalled()
})

test('permission denial without a readable marker preserves the original profile error', async () => {
  mockRef.mockReturnValueOnce(rejection(denied)).mockReturnValueOnce(rejection({ code: 'database/permission-denied' }))
  await expect(getAccountEntryRoute(user)).rejects.toBe(denied)
  expect(mockRef.mock.calls).toEqual([['users/walker'], ['account_deletions/walker']])
  expect(deleteAccount).not.toHaveBeenCalled()
})

test('a confirmed deletion marker finishes deletion and returns to Welcome', async () => {
  mockRef.mockReturnValueOnce(rejection(denied)).mockReturnValueOnce(snapshot(true))
  await expect(getAccountEntryRoute(user)).resolves.toBe('Welcome')
  expect(deleteAccount).toHaveBeenCalledWith(user.uid)
  expect(clearLocalAccountData).toHaveBeenCalledWith(user.uid)
  expect(mockSignOut).toHaveBeenCalledTimes(1)
  expect(clearNotifications).toHaveBeenCalledTimes(1)
  expect(Alert.alert).toHaveBeenCalledWith('Account deleted', 'TravelFit finished deleting your account.')
  expect(setUserData).not.toHaveBeenCalled()
  expect(checkFlow).not.toHaveBeenCalled()
})

test('a transient failure while finishing deletion can be retried without starting a normal session', async () => {
  mockRef.mockReturnValueOnce(rejection(denied)).mockReturnValueOnce(snapshot(true))
  deleteAccount.mockRejectedValueOnce({ code: 'functions/unavailable' })
  await expect(getAccountEntryRoute(user)).rejects.toMatchObject({ code: 'account/deletion-pending' })
  expect(clearLocalAccountData).not.toHaveBeenCalled()
  expect(mockSignOut).not.toHaveBeenCalled()
  expect(checkFlow).not.toHaveBeenCalled()
})

test('deletion finishing after an account switch leaves the new session alone', async () => {
  mockRef.mockReturnValueOnce(rejection(denied)).mockReturnValueOnce(snapshot(true))
  deleteAccount.mockImplementationOnce(async () => { getCurrentAccountId.mockReturnValue('new-walker') })
  await expect(getAccountEntryRoute(user)).resolves.toBeNull()
  expect(clearLocalAccountData).toHaveBeenCalledWith(user.uid)
  expect(mockSignOut).not.toHaveBeenCalled()
  expect(clearNotifications).not.toHaveBeenCalled()
  expect(Alert.alert).not.toHaveBeenCalled()
})

test.each([
  ['profile', () => getAccountEntryRoute(user), null],
  ['Apple deletion precheck', () => finishPendingAccountDeletion(user.uid), true]
])('a stalled %s read times out and ignores the late response', async (_, lookup, delayedValue) => {
  jest.useFakeTimers()
  let finish
  const request = new Promise(resolve => { finish = resolve })
  const set = jest.fn()
  mockRef.mockReturnValue({ once: () => request, set })

  const pending = lookup()
  jest.advanceTimersByTime(15000)
  await expect(pending).rejects.toMatchObject({ code: 'auth/network-request-failed' })
  finish({ val: () => delayedValue })
  await request

  expect(set).not.toHaveBeenCalled()
  expect(setUserData).not.toHaveBeenCalled()
  expect(checkFlow).not.toHaveBeenCalled()
  expect(deleteAccount).not.toHaveBeenCalled()
  expect(mockSignOut).not.toHaveBeenCalled()
})

test('a missing profile read for a superseded account cannot start a write or navigation', async () => {
  const set = jest.fn()
  mockRef.mockReturnValue({
    set,
    once: async () => {
      getCurrentAccountId.mockReturnValue('other')
      return { val: () => null }
    }
  })
  await expect(getAccountEntryRoute(user)).resolves.toBeNull()
  expect(set).not.toHaveBeenCalled()
  expect(setUserData).not.toHaveBeenCalled()
  expect(checkFlow).not.toHaveBeenCalled()
})
