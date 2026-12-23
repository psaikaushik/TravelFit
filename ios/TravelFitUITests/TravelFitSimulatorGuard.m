#import <TargetConditionals.h>
#import <React/RCTBridgeModule.h>

#if !TARGET_OS_SIMULATOR
#error TravelFit demo fixtures are restricted to the iOS Simulator.
#endif

@interface TravelFitSimulatorGuard : NSObject <RCTBridgeModule>
@end

@implementation TravelFitSimulatorGuard
RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

- (NSDictionary *)constantsToExport
{
  return @{
    @"isSimulator": @YES,
    @"repeatIntro": @([NSProcessInfo.processInfo.environment[@"TRAVELFIT_REPEAT_INTRO"] isEqualToString:@"1"])
  };
}

RCT_EXPORT_METHOD(postStepCountUpdate)
{
  // Match the native notification emitted by the pinned HealthKit observer.
  // Only the app's real AppleHealthKit listener can send it back to JavaScript.
  [[NSNotificationCenter defaultCenter] postNotificationName:@"healthKit:StepCount:new"
                                                      object:nil
                                                    userInfo:@{@"travelFitFixtureSteps": @1500}];
}
@end
