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
  return @{@"isSimulator": @YES};
}
@end
