import React, { useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Pressable as NativePressable, SafeAreaView, StatusBar, StyleSheet, Text as NativeText } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import { useQueryClient } from '@tanstack/react-query'
import { Flex, Pressable, ScrollView, Text, VStack, useToast } from 'native-base'
import BackSVG from '../assets/icons/back.svg'
import { buildCuratedTrip, VIRTUAL_ROUTES } from '../data/curatedRoutes'
import { getCurrentAccountId, getUserSettings, setUserSettings } from '../services/database'
import { hasActiveTrip } from '../services/helpers'
import { archiveCurrentTrip } from '../services/tripHistory'
import colors from '../theme/colors'

const Trip = () => {
  const navigation = useNavigation()
  const queryClient = useQueryClient()
  const toast = useToast()
  const saving = useRef(false)
  const [selected, setSelected] = useState(null)
  const trips = useMemo(() => VIRTUAL_ROUTES.map(buildCuratedTrip), [])
  const routesDisabled = !!selected

  const startTrip = async (trip, uid = getCurrentAccountId(), confirmedTrip) => {
    if (!uid || getCurrentAccountId() !== uid || saving.current) return
    saving.current = true
    setSelected(trip.curatedRouteId)

    try {
      const previous = await getUserSettings(uid, { strict: true })
      if (getCurrentAccountId() !== uid) return
      if (hasActiveTrip(previous)) {
        // The saved route may change while the picker or the alert is open.
        const confirmed = confirmedTrip &&
          confirmedTrip.curatedRouteId === previous.curatedRouteId &&
          confirmedTrip.tripId === previous.tripId &&
          confirmedTrip.startedTime === previous.startedTime
        if (!previous.completed && !confirmed) {
          Alert.alert(
            'Start a new route?',
            'Your current route will move to Trip History. Your new route starts at zero steps.',
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Start new route', onPress: () => startTrip(trip, uid, previous) }
            ]
          )
          return
        }
        await archiveCurrentTrip(previous, uid)
      }
      if (getCurrentAccountId() !== uid) return

      const startedTime = new Date().toISOString()
      const settings = {
        ...trip,
        tripId: startedTime,
        startedTime,
        health: previous.health,
        healthSetupCompleted: previous.healthSetupCompleted,
        steps: 0,
        cities: []
      }
      await setUserSettings(settings, uid)

      if (getCurrentAccountId() !== uid) return
      await queryClient.cancelQueries(['settings'], { exact: true })
      if (getCurrentAccountId() !== uid) return

      // The map can render the saved route while other query data refreshes.
      queryClient.setQueryData(['settings'], settings)
      void queryClient.invalidateQueries(['stats'])
      navigation.reset({ index: 0, routes: [{ name: 'Main' }] })
    } catch {
      if (getCurrentAccountId() === uid) {
        toast.show({ status: 'error', description: 'Could not start your trip. Please try again.' })
      }
    } finally {
      saving.current = false
      setSelected(null)
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#F3F3F6' }}>
      <StatusBar barStyle="dark-content" />
      {navigation.canGoBack() && (
        <Pressable onPress={navigation.goBack} p="3" alignSelf="flex-start" accessibilityRole="button" accessibilityLabel="Go back" testID="routes-back">
          <BackSVG />
        </Pressable>
      )}
      <ScrollView flex="1" px="20px" contentContainerStyle={{ paddingBottom: 32 }} keyboardShouldPersistTaps="handled" testID="routes-list">
        <Text variant="title" mt="24px" accessibilityRole="header">Choose a virtual route</Text>
        <Text variant="subtitle" mt="2" mb="5">
          Walk wherever you like. Your steps move you between landmarks on the route.
        </Text>
        <VStack space="3">
          {trips.map((trip) => {
            const startingRoute = selected === trip.curatedRouteId
            const activate = () => startTrip(trip)
            return (
              <Flex key={trip.curatedRouteId} bg="white" borderRadius="16px" p="4">
                <Flex bg="primary.400" borderRadius="12px" p="4">
                  <Text color="secondary.400">{trip.badges[0].vicinity} · {trip.distance.toFixed(1)} km</Text>
                  <Text mt="1" color="white" fontSize="20px" fontWeight="700" accessibilityRole="header">{trip.title}</Text>
                </Flex>
                <Text mt="2" mb="3" color="gray.600">
                  {trip.starting.title} → {trip.badges.map(({ name }) => name).join(' → ')}
                </Text>
                <NativePressable
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={`Start ${trip.title} at zero steps`}
                  accessibilityState={{ disabled: routesDisabled, busy: startingRoute }}
                  testID={`route-start-${trip.curatedRouteId}`}
                  disabled={routesDisabled}
                  onPress={activate}
                  onAccessibilityTap={routesDisabled ? undefined : activate}
                  style={({ pressed }) => [
                    styles.routeButton,
                    pressed && styles.pressedRouteButton,
                    routesDisabled && styles.disabledRouteButton
                  ]}
                >
                  {startingRoute ? <ActivityIndicator color="white" /> : <NativeText style={styles.routeButtonLabel}>Start route</NativeText>}
                </NativePressable>
              </Flex>
            )
          })}
        </VStack>
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  routeButton: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    minHeight: 60,
    padding: 12,
    backgroundColor: colors.primary[400],
    borderWidth: 1,
    borderColor: '#F5F5F5',
    borderRadius: 12
  },
  pressedRouteButton: {
    backgroundColor: colors.primary[200]
  },
  disabledRouteButton: {
    opacity: 0.4
  },
  routeButtonLabel: {
    color: 'white',
    fontSize: 18,
    fontWeight: '600',
    textAlign: 'center'
  }
})

export default Trip
