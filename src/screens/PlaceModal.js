import React from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { Button, Progress, Text } from 'native-base'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

const PlaceModal = ({ route, navigation }) => {
  const { badge } = route.params
  const { name, vicinity, distance, progress = 0 } = badge
  const insets = useSafeAreaInsets()
  const dismiss = () => navigation.goBack()

  return (
    <View style={styles.overlay} accessibilityViewIsModal onAccessibilityEscape={dismiss}>
      <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={dismiss} />
      <View style={[styles.sheet, { paddingBottom: Math.max(24, insets.bottom) }]}>
        <ScrollView bounces={false}>
          <Text color="gray.600" fontWeight="600">{vicinity || 'Landmark'}</Text>
          <Text fontWeight="700" fontSize="24px" accessibilityRole="header" testID="landmark-details">
            {name}
          </Text>
          {Number.isFinite(distance) && (
            <Text mt="2" color="gray.700">{distance.toFixed(2)} km from the start</Text>
          )}
          <Progress value={progress} colorScheme="green" mt="5" />
          <Text mt="2" fontWeight="600">
            {progress >= 100 ? 'Landmark reached' : `${Math.floor(progress)}% of the way there`}
          </Text>
        </ScrollView>
        <Button variant="primary" mt="6" testID="landmark-done" onPress={dismiss}>Done</Button>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(15,24,25,0.48)'
  },
  sheet: {
    backgroundColor: 'white',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    maxHeight: '85%'
  }
})

export default PlaceModal
