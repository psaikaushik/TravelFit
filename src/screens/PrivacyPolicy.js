import React from 'react'
import { Alert, Linking, SafeAreaView, StatusBar, ScrollView } from 'react-native'
import { Container, Text, Button, VStack, Pressable, Flex } from 'native-base'
import { useNavigation } from '@react-navigation/native'
import support from '../config/support.json'
import BackSVG from '../assets/icons/back.svg'

const PrivacyPolicy = () => {
  const { goBack } = useNavigation()

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#F3F3F6' }}>
      <StatusBar barStyle="dark-content" backgroundColor="#F3F3F6" />
      <Flex align="flex-start">
        <Pressable
          ml="12px"
          mt="6px"
          p="4px"
          onPress={goBack}
          accessibilityLabel="Go back"
          accessibilityRole="button"
          testID="privacy-back"
        >
          <BackSVG />
        </Pressable>
      </Flex>
      <ScrollView style={{ flex: 1 }}>
        <Container px="20px" py="20px" w="100%" minW="100%">
          <VStack space="6">
            <Text fontSize="28px" fontWeight="bold" accessibilityRole="header">
              Privacy Policy
            </Text>
            <Text fontSize="12px" color="gray.500">
              Last updated December 2026
            </Text>

            <VStack space="4">
              <Text fontSize="18px" fontWeight="600" accessibilityRole="header">
                Your account
              </Text>
              <Text fontSize="14px" color="gray.700" lineHeight="22px">
                Firebase Authentication handles sign-in. TravelFit stores your name, email address,
                account ID and creation date in Firebase to maintain your profile.
                We also keep a copy of your profile on this device.
              </Text>

              <Text fontSize="18px" fontWeight="600" accessibilityRole="header">
                Steps and trips
              </Text>
              <Text fontSize="14px" color="gray.700" lineHeight="22px">
                With your permission, TravelFit reads step counts from Apple Health to track your
                virtual trips, daily goal, and achievements. Your step counts, trip progress,
                and goals are stored on this device. You can change Apple Health access in iOS Settings.
                The app uses Apple Maps to display virtual routes without requesting your location.
                You can turn off local reminders in Notification Settings.
              </Text>

              <Text fontSize="18px" fontWeight="600" accessibilityRole="header">
                Delete your account
              </Text>
              <Text fontSize="14px" color="gray.700" lineHeight="22px">
                Open Profile and choose Delete Account to remove your sign-in and profile.
                This also clears TravelFit data for your account on this device.
                Signing out keeps your saved trips for your next visit. We keep a deletion
                record with only the account ID and a flag to prevent the profile from being
                recreated. Deleting TravelFit data leaves your Apple Health records intact.
              </Text>

              <Text fontSize="18px" fontWeight="600" accessibilityRole="header">
                Contact
              </Text>
              <Text fontSize="14px" color="gray.700" lineHeight="22px">
                {support.email
                  ? `For account or privacy questions, email ${support.email}. `
                  : 'For account or privacy questions, use Send Beta Feedback in TestFlight. '}
                Please leave out passwords and health information.
              </Text>
              {!!support.privacyURL && (
                <Pressable
                  accessibilityRole="link"
                  onPress={() => Linking.openURL(support.privacyURL).catch(() => {
                    Alert.alert('Open the privacy policy in your browser', support.privacyURL)
                  })}
                >
                  <Text color="primary.700" underline>Read the privacy policy online</Text>
                </Pressable>
              )}
            </VStack>

            <Button
              size="lg"
              variant="ghost"
              colorScheme="gray"
              onPress={goBack}
              accessibilityLabel="Close privacy policy"
            >
              Done
            </Button>
          </VStack>
        </Container>
      </ScrollView>
    </SafeAreaView>
  )
}

export default PrivacyPolicy
