import { AppState, DeviceEventEmitter, NativeModules, Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import firebase from '@react-native-firebase/app'
import auth from '@react-native-firebase/auth'
import database from '@react-native-firebase/database'
import functions from '@react-native-firebase/functions'
import HealthKit from 'react-native-health'
import { navigationRef } from '../src/routes/RootNavigation'

// A disposable checkout imports this file only for the demo simulator test app.
const { projectId, apiKey } = firebase.app().options
if (
  Platform.OS !== 'ios' ||
  NativeModules.TravelFitSimulatorGuard?.isSimulator !== true ||
  projectId !== 'demo-travelfit-audit' ||
  apiKey !== `AIza${'0'.repeat(35)}`
) {
  throw new Error('The TravelFit simulator fixture requires an isolated demo app.')
}

auth().useEmulator('http://127.0.0.1:19099')
database().useEmulator('127.0.0.1', 19000)
functions().useEmulator('127.0.0.1', 19501)

// The last launch exercises Skip with both accounts already deleted.
// Queue only this key's removal before the router reads local storage.
if (NativeModules.TravelFitSimulatorGuard.repeatIntro) {
  void AsyncStorage.removeItem('onboarding_completed')
}

let healthConnected = false
let stepCount = 1200
// Observe the round trip on the JS bus without registering another native
// HealthKit listener. A broken app subscription must leave the count at 1,200.
DeviceEventEmitter.addListener('healthKit:StepCount:new', (event) => {
  if (healthConnected && stepCount === 1200 && event?.travelFitFixtureSteps === 1500) {
    stepCount = event.travelFitFixtureSteps
  }
})

AppState.addEventListener('change', (state) => {
  if (healthConnected && state === 'background') stepCount = 20000
})

HealthKit.initHealthKit = (_options, callback) => {
  healthConnected = true
  // Opening Routes leaves the current map mounted. No refresh or resume event
  // is involved, and XCTest controls exactly when the native event fires.
  const unsubscribe = navigationRef.addListener('state', () => {
    if (navigationRef.getCurrentRoute()?.name !== 'Trip') return
    unsubscribe()
    NativeModules.TravelFitSimulatorGuard.postStepCountUpdate()
  })
  callback(null, true)
}
HealthKit.getDailyStepCountSamples = (_options, callback) => {
  const now = new Date().toISOString()
  callback(null, [{ startDate: now, endDate: now, value: stepCount }])
}
