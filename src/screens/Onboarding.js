import React, { useState, useRef, useCallback, useMemo } from 'react'
import {
  SafeAreaView,
  Pressable,
  StatusBar,
  PanResponder,
  ScrollView,
  View,
  StyleSheet,
  Text
} from 'react-native'
import { Flex, Box } from 'native-base'
import { useNavigation } from '@react-navigation/native'
import AsyncStorage from '@react-native-async-storage/async-storage'

const steps = [
  {
    title: 'Take your steps somewhere new',
    description: 'Pick a virtual route and use your Apple Health steps to explore it from wherever you walk.',
    icon: '↗'
  },
  {
    title: 'Discover a landmark as you walk',
    description: 'Watch your position move along the map, reach landmarks, and see how far you’ve come.',
    icon: '●'
  }
]

const Onboarding = () => {
  const [currentIndex, setCurrentIndex] = useState(0)
  const page = steps[currentIndex]
  const { reset } = useNavigation()
  const leaving = useRef(false)

  const completeOnboarding = useCallback(() => {
    if (leaving.current) return
    leaving.current = true
    // A slow or unavailable store may cause a repeat intro on the next
    // launch. It must never prevent a walker from reaching sign-in.
    void AsyncStorage.setItem('onboarding_completed', 'true').catch(() => {})
    reset({ index: 0, routes: [{ name: 'Welcome' }] })
  }, [reset])

  // A button press must not depend on a later scroll/viewability event.
  const handleNext = () => {
    if (currentIndex < steps.length - 1) setCurrentIndex(currentIndex + 1)
    else completeOnboarding()
  }

  const swipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) => Math.abs(dx) > 15 && Math.abs(dx) > Math.abs(dy) * 2,
    onPanResponderRelease: (_, { dx }) => {
      if (Math.abs(dx) < 40) return
      setCurrentIndex((index) => Math.min(steps.length - 1, Math.max(0, index + (dx < 0 ? 1 : -1))))
    }
  }), [])

  const nextLabel = currentIndex === steps.length - 1 ? 'Get Started' : 'Next'

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#1A2225" />

      <Flex direction="row" justifyContent="flex-end" px={3}>
        <Pressable
          style={styles.skipButton}
          onPress={completeOnboarding}
          onAccessibilityTap={completeOnboarding}
          accessibilityRole="button"
          accessibilityLabel="Skip"
          testID="onboarding-skip"
        >
          <Text style={styles.skipText}>Skip</Text>
        </Pressable>
      </Flex>

      <View style={styles.container} {...swipe.panHandlers}>
        <ScrollView key={currentIndex} contentContainerStyle={styles.page} bounces={false}>
          <Text style={styles.icon} accessible={false}>{page.icon}</Text>
          <Text style={styles.title} accessibilityRole="header" accessibilityLiveRegion="polite">{page.title}</Text>
          <Text style={styles.description}>{page.description}</Text>
        </ScrollView>
      </View>

      <Box alignItems="center" mb={4}>
        <Flex direction="row" justifyContent="center" mb={6}>
          {steps.map((_, index) => (
            <Box
              key={index}
              style={[
                styles.dot,
                currentIndex === index ? styles.dotActive : styles.dotInactive
              ]}
            />
          ))}
        </Flex>

        <Pressable
          style={styles.nextButton}
          onPress={handleNext}
          onAccessibilityTap={handleNext}
          accessibilityRole="button"
          testID="onboarding-next"
          accessibilityLabel={nextLabel}
        >
          <Text style={styles.nextButtonText}>{nextLabel}</Text>
        </Pressable>
      </Box>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1A2225'
  },
  page: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28
  },
  skipButton: {
    minWidth: 64,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center'
  },
  skipText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '500'
  },
  icon: {
    color: '#C4EB64',
    fontSize: 64,
    lineHeight: 76,
    textAlign: 'center',
    marginBottom: 32
  },
  title: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '800',
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 8
  },
  description: {
    fontSize: 16,
    color: '#CCCCCC',
    textAlign: 'center',
    lineHeight: 24
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginHorizontal: 5
  },
  dotActive: {
    backgroundColor: '#C4EB64'
  },
  dotInactive: {
    backgroundColor: '#555555'
  },
  nextButton: {
    backgroundColor: '#C4EB64',
    paddingVertical: 16,
    paddingHorizontal: 48,
    borderRadius: 20,
    width: '85%',
    alignItems: 'center'
  },
  nextButtonText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#1A2225'
  }
})

export default Onboarding
