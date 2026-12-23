import React, { useState } from 'react'
import {
  SafeAreaView,
  useWindowDimensions,
  StyleSheet,
  Animated,
  TouchableOpacity
} from 'react-native'
import { Flex, Pressable, Progress, ScrollView, Text, View } from 'native-base'
import { useNavigation } from '@react-navigation/native'
import TabScreen from '../components/TabScreen'
import { useQuery } from '@tanstack/react-query'
import { getUserSettings } from '../services/database'
import {
  prettifyNum,
  printGrid,
  printK,
  routeSteps,
  calcSteps
} from '../services/helpers'
import { SceneMap, TabView } from 'react-native-tab-view'

const LandmarksRoute = ({ route: { data } }) => {
  const { navigate } = useNavigation()
  const badgesGroup = printGrid((data || []).filter((x) => !!x))

  const renderItem = (badge) => {
    const { place_id: id, name, progress = 0 } = badge
    const status = progress >= 100 ? 'Completed' : `${Math.floor(progress)}% complete`

    return (
      <Pressable
        key={id}
        testID={name}
        accessibilityRole="button"
        accessibilityLabel={name}
        accessibilityValue={{ text: status }}
        accessibilityHint="Shows landmark details"
        onPress={() => navigate('PlaceModal', { badge })}
        flex="1"
        bg="white"
        mx="10px"
        borderRadius="16px"
        borderWidth="5px"
        borderColor={progress > 0 ? '#a3cb88' : '#F3F3F6'}
        alignItems="center"
        _pressed={{ opacity: 0.7 }}
      >
        <Flex minH="120px" w="100%" p="4" justify="center">
          <Text fontWeight="600" numberOfLines={2}>{name}</Text>
          <Text color="gray.600" mt="2">{status}</Text>
          <Progress colorScheme="green" value={progress} mt="2" />
        </Flex>
      </Pressable>
    )
  }

  return (
    <ScrollView key="Landmarks" flex="1" mb="72px" mx="0">
      <Flex pb="30px" pt="10px">
        {badgesGroup.map((group, index) => (
          <Flex key={index} direction="row" m="10px">
            {group.map(renderItem)}
          </Flex>
        ))}
      </Flex>
    </ScrollView>
  )
}

const MilestonesRoute = ({ route: { data } }) => {
  if (!data.length) {
    return (
      <Flex bg="white" mx="20px" mt="20px" p="6" borderRadius="16px">
        <Text fontSize="18px" fontWeight="700" accessibilityRole="header" testID="milestone-empty">
          Your first kilometer
        </Text>
        <Text mt="2" color="gray.700">
          Walk 1,200 steps on this route to earn your first distance badge.
        </Text>
      </Flex>
    )
  }
  const achievedGroup = printGrid(data)

  const renderItem = (distance, index) => (
    <Flex
      key={`${index}${distance}`}
      accessible
      testID={`milestone-${distance}`}
      accessibilityLabel={`${prettifyNum(distance)} km completed`}
      flex="1"
      bg="white"
      mx="10px"
      p="15px"
      borderRadius="16px"
      borderWidth="2px"
      borderColor="border"
      align="center"
    >
      <Flex
        p="5px"
        w="100%"
        bg="primary.400"
        aspectRatio={1}
        justify="center"
        borderRadius="120px"
      >
        <Text variant="milestone" numberOfLines={1}>
          {printK(distance)}
        </Text>
        <Text variant="km" numberOfLines={1}>
          KM
        </Text>
      </Flex>
      <Flex pt="12px" px="5px" borderBottomRadius="10px" justify="center">
        <Text variant="cityName" numberOfLines={1}>
          {prettifyNum(distance)} KM
        </Text>
        <Text variant="cityName" numberOfLines={1}>
          Completed
        </Text>
      </Flex>
    </Flex>
  )

  return (
    <ScrollView key="Milestones" flex="1" mb="72px" mx="0">
      <Flex pb="30px" pt="10px">
        {achievedGroup.map((group, index) => (
          <Flex key={index} direction="row" m="10px">
            {group.map((distance, index) => renderItem(distance, index))}
            {group.length === 1 && <Flex flex="1" />}
          </Flex>
        ))}
      </Flex>
    </ScrollView>
  )
}

const Achievements = () => {
  const { width } = useWindowDimensions()
  const [index, setIndex] = useState(0)
  const { data: settings } = useQuery(['settings'], getUserSettings)
  const { badges = [] } = settings || {}
  const milestones = [
    1, 5, 10, 50, 100, 200, 500, 1000, 5000, 10000, 20000, 50000, 100000
  ]
  const progress = calcSteps(routeSteps(settings || {}))
  const achieved = milestones.filter((x) => x <= progress)

  if (typeof settings === 'undefined') return <TabScreen />

  const earned = badges.filter((x) => x?.progress >= 100).length + achieved.length
  const routes = [
    { key: 'Landmarks', title: 'Landmarks', data: badges },
    { key: 'Milestones', title: 'Milestones', data: achieved }
  ]

  const renderTabBar = ({ navigationState, position }) => {
    const inputRange = navigationState.routes.map((x, i) => i)
    return (
      <View style={styles.tabBar}>
        {navigationState.routes.map((route, i) => {
          const opacity = position.interpolate({
            inputRange,
            outputRange: inputRange.map((inputIndex) =>
              inputIndex === i ? 1 : 0.5
            )
          })
          return (
            <TouchableOpacity
              key={route.title}
              testID={`achievements-${route.key.toLowerCase()}`}
              accessibilityLabel={route.title}
              accessibilityRole="tab"
              accessibilityState={{ selected: index === i }}
              style={styles.tabItem}
              onPress={() => setIndex(i)}
            >
              <Animated.Text style={{ ...styles.tab, opacity }}>
                {route.title}
              </Animated.Text>
            </TouchableOpacity>
          )
        })}
      </View>
    )
  }

  const renderScene = SceneMap({
    Landmarks: LandmarksRoute,
    Milestones: MilestonesRoute
  })

  return (
    <TabScreen>
      <SafeAreaView style={{ flex: 1, backgroundColor: '#F3F3F6' }}>
        <Flex h="40px" bg="secondary.400" borderBottomRadius="16px" />
        <Text
          top="0"
          right="10px"
          left="10px"
          fontSize="19px"
          fontWeight="700"
          textAlign="center"
          position="absolute"
        >
          {earned} {earned === 1 ? 'Badge' : 'Badges'}
        </Text>
        <TabView
          navigationState={{ index, routes }}
          renderScene={renderScene}
          renderTabBar={renderTabBar}
          onIndexChange={setIndex}
          initialLayout={{ width }}
        />
      </SafeAreaView>
    </TabScreen>
  )
}

const styles = StyleSheet.create({
  tabBar: {
    flexDirection: 'row',
    backgroundColor: 'white',
    borderRadius: 16,
    marginTop: 20,
    marginHorizontal: 20
  },
  tab: {
    fontSize: 14,
    fontWeight: '500'
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    padding: 16
  }
})

export default Achievements
