import XCTest

@MainActor
final class UsageUITests: XCTestCase {
  override func setUpWithError() throws { continueAfterFailure = false }
  private func capture(_ app: XCUIApplication, _ name: String) {
    let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = name; shot.lifetime = .keepAlways; add(shot)
  }
  private func close(_ app: XCUIApplication) {
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.55)).press(forDuration: 0.1,
      thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)))
    if !app.buttons["live"].isHittable { app.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.12)).tap() }
  }
  func testLargeText() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8123"]
    app.launch()
    XCTAssertTrue(app.buttons["extra"].waitForExistence(timeout: 60))
    app.buttons["extra"].tap()
    XCTAssertTrue(app.staticTexts["12% used"].waitForExistence(timeout: 20))
    capture(app, "usage-large-text-top")
    app.swipeUp(); app.swipeUp()
    XCTAssertTrue(app.staticTexts["Codex"].firstMatch.isHittable)
    XCTAssertTrue(app.buttons["usage-refresh"].isHittable)
    capture(app, "usage-large-text-scrolled")
  }
  func testUsageStates() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8123"]
    app.launch()
    XCTAssertTrue(app.buttons["live"].waitForExistence(timeout: 90))
    app.buttons["loading"].tap()
    XCTAssertTrue(app.staticTexts["Checking usage…"].waitForExistence(timeout: 8))
    capture(app, "usage-loading-dark")
    close(app)
    app.buttons["live"].tap()
    XCTAssertTrue(app.staticTexts["67% used"].waitForExistence(timeout: 20))
    XCTAssertTrue(app.staticTexts["Fast AI"].exists); XCTAssertTrue(app.staticTexts["Claude"].exists)
    capture(app, "usage-dark")
    close(app)
    app.buttons["offline"].tap()
    XCTAssertTrue(app.staticTexts["67% used"].waitForExistence(timeout: 8))
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Computer offline'")).firstMatch.exists)
    capture(app, "usage-offline")
    close(app)
    app.buttons["Change appearance"].tap()
    app.buttons["live"].tap()
    XCTAssertTrue(app.staticTexts["67% used"].waitForExistence(timeout: 20))
    capture(app, "usage-light")
    close(app)
    app.buttons["extra"].tap()
    XCTAssertTrue(app.staticTexts["100% used"].waitForExistence(timeout: 20))
    app.swipeUp()
    XCTAssertTrue(app.staticTexts["Codex"].firstMatch.waitForExistence(timeout: 8))
    capture(app, "usage-extra-scrolled")
    close(app)
    app.buttons["unavailable"].tap()
    XCTAssertTrue(app.staticTexts["Couldn’t refresh"].firstMatch.waitForExistence(timeout: 20))
    XCTAssertFalse(app.staticTexts["0% used"].exists)
    capture(app, "usage-unavailable")
    close(app)
    app.buttons["fast-only"].tap()
    XCTAssertTrue(app.staticTexts["12% used"].waitForExistence(timeout: 20))
    XCTAssertFalse(app.staticTexts["Claude"].exists); XCTAssertFalse(app.staticTexts["Codex"].exists)
    capture(app, "usage-fast-only")
    close(app)
    app.buttons["Switch account"].tap()
    XCTAssertTrue(app.staticTexts["Couldn’t refresh"].waitForExistence(timeout: 20))
    XCTAssertFalse(app.staticTexts["67% used"].exists)
    capture(app, "usage-other-account")
  }
}
