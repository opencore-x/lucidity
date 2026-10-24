import XCTest

@MainActor
final class ArtifactUITests: XCTestCase {
  override func setUpWithError() throws { continueAfterFailure = false }
  private func launch() -> XCUIApplication {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchEnvironment["LUCIDITY_ARTIFACT_PREVIEW"] = "1"
    app.launchArguments = ["-RCT_jsLocation", "127.0.0.1:4241"]
    app.launch()
    XCTAssertTrue(app.buttons["Compact attachments"].waitForExistence(timeout: 60), app.debugDescription)
    app.buttons["Use sample file actions"].tap()
    return app
  }
  private func capture(_ app: XCUIApplication, _ name: String) {
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = name; shot.lifetime = .keepAlways; add(shot)
  }
  private func menu(_ app: XCUIApplication, _ name: String) {
    let button = app.buttons["Attachment actions: \(name)"]
    for _ in 0..<5 { if button.isHittable { break }; app.swipeUp() }
    XCTAssertTrue(button.isHittable, app.debugDescription)
    XCTAssertGreaterThanOrEqual(button.frame.height, 44)
    button.tap()
  }
  func testCompactLayoutAndDetails() {
    let app = launch()
    for appearance in 1...2 {
      app.buttons["Appearance"].tap()
      app.buttons["Compact attachments"].tap()
      let open = app.buttons["Open chat-status-waiting-dark.png"]
      XCTAssertTrue(open.waitForExistence(timeout: 20), app.debugDescription)
      let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: open)
      XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: 20), .completed)
      capture(app, "compact-attachments-\(appearance)")
      menu(app, "chat-status-waiting-dark.png")
      capture(app, "attachment-menu-\(appearance)")
      app.buttons["Show details"].tap()
      let caption = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Native iPhone preview with sample data.")).firstMatch
      XCTAssertTrue(caption.waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "attachment-details-\(appearance)")
      menu(app, "chat-status-waiting-dark.png")
      app.buttons["Hide details"].tap()
      app.navigationBars.buttons.firstMatch.tap()
    }
  }
  func testActionRoutingAndRetry() {
    let app = launch()
    for (mode, name) in [("Screenshot", "Project.png"), ("PDF", "Review.pdf")] {
      app.buttons[mode].tap()
      let open = app.buttons["Open \(name)"]
      XCTAssertTrue(open.waitForExistence(timeout: 20), app.debugDescription)
      let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: open)
      XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: 20), .completed)
      open.tap()
      XCTAssertTrue(app.alerts["Open \(name)"].waitForExistence(timeout: 15), app.debugDescription)
      capture(app, "attachment-open-\(mode)")
      app.alerts.buttons["OK"].tap()
      menu(app, name)
      app.buttons["Share"].tap()
      XCTAssertTrue(app.alerts["Share \(name)"].waitForExistence(timeout: 15), app.debugDescription)
      capture(app, "attachment-share-\(mode)")
      app.alerts.buttons["OK"].tap()
      menu(app, name)
      app.buttons["Show in Notes"].tap()
      XCTAssertTrue(app.alerts["Show in Notes"].waitForExistence(timeout: 15), app.debugDescription)
      XCTAssertTrue(app.alerts.staticTexts["Artifacts/Lucidity/\(mode == "Screenshot" ? "Renamed.png" : name)"].exists, app.debugDescription)
      capture(app, "attachment-notes-\(mode)")
      app.alerts.buttons["OK"].tap()
      app.navigationBars.buttons.firstMatch.tap()
    }
    app.buttons["Waiting"].tap()
    let retry = app.buttons["Try again: Pending screenshot.png"]
    XCTAssertTrue(retry.waitForExistence(timeout: 20), app.debugDescription)
    retry.tap()
    XCTAssertTrue(retry.waitForExistence(timeout: 20))
    capture(app, "attachment-waiting")
  }
}
