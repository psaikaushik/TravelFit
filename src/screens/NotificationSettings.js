import React, { useState, useCallback, useEffect, useRef } from 'react'
import { AppState, Linking, SafeAreaView, StatusBar } from 'react-native'
import {
  Box,
  Text,
  VStack,
  HStack,
  Switch,
  Flex,
  Pressable,
  ScrollView,
  useToast
} from 'native-base'
import { useNavigation } from '@react-navigation/native'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import BackSVG from '../assets/icons/back.svg'
import { getCurrentAccountId } from '../services/database'
import {
  canDisplayNotifications,
  clearNotifications,
  getNotificationPrefs,
  registerNotifications,
  saveNotificationPrefs
} from '../services/notifications'

const NotificationSettings = () => {
  const { goBack } = useNavigation()
  const queryClient = useQueryClient()
  const toast = useToast()
  const uid = getCurrentAccountId()
  const [saving, setSaving] = useState(false)
  const saveInFlight = useRef(false)

  const { data: prefs, isLoading } = useQuery(
    ['notification-prefs', uid],
    () => getNotificationPrefs(uid),
    { enabled: !!uid }
  )

  const { data: canDisplay, refetch: refreshPermission } = useQuery(
    ['notification-permission', uid],
    canDisplayNotifications,
    { enabled: !!uid && !!prefs?.enabled && !saving, retry: false }
  )

  useEffect(() => {
    if (!prefs?.enabled || saving) return
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active' && getCurrentAccountId() === uid) void refreshPermission()
    })
    return () => listener.remove()
  }, [prefs?.enabled, refreshPermission, saving, uid])

  const updatePref = useCallback(
    async (key, value) => {
      if (!uid || getCurrentAccountId() !== uid || saveInFlight.current || prefs[key] === value) return
      saveInFlight.current = true
      setSaving(true)
      const updated = { ...prefs, [key]: value }

      try {
        await saveNotificationPrefs(updated, uid)
        if (getCurrentAccountId() !== uid) return
        queryClient.setQueryData(['notification-prefs', uid], updated)
        if (key === 'enabled') {
          try {
            if (value) await registerNotifications()
            else clearNotifications()
          } catch {
            if (getCurrentAccountId() === uid) {
              toast.show({ status: 'error', description: 'Preference saved. Check notification permissions in iOS Settings.' })
            }
          }
        }
      } catch {
        if (getCurrentAccountId() === uid) {
          toast.show({ status: 'error', description: 'Could not update notifications. Try again.' })
        }
      } finally {
        saveInFlight.current = false
        setSaving(false)
      }
    },
    [prefs, queryClient, toast, uid]
  )

  const formatHour = (hour) => {
    if (hour === 0) return '12:00 AM'
    if (hour === 12) return '12:00 PM'
    if (hour > 12) return `${hour - 12}:00 PM`
    return `${hour}:00 AM`
  }

  if (isLoading || !prefs) return null

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#F3F3F6' }}>
      <StatusBar barStyle="dark-content" />

      {/* Header */}
      <Flex direction="row" align="center" px="16px" py="12px">
        <Pressable
          onPress={goBack}
          p="4px"
          testID="notifications-back"
          accessibilityLabel="Go back"
          accessibilityRole="button"
        >
          <BackSVG />
        </Pressable>
        <Text
          fontSize="20px"
          fontWeight="700"
          ml="12px"
          accessibilityRole="header"
        >
          Notifications
        </Text>
      </Flex>

      <ScrollView testID="notifications-content" flex="1" px="20px" showsVerticalScrollIndicator={false}>
        <VStack space="4" pb="40px">
          {/* Master Toggle */}
          <Box bg="white" borderRadius="16px" p="20px">
            <HStack justifyContent="space-between" alignItems="center">
              <VStack flex="1" mr="12px">
                <Text fontSize="16px" fontWeight="600">
                  All Notifications
                </Text>
                <Text fontSize="13px" color="gray.500" mt="2px">
                  Allow achievement alerts. Manage device permissions in iOS Settings.
                </Text>
              </VStack>
              <Switch
                isChecked={prefs.enabled}
                isDisabled={saving}
                onToggle={(value) => updatePref('enabled', value)}
                testID="notifications-master"
                accessibilityLabel="Toggle all notifications"
              />
            </HStack>
          </Box>

          {prefs.enabled && !saving && canDisplay === false && (
            <Box bg="white" borderRadius="16px" p="20px">
              <Text color="gray.700">iOS is blocking TravelFit alerts. Allow notifications in Settings to receive them.</Text>
              <Pressable
                accessibilityRole="button"
                testID="notifications-system-settings"
                accessibilityLabel="Open iOS Settings"
                py="12px"
                onPress={() => Linking.openSettings().catch(() => {
                  toast.show({ status: 'error', description: 'Open Settings, then Notifications, then TravelFit.' })
                })}
              >
                <Text fontWeight="600" color="primary.400">Open iOS Settings</Text>
              </Pressable>
            </Box>
          )}

          {/* Individual Toggles */}
          <Box
            bg="white"
            borderRadius="16px"
            p="20px"
            opacity={prefs.enabled ? 1 : 0.5}
          >
            <VStack space="5">
              {/* Milestone Alerts */}
              <HStack justifyContent="space-between" alignItems="center">
                <VStack flex="1" mr="12px">
                  <Text fontSize="16px" fontWeight="600">
                    Milestone Alerts
                  </Text>
                  <Text fontSize="13px" color="gray.500" mt="2px">
                    Notify when you reach a landmark
                  </Text>
                </VStack>
                <Switch
                  isChecked={prefs.milestoneAlerts}
                  onToggle={(value) => updatePref('milestoneAlerts', value)}
                  isDisabled={saving || !prefs.enabled}
                  testID="notifications-milestones"
                  accessibilityLabel="Toggle milestone alerts"
                />
              </HStack>

              {/* Daily Goal Alerts */}
              <HStack justifyContent="space-between" alignItems="center">
                <VStack flex="1" mr="12px">
                  <Text fontSize="16px" fontWeight="600">
                    Daily Goal Alerts
                  </Text>
                  <Text fontSize="13px" color="gray.500" mt="2px">
                    Notify when you reach your step goal
                  </Text>
                </VStack>
                <Switch
                  isChecked={prefs.dailyGoalReminder}
                  onToggle={(value) => updatePref('dailyGoalReminder', value)}
                  isDisabled={saving || !prefs.enabled}
                  testID="notifications-goal"
                  accessibilityLabel="Toggle daily goal alerts"
                />
              </HStack>
            </VStack>
          </Box>

          {/* Quiet Hours */}
          <Box
            bg="white"
            borderRadius="16px"
            p="20px"
            opacity={prefs.enabled ? 1 : 0.5}
          >
            <VStack space="3">
              <Text fontSize="16px" fontWeight="600">
                Quiet Hours
              </Text>
              <Text fontSize="13px" color="gray.500">
                No notifications will be sent during quiet hours
              </Text>
              <HStack
                justifyContent="space-between"
                alignItems="center"
                bg="#F3F3F6"
                borderRadius="12px"
                px="16px"
                py="14px"
                mt="4px"
              >
                <VStack alignItems="center" flex="1">
                  <Text fontSize="12px" color="gray.600" fontWeight="500">
                    From
                  </Text>
                  <Text fontSize="18px" fontWeight="700" color="primary.400">
                    {formatHour(prefs.quietHoursStart)}
                  </Text>
                </VStack>
                <Text fontSize="16px" color="gray.300" mx="8px">
                  -
                </Text>
                <VStack alignItems="center" flex="1">
                  <Text fontSize="12px" color="gray.600" fontWeight="500">
                    To
                  </Text>
                  <Text fontSize="18px" fontWeight="700" color="primary.400">
                    {formatHour(prefs.quietHoursEnd)}
                  </Text>
                </VStack>
              </HStack>
            </VStack>
          </Box>
        </VStack>
      </ScrollView>
    </SafeAreaView>
  )
}

export default NotificationSettings
