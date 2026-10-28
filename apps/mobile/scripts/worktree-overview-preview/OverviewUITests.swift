import XCTest

@MainActor
final class OverviewUITests: XCTestCase {
  func capture(_ app: XCUIApplication, _ name: String) {
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = name; shot.lifetime = .keepAlways; add(shot)
  }

  func testOverview() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.activate()
    XCTAssertTrue(app.navigationBars["Overview preview"].waitForExistence(timeout: 60))
    app.buttons["Overview"].tap()
    let button = app.buttons["Conversation overview"]
    XCTAssertTrue(button.waitForExistence(timeout: 15))
    XCTAssertTrue(app.staticTexts["Replace the plus with a button that opens the worktree overview."].waitForExistence(timeout: 10))
    XCTAssertEqual(button.frame.width, 44, accuracy: 0.5)
    XCTAssertEqual(button.frame.height, 44, accuracy: 0.5)
    XCTAssertEqual(button.frame.width, button.frame.height, accuracy: 1)
    print("OVERVIEW_BUTTON_FRAME \(button.frame)")
    capture(app, "overview-button")
    // Verify the full 44-point target with taps near all four edges of the disc.
    for offset in [CGVector(dx: -21, dy: 0), CGVector(dx: 21, dy: 0),
                   CGVector(dx: 0, dy: -21), CGVector(dx: 0, dy: 21)] {
      button.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        .withOffset(offset).tap()
      XCTAssertTrue(app.staticTexts["Worktree experience"].waitForExistence(timeout: 5))
      app.buttons["Close overview"].tap()
    }
    button.tap()
    XCTAssertTrue(app.staticTexts["Worktree experience"].waitForExistence(timeout: 10))
    capture(app, "overview-medium")
    app.swipeUp()
    let archive = app.buttons["Archive toast, expand"]
    for _ in 0..<5 { if archive.isHittable { break }; app.swipeUp() }
    XCTAssertTrue(archive.waitForExistence(timeout: 10))
    archive.tap()
    XCTAssertTrue(app.staticTexts["Keep the current toast height."].waitForExistence(timeout: 5))
    capture(app, "overview-expanded")
    app.buttons["Archive toast, collapse"].tap()
    app.buttons["Close overview"].tap()
    XCTAssertTrue(button.waitForExistence(timeout: 5))
    button.tap()
    XCTAssertTrue(app.staticTexts["Worktree experience"].waitForExistence(timeout: 5))
    app.buttons["Close overview"].tap()
    app.navigationBars.buttons.element(boundBy: 0).tap()
    for state in ["Empty", "Loading", "Creating", "Updating", "Refresh completes", "Failed", "Offline"] {
      app.buttons[state].tap()
      app.buttons["Conversation overview"].tap()
      XCTAssertTrue(app.buttons["Close overview"].waitForExistence(timeout: 5))
      if state == "Loading" || state == "Creating" {
        let feedback = app.staticTexts[state == "Loading" ? "Loading summary…" : "Creating summary…"]
        XCTAssertTrue(feedback.waitForExistence(timeout: 5))
        XCTAssertTrue(feedback.isHittable)
      }
      if state == "Updating" || state == "Refresh completes" {
        let feedback = app.staticTexts["Updating summary…"]
        XCTAssertTrue(feedback.waitForExistence(timeout: 5))
        XCTAssertTrue(feedback.isHittable)
        XCTAssertLessThan(feedback.frame.maxY, app.staticTexts["Worktree experience"].frame.minY)
        capture(app, "overview-updating-visible")
        if state == "Updating" {
          app.swipeUp()
          app.swipeUp()
          XCTAssertTrue(feedback.isHittable)
          capture(app, "overview-updating-scrolled")
        } else {
          XCTAssertTrue(app.staticTexts["The latest turn is now included in the summary."].waitForExistence(timeout: 15))
          XCTAssertFalse(feedback.exists)
          XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "AI summary · Updated")).firstMatch.isHittable)
        }
      }
      if state == "Failed" {
        XCTAssertFalse(app.staticTexts["Updating summary…"].exists)
        app.buttons["Try again"].tap()
        XCTAssertFalse(app.staticTexts["Couldn’t update the overview."].exists)
      }
      capture(app, "overview-" + state.lowercased())
      app.buttons["Close overview"].tap()
      app.navigationBars.buttons.element(boundBy: 0).tap()
    }
    app.buttons["Appearance"].tap()
    app.buttons["Overview"].tap()
    capture(app, "overview-button-other-appearance")
    app.buttons["Conversation overview"].tap()
    XCTAssertTrue(app.staticTexts["Worktree experience"].waitForExistence(timeout: 5))
    capture(app, "overview-other-appearance")
    app.buttons["Close overview"].tap()
    app.navigationBars.buttons.element(boundBy: 0).tap()
    app.buttons["Updating"].tap()
    app.buttons["Conversation overview"].tap()
    XCTAssertTrue(app.staticTexts["Updating summary…"].waitForExistence(timeout: 5))
    capture(app, "overview-updating-other-appearance")
    print("OVERVIEW_TREE\n" + app.debugDescription)
  }
}
