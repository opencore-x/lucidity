import XCTest

final class FanUITests: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: "com.lucidity.fan-preview")
  override func setUpWithError() throws {
    continueAfterFailure = false
    app.terminate()
    XCUIDevice.shared.orientation = name.contains("Landscape") ? .landscapeLeft : .portrait
    // Same Xcode 26 idle workaround as the native Today fixture.
    if app.responds(to: NSSelectorFromString("setIdleAnimationWaitEnabled:")) {
      app.setValue(false, forKey: "idleAnimationWaitEnabled")
    }
    app.launch()
    XCTAssertTrue(app.buttons["More"].waitForExistence(timeout: 90), app.debugDescription)
  }
  func openMenu() {
    app.buttons["More"].tap()
    XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 5), app.debugDescription)
    Thread.sleep(forTimeInterval: 0.6) // Let the opening spring settle before measuring targets.
  }
  func testFanNavigation() {
    let barFrame = app.buttons["More"].frame
    openMenu()
    XCTAssertEqual(app.buttons["Close menu"].frame.minY, barFrame.minY, accuracy: 1)
    XCTAssertGreaterThan(app.buttons["Teams"].frame.maxX, app.buttons["Settings"].frame.maxX + 20)
    for name in ["Teams", "Today", "Projects", "Milestones", "Journal", "Edit tab bar", "Settings"] {
      let button = app.buttons[name]
      XCTAssertTrue(button.exists, name)
      XCTAssertGreaterThanOrEqual(button.frame.height, 44, name)
      XCTAssertGreaterThanOrEqual(button.frame.minX, 0, name)
      XCTAssertLessThanOrEqual(button.frame.maxX, app.frame.width, name)
    }
    let capture = XCTAttachment(screenshot: app.screenshot())
    capture.name = "Native fan open"
    capture.lifetime = .keepAlways
    add(capture)
    app.buttons["Today"].tap()
    XCTAssertTrue(app.staticTexts["Destination: /today"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Settings"].exists)
    openMenu()
    app.buttons["Settings"].tap()
    XCTAssertTrue(app.staticTexts["Destination: /settings"].waitForExistence(timeout: 5))
    openMenu()
    app.buttons["Edit tab bar"].tap()
    XCTAssertTrue(app.staticTexts["Destination: /tab-bar"].waitForExistence(timeout: 5))
    openMenu()
    app.buttons["Close menu"].tap()
    XCTAssertFalse(app.buttons["Settings"].exists)
    openMenu()
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.15)).tap()
    XCTAssertFalse(app.buttons["Settings"].exists)
    app.buttons["Long menu"].tap()
    openMenu()
    let scroll = app.descendants(matching: .any).matching(identifier: "fan-scroll").firstMatch
    if scroll.exists { scroll.swipeUp() }
    XCTAssertTrue(app.buttons["Settings"].isHittable)
    app.buttons["Settings"].tap()
    XCTAssertFalse(app.buttons["Close menu"].exists)
  }
  func testLandscapeLongMenu() {
    app.buttons["Long menu"].tap()
    openMenu()
    let scroll = app.descendants(matching: .any).matching(identifier: "fan-scroll").firstMatch
    XCTAssertTrue(scroll.waitForExistence(timeout: 5), app.debugDescription)
    for _ in 0..<5 {
      if app.buttons["Settings"].isHittable { break }
      scroll.swipeUp()
      XCTAssertTrue(app.buttons["Close menu"].exists, "Scrolling must not select a destination")
    }
    XCTAssertTrue(app.buttons["Settings"].isHittable)
    app.buttons["Settings"].tap()
    XCTAssertTrue(app.staticTexts["Destination: /settings"].waitForExistence(timeout: 5))
  }
}
