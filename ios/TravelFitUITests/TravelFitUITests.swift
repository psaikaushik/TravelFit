import XCTest

final class TravelFitUITests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "com.travelfit.app")
    private let password = "travelBetaSteps1234"
    private let timeout: TimeInterval = 20
    private var passwordSavePromptMayAppear = false

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    func testEmulatedWalkerLifecycle() throws {
        #if targetEnvironment(simulator)
        walkThroughAccountLifecycle(useHealthFixture: true)
        #else
        throw XCTSkip("Run the Health fixture test in the simulator.")
        #endif
    }

    func testSignedDeviceWalkerLifecycle() throws {
        #if targetEnvironment(simulator)
        throw XCTSkip("Run the staging test on a signed physical iPhone build.")
        #else
        walkThroughAccountLifecycle(useHealthFixture: false)
        #endif
    }

    private func walkThroughAccountLifecycle(useHealthFixture: Bool) {
        let domain = useHealthFixture ? "x.test" : "x.invalid"
        let firstEmail = emailForTestAccount(domain: domain)
        let secondEmail = emailForTestAccount(domain: domain)

        XCTContext.runActivity(named: "Create an account and preview a route without Health access") { _ in
            app.launch()
            passOnboarding(showBothPages: useHealthFixture)
            attach("Welcome")
            tap("welcome-privacy")
            assertVisible("Privacy Policy")
            attach("Privacy policy")
            tap("privacy-back")
            assertVisible("welcome-sign-up")
            register(name: "Avery Walker", email: firstEmail)
            attach("Apple Health setup")
            tap("health-skip")
            assertVisible("Choose a virtual route")
            attach("Route picker")
            startFirstRoute("route-start-central-park")
            assertMap(title: "Across Central Park")
            waitForLabel("trip-map-status", "Step sync is off.")
            attach("Map and step sync off")
        }

        XCTContext.runActivity(named: "Cancel, then confirm a route replacement and verify history") { _ in
            tap("trip-map-routes")
            tap("route-start-golden-gate", in: "routes-list")
            tapAlertButton("Cancel", alert: "Start a new route?")
            tap("routes-back")
            assertMap(title: "Across Central Park")
            tap("trip-map-routes")
            tap("route-start-golden-gate", in: "routes-list")
            tapAlertButton("Start new route", alert: "Start a new route?")
            assertMap(title: "Golden Gate Waterfront")
            openHistory()
            waitForLabel("trip-history-start", "Harlem Meer")
            attach("Archived route in trip history")
            tap("trip-history-back")
            tap("tab-map")
        }

        if useHealthFixture {
            XCTContext.runActivity(named: "Connect Health and receive a foreground native step event") { _ in
                tap("trip-map-connect-health")
                tap("health-connect")
                assertMap(title: "Golden Gate Waterfront")
                waitForLabel("trip-map-status", "Steps synced")
                assertMapStepCount("1200")
                attach("Partial route progress with simulated steps")

                tap("trip-map-routes")
                assertVisible("Choose a virtual route")
                tap("routes-back")
                assertMap(title: "Golden Gate Waterfront")
                assertMapStepCount("1500")
                waitForLabel("trip-map-status", "Steps synced")
                XCTAssertEqual(app.state, .runningForeground)
                attach("Foreground update through the native step observer")
            }

            XCTContext.runActivity(named: "Resume with additional simulated steps and inspect completed route") { _ in
                XCUIDevice.shared.press(.home)
                let inBackground = NSPredicate { _, _ in
                    self.app.state == .runningBackground || self.app.state == .runningBackgroundSuspended
                }
                let expectation = XCTNSPredicateExpectation(predicate: inBackground, object: nil)
                XCTAssertEqual(XCTWaiter.wait(for: [expectation], timeout: timeout), .completed,
                               "TravelFit did not move into the background")
                app.activate()
                waitForLabel("trip-map-status", "Route complete")
                let progress = element("trip-map-progress").label
                XCTAssertTrue(progress.contains("100%"), "The completed route did not show 100%: \(progress)")
                // The 20,000-step day finishes this 1.598 km route in 1,918 steps.
                assertMapStepCount("1918")
                attach("Completed route with simulated steps")
                tap("tab-progress")
                waitForLabel("progress-daily-goal", "Goal reached!", contains: true)
                waitForLabel("progress-daily-goal", "20,000 of 10,000 steps", contains: true)
                attach("Daily goal reached")
                let history = element("progress-day-ThreeDaysBefore")
                reveal(history, in: "progress-scroll")
                XCTAssertTrue(history.exists && history.isHittable, "Unable to scroll to the last daily history row")
                attach("Daily step history")
                tap("tab-achievements")
                assertVisible("Torpedo Wharf")
                attach("Landmark achievements")
                tap("Torpedo Wharf")
                waitForLabel("landmark-details", "Torpedo Wharf")
                attach("Landmark details")
                tap("landmark-done")
                tap("achievements-milestones")
                assertVisible("milestone-1")
                XCTAssertFalse(element("milestone-5").exists, "Extra steps beyond the finish earned a route badge")
                attach("Distance milestones")
                tap("achievements-landmarks")
                assertVisible("Torpedo Wharf")
                tap("tab-profile")
                tap("profile-statistics", in: "profile-content")
                waitForLabel("statistics-week-total", "20,000")
                attach("Weekly step totals")
                tap("statistics-month-tab")
                waitForLabel("statistics-month-total", "20,000")
                attach("Monthly step totals")
                tap("statistics-back")
            }

            XCTContext.runActivity(named: "Change the goal and check routes, alerts and privacy from Profile") { _ in
                waitForGoal("10000")
                tap("profile-change-goal", in: "profile-content")
                tap("profile-goal-8000", in: "profile-content")
                waitForGoal("8000")
                tap("profile-routes", in: "profile-content")
                assertVisible("route-start-golden-gate")
                tap("routes-back")
                checkNotificationSettings()
                tap("profile-privacy", in: "profile-content")
                assertVisible("Privacy Policy")
                tap("privacy-back")
            }
        } else {
            waitForLabel("trip-map-status", "Step sync is off.")
        }
        signOut()

        XCTContext.runActivity(named: "Use a second account without the first account's history") { _ in
            register(name: "Second Walker", email: secondEmail)
            tap("health-skip")
            startFirstRoute("route-start-seattle-waterfront")
            assertMap(title: "Along the Seattle Waterfront")
            waitForLabel("trip-map-status", "Step sync is off.")
            if useHealthFixture {
                tap("tab-achievements")
                tap("achievements-milestones")
                assertVisible("milestone-empty")
                tap("tab-profile")
                waitForGoal("10000")
                tap("profile-notifications", in: "profile-content")
                assertSwitch("notifications-master", on: false)
                tap("notifications-back")
            }
            openHistory()
            waitForLabel("trip-history-empty", "No trips yet")
            tap("trip-history-back")
            if useHealthFixture {
                tap("profile-delete-account", in: "profile-content")
                tapAlertButton("Cancel", alert: "Delete account?")
                assertVisible("profile-sign-out")
            }
            deleteCurrentAccount()
        }

        if useHealthFixture {
            XCTContext.runActivity(named: "Recover from an invalid email before requesting a reset") { _ in
                tap("welcome-log-in")
                fill("log-in-email", with: "invalid", dismissKeyboard: true)
                tap("log-in-submit", in: "auth-scroll")
                assertVisible("Invalid email address")
                attach("Invalid email feedback")
                tap("Go back")
                assertVisible("welcome-log-in")
            }
        }

        XCTContext.runActivity(named: "Restore the first account, remove its archived route, then delete it") { _ in
            logIn(email: firstEmail, requestPasswordReset: useHealthFixture)
            assertMap(title: "Golden Gate Waterfront")
            app.terminate()
            app.launch()
            assertMap(title: "Golden Gate Waterfront")
            waitForLabel("trip-map-status", useHealthFixture ? "Route complete" : "Step sync is off.")
            if useHealthFixture {
                tap("tab-profile")
                waitForGoal("8000")
                tap("profile-notifications", in: "profile-content")
                assertSwitch("notifications-master", on: true)
                assertSwitch("notifications-milestones", on: false)
                assertSwitch("notifications-goal", on: false)
                tap("notifications-master")
                assertSwitch("notifications-master", on: false)
                tap("notifications-back")
            }
            openHistory()
            waitForLabel("trip-history-start", "Harlem Meer")
            tap("Remove this trip from history")
            waitForLabel("trip-history-empty", "No trips yet")
            tap("trip-history-back")
            deleteCurrentAccount()
            attach("Welcome after account deletion")
        }
        #if targetEnvironment(simulator)
        XCTContext.runActivity(named: "Skip onboarding and retain that choice") { _ in
            app.terminate()
            app.launchEnvironment["TRAVELFIT_REPEAT_INTRO"] = "1"
            app.launch()
            assertVisible("onboarding-skip", waiting: 60)
            tap("onboarding-skip")
            assertVisible("welcome-sign-up")
            attach("Welcome after skipping onboarding")
            app.terminate()
            app.launchEnvironment.removeValue(forKey: "TRAVELFIT_REPEAT_INTRO")
            app.launch()
            assertVisible("welcome-sign-up", waiting: 60)
            XCTAssertFalse(element("onboarding-skip").exists)
        }
        #endif
    }

    private func emailForTestAccount(domain: String) -> String {
        "w\(UUID().uuidString.lowercased().prefix(8))@\(domain)"
    }

    private func passOnboarding(showBothPages: Bool) {
        let welcome = element("welcome-sign-up")
        let skip = element("onboarding-skip")
        let ready = NSPredicate { _, _ in welcome.exists || skip.exists }
        let expectation = XCTNSPredicateExpectation(predicate: ready, object: nil)
        let result = XCTWaiter.wait(for: [expectation], timeout: 60)
        if result != .completed { attach("Screen at app startup") }
        XCTAssertEqual(result, .completed, "TravelFit did not show onboarding-or-welcome")
        if showBothPages { XCTAssertTrue(skip.exists, "The fresh simulator must exercise both intro pages") }
        if skip.exists {
            attach("Onboarding")
            if showBothPages {
                waitForLabel("onboarding-next", "Next")
                tap("onboarding-next")
                waitForLabel("onboarding-next", "Get Started")
                attach("Onboarding landmark preview")
                tap("onboarding-next")
            } else {
                tap("onboarding-skip")
            }
        }
        assertVisible("welcome-sign-up")
    }

    private func register(name: String, email: String) {
        tap("welcome-sign-up")
        assertVisible("sign-up-name")
        attach("Signup form")
        fill("sign-up-name", with: name)
        fill("sign-up-email", with: email)
        fill("sign-up-password", with: password, secure: true)
        tap("sign-up-submit", in: "auth-scroll")
        passwordSavePromptMayAppear = true
        assertVisible("health-skip", waiting: 60)
    }

    private func logIn(email: String, requestPasswordReset: Bool) {
        tap("welcome-log-in")
        if requestPasswordReset {
            tap("log-in-forgot-password", in: "auth-scroll")
            fill("reset-password-email", with: email, dismissKeyboard: true)
            tap("reset-password-submit", in: "auth-scroll")
        }
        fill("log-in-email", with: email)
        fill("log-in-password", with: password, secure: true)
        tap("log-in-submit", in: "auth-scroll")
        passwordSavePromptMayAppear = true
    }

    private func fill(_ identifier: String, with value: String, secure: Bool = false, dismissKeyboard: Bool = false) {
        let field = secure ? app.secureTextFields[identifier] : app.textFields[identifier]
        let found = field.waitForExistence(timeout: timeout)
        if !found { attach("Screen waiting for input \(identifier)") }
        XCTAssertTrue(found, "Missing input \(identifier)")
        reveal(field, in: "auth-scroll")
        field.tap()
        // Give the controlled React Native input time to accept the first key event.
        field.typeText(String(value.prefix(1)))
        field.typeText(String(value.dropFirst()))
        let valueMatches = {
            guard let entered = field.value as? String else { return false }
            return secure ? entered.count == value.count : entered == value
        }
        if !valueMatches() {
            let entered = field.value as? String ?? ""
            if !entered.isEmpty && entered != field.placeholderValue {
                field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: entered.count))
            }
            for character in value {
                field.typeText(String(character))
            }
        }
        let retained = valueMatches()
        if !retained { attach("Screen with input issue for \(identifier)") }
        XCTAssertTrue(retained, "TravelFit did not retain input for \(identifier)")
        if secure || dismissKeyboard { field.typeText("\n") }
    }

    private func assertMap(title: String) {
        waitForLabel("trip-map-title", title)
        let map = app.maps.firstMatch
        let view = map.exists ? map : assertVisible("trip-map")
        XCTAssertGreaterThan(view.frame.width, 0, "MapKit viewport has no width")
        XCTAssertGreaterThan(view.frame.height, 0, "MapKit viewport has no height")
    }

    private func startFirstRoute(_ identifier: String) {
        tap(identifier, in: "routes-list")
        let title = element("trip-map-title")
        if title.waitForExistence(timeout: 10) { return }

        // The password sheet can consume the first tap. Retry only when we
        // are still on the initial picker and its start button is enabled.
        _ = dismissPasswordSavePromptIfPresent()
        let button = element(identifier)
        if !title.exists && !element("routes-back").exists &&
            button.exists && button.isEnabled && button.isHittable {
            button.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        }
        assertVisible("trip-map-title", waiting: 45)
    }

    private func assertMapStepCount(_ expected: String) {
        let progress = assertVisible("trip-map-progress")
        let matches = NSPredicate { _, _ in
            guard progress.exists, let steps = progress.label.split(separator: "·").last else { return false }
            return String(steps.filter { $0.isNumber }) == expected
        }
        let expectation = XCTNSPredicateExpectation(predicate: matches, object: nil)
        let result = XCTWaiter.wait(for: [expectation], timeout: timeout)
        if result != .completed { attach("Map waiting for \(expected) steps") }
        XCTAssertEqual(result, .completed, "Expected \(expected) steps, got \(progress.label)")
    }

    private func waitForGoal(_ expected: String) {
        let goal = assertVisible("profile-current-goal")
        let matches = NSPredicate { _, _ in String(goal.label.filter { $0.isNumber }) == expected }
        let expectation = XCTNSPredicateExpectation(predicate: matches, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [expectation], timeout: timeout), .completed,
                       "Expected profile-current-goal to display \(expected)")
    }

    private func assertSwitch(_ identifier: String, on: Bool) {
        let control = assertVisible(identifier)
        let matches = NSPredicate { _, _ in
            guard control.isEnabled else { return false }
            let value = control.value
            if let number = value as? NSNumber { return number.boolValue == on }
            return (value as? String) == (on ? "1" : "0")
        }
        let expectation = XCTNSPredicateExpectation(predicate: matches, object: nil)
        let result = XCTWaiter.wait(for: [expectation], timeout: timeout)
        if result != .completed { attach("Screen waiting for \(identifier) to be \(on ? "on" : "off")") }
        XCTAssertEqual(result, .completed, "Expected \(identifier) to display \(on ? "on" : "off")")
    }

    private func checkNotificationSettings() {
        tap("profile-notifications", in: "profile-content")
        assertSwitch("notifications-master", on: false)
        tap("notifications-master")

        #if targetEnvironment(simulator)
        // Verify the system prompt itself on the fresh simulator. A Settings
        // link alone could also mean that authorization was never requested.
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let deny = NSPredicate(format: "label BEGINSWITH[c] 'Don' AND label CONTAINS[c] 'Allow'")
        let systemButton = springboard.alerts.buttons.matching(deny).firstMatch
        if systemButton.waitForExistence(timeout: 10) {
            systemButton.tap()
        } else {
            let appButton = app.alerts.buttons.matching(deny).firstMatch
            XCTAssertTrue(appButton.waitForExistence(timeout: timeout), "Missing notification permission alert")
            appButton.tap()
        }
        #endif
        assertVisible("notifications-system-settings")
        assertSwitch("notifications-master", on: true)
        attach("iOS alert permission denied")
        for identifier in ["notifications-milestones", "notifications-goal"] {
            assertSwitch(identifier, on: true)
            tap(identifier, in: "notifications-content")
            assertSwitch(identifier, on: false)
        }
        tap("notifications-back")
    }

    private func openHistory() {
        tap("tab-profile")
        tap("profile-trip-history", in: "profile-content")
    }

    private func signOut() {
        tap("tab-profile")
        tap("profile-sign-out", in: "profile-content")
        assertVisible("welcome-sign-up")
    }

    private func deleteCurrentAccount() {
        tap("profile-delete-account", in: "profile-content")
        tapAlertButton("Delete account", alert: "Delete account?")
        assertVisible("welcome-sign-up")
    }

    private func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    @discardableResult
    private func assertVisible(_ identifier: String, waiting: TimeInterval? = nil) -> XCUIElement {
        let view = element(identifier)
        let found = view.waitForExistence(timeout: waiting ?? timeout)
        if !found { attach("Screen waiting for \(identifier)") }
        XCTAssertTrue(found, "TravelFit did not show \(identifier)")
        return view
    }

    private func tap(_ identifier: String, in scrollID: String? = nil) {
        _ = dismissPasswordSavePromptIfPresent()
        let nativeButton = app.buttons.matching(identifier: identifier).firstMatch
        let button = nativeButton.exists ? nativeButton : element(identifier)
        if let scrollID {
            reveal(button, in: scrollID)
        }
        let ready = NSPredicate { _, _ in button.exists && button.isHittable && button.isEnabled }
        func waitForButton() -> XCTWaiter.Result {
            let expectation = XCTNSPredicateExpectation(predicate: ready, object: nil)
            return XCTWaiter.wait(for: [expectation], timeout: timeout)
        }
        var result = waitForButton()
        if result != .completed && dismissPasswordSavePromptIfPresent() {
            result = waitForButton()
        }
        if result != .completed {
            attach("Screen waiting to activate \(identifier)")
            let exists = button.exists
            let hittable = exists && button.isHittable
            let enabled = exists && button.isEnabled
            XCTFail("TravelFit could not activate \(identifier) exists=\(exists) hittable=\(hittable) enabled=\(enabled)")
            return
        }
        button.tap()
    }

    private func dismissPasswordSavePromptIfPresent() -> Bool {
        guard passwordSavePromptMayAppear else { return false }
        // iOS exposes this system sheet's button in TravelFit's accessibility tree.
        let later = app.buttons["Not Now"].firstMatch
        for _ in 0..<2 {
            guard later.exists && later.isHittable else { return false }
            later.tap()
            let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: later)
            if XCTWaiter.wait(for: [gone], timeout: 5) == .completed {
                passwordSavePromptMayAppear = false
                return true
            }
        }
        return false
    }

    private func reveal(_ view: XCUIElement, in scrollID: String) {
        let container = element(scrollID)
        for _ in 0..<5 {
            if view.exists && view.isHittable { return }
            // React Native scroll containers can be exposed as other elements.
            let scrollSurface = container.exists && container.isHittable ? container : app
            scrollSurface.swipeUp()
        }
    }

    private func tapAlertButton(_ title: String, alert: String) {
        let dialog = app.alerts[alert]
        XCTAssertTrue(dialog.waitForExistence(timeout: timeout), "Expected alert \(alert)")
        dialog.buttons[title].tap()
    }

    private func waitForLabel(_ identifier: String, _ label: String, contains: Bool = false) {
        let view = assertVisible(identifier)
        let predicate = NSPredicate(format: contains ? "label CONTAINS %@" : "label == %@", label)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: view)
        let result = XCTWaiter.wait(for: [expectation], timeout: timeout)
        if result != .completed { attach("Screen waiting for \(identifier) to display \(label)") }
        XCTAssertEqual(result, .completed, "Expected \(identifier) to display \(label), got \(view.label)")
    }

    private func attach(_ name: String) {
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }
}
