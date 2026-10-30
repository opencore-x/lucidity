import XCTest

@MainActor
final class DeckShelfUITests: XCTestCase {
  func testShelvesRotateNavigateAndKeepEditing() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8099"]
    app.launch()
    XCTAssertTrue(app.staticTexts["TODAY"].waitForExistence(timeout: 60))
    XCUIDevice.shared.orientation = .landscapeLeft
    XCTAssertTrue(app.buttons["Next deck column"].waitForExistence(timeout: 10))
    let today = app.staticTexts["TODAY"]
    let focus = app.staticTexts["FOCUS"].firstMatch
    XCTAssertEqual(today.frame.minY, focus.frame.minY, accuracy: 2)
    XCTAssertGreaterThan(app.staticTexts["Guitar practice"].firstMatch.frame.minY, today.frame.minY + 250)
    capture(app, "landscape-shelves")
    app.buttons["Next deck column"].tap()
    XCTAssertFalse(app.buttons["Next deck column"].isEnabled)
    XCTAssertTrue(app.buttons["Previous deck column"].isEnabled)
    capture(app, "last-column")
    app.buttons["Previous deck column"].tap()
    app.buttons["Open task"].firstMatch.tap()
    XCTAssertTrue(app.buttons["Back to dashboard"].waitForExistence(timeout: 10))
    app.buttons["Back to dashboard"].tap()
    XCTAssertTrue(app.staticTexts["TODAY"].waitForExistence(timeout: 10))
    app.buttons["Edit this habit"].tap()
    XCTAssertTrue(app.buttons["Save changes"].waitForExistence(timeout: 10))
    XCUIDevice.shared.orientation = .portrait
    XCTAssertTrue(app.buttons["Save changes"].waitForExistence(timeout: 10))
    capture(app, "portrait-editor-preserved")
    XCUIDevice.shared.orientation = .landscapeLeft
    XCTAssertTrue(app.buttons["Save changes"].waitForExistence(timeout: 10))
    app.buttons["Show habit contributions"].tap()
    app.buttons["Layout controls"].tap()
    app.buttons["Light appearance"].tap()
    app.buttons["Back to dashboard"].tap()
    capture(app, "landscape-light")
    app.buttons["Layout controls"].tap()
    app.buttons["Dark appearance"].tap()
    app.buttons["Back to dashboard"].tap()
    capture(app, "landscape-dark")
  }
  private func capture(_ app: XCUIApplication, _ name: String) {
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }
}
