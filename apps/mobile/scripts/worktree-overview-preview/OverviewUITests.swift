import XCTest

@MainActor
final class OverviewUITests: XCTestCase {
  func testRememberMemory() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.activate()
    XCTAssertTrue(app.navigationBars["Overview preview"].waitForExistence(timeout: 60))
    for appearance in ["dark", "light"] {
      app.buttons["Memory controls"].tap()
      app.buttons["Remember something"].tap()
      let save = app.buttons["Save memory"]
      XCTAssertFalse(save.isEnabled)
      let subject = app.textFields["Memory subject"]
      XCTAssertTrue(subject.waitForExistence(timeout: 5))
      subject.tap(); subject.typeText("Decision evidence")
      let field = app.textViews.matching(NSPredicate(format: "label BEGINSWITH %@", "Memory text")).firstMatch
      XCTAssertTrue(field.waitForExistence(timeout: 5))
      field.tap(); field.typeText("Link decisions to their original messages.")
      for _ in 0..<4 { if save.isHittable { break }; app.swipeUp() }
      XCTAssertTrue(save.isEnabled)
      save.tap()
      let saved = app.staticTexts["Link decisions to their original messages."]
      for _ in 0..<4 { if saved.isHittable { break }; app.swipeUp() }
      XCTAssertTrue(saved.waitForExistence(timeout: 10))
      capture(app, "memory-created-" + appearance)
      app.navigationBars.buttons.element(boundBy: 0).tap()
      app.buttons["Appearance"].tap()
    }
  }

  func testMemoryControls() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.activate()
    XCTAssertTrue(app.navigationBars["Overview preview"].waitForExistence(timeout: 60))
    for appearance in ["dark", "light"] {
      app.buttons["Memory controls"].tap()
      XCTAssertTrue(app.staticTexts["Prefers mornings."].waitForExistence(timeout: 10))
      app.buttons["Correct memory"].tap()
      let field = app.textViews["Memory text"]
      XCTAssertTrue(field.waitForExistence(timeout: 5))
      field.tap(); field.typeText(" Updated preference.")
      let save = app.buttons["Save memory"]
      for _ in 0..<4 { if save.isHittable { break }; app.swipeUp() }
      save.tap()
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Updated preference.")).firstMatch.waitForExistence(timeout: 10))
      app.buttons["Earlier versions"].tap()
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Prefers mornings.")).count >= 2)
      capture(app, "memory-correction-" + appearance)
      let forget = app.buttons["Forget memory"]
      for _ in 0..<5 { if forget.isHittable { break }; app.swipeUp() }
      forget.tap()
      app.alerts.buttons["Cancel"].tap()
      XCTAssertTrue(forget.exists)
      forget.tap(); app.alerts.buttons["Forget"].tap()
      XCTAssertTrue(app.staticTexts["No saved memories in this scope."].waitForExistence(timeout: 10))
      capture(app, "memory-forgotten-" + appearance)
      app.navigationBars.buttons.element(boundBy: 0).tap()
      app.buttons["Appearance"].tap()
    }
  }
  func testRecallSource() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.activate()
    XCTAssertTrue(app.navigationBars["Overview preview"].waitForExistence(timeout: 60))
    for appearance in ["dark", "light"] {
      app.buttons["Recall source"].tap()
      XCTAssertTrue(app.navigationBars["Source"].waitForExistence(timeout: 10))
      XCTAssertTrue(app.staticTexts["Original source"].exists)
      let more = app.buttons["Read more"]
      for _ in 0..<4 { if more.isHittable { break }; app.swipeUp() }
      XCTAssertGreaterThanOrEqual(more.frame.height, 44)
      more.tap()
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "remaining original message")).firstMatch.exists)
      capture(app, "recall-source-" + appearance)
      let again = app.buttons["Read again"]
      for _ in 0..<4 { if again.isHittable { break }; app.swipeUp() }
      again.tap()
      XCTAssertTrue(app.staticTexts["This source changed. Search again for its current revision."].exists)
      XCTAssertFalse(app.staticTexts["Original source"].exists)
      app.navigationBars.buttons.element(boundBy: 0).tap()
      app.buttons["Appearance"].tap()
    }
  }
  func testSourceLinks() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.activate()
    XCTAssertTrue(app.navigationBars["Overview preview"].waitForExistence(timeout: 60))
    for appearance in ["dark", "light"] {
      for state in ["Overview", "Missing source", "Changed source"] {
        app.buttons[state].tap()
        app.buttons["Conversation activity"].tap()
        let read = app.buttons["Read original messages"].firstMatch
        for _ in 0..<6 { if read.isHittable { break }; app.swipeUp() }
        XCTAssertTrue(read.waitForExistence(timeout: 10))
        capture(app, "source-link-" + appearance + "-" + state)
        XCTAssertGreaterThanOrEqual(read.frame.height, 44)
        read.tap()
        XCTAssertTrue(app.navigationBars["Original messages"].waitForExistence(timeout: 10))
        let expected = state == "Overview" ? "Replace the plus with a button that opens the worktree overview. Keep the worktree label in the header and the footer free for the composer."
          : state == "Missing source" ? "This original message is no longer available in this conversation."
          : "This message changed after the summary was written. Refresh the overview to read its current source."
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label == %@", expected)).firstMatch.waitForExistence(timeout: 10))
        capture(app, "source-open-" + appearance + "-" + state)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        if state == "Overview" {
          app.buttons["Conversation activity"].tap()
          let decision = app.buttons["Read original decision: Keep the worktree label in the header."]
          for _ in 0..<6 { if decision.isHittable { break }; app.swipeUp() }
          XCTAssertTrue(decision.waitForExistence(timeout: 10))
          decision.tap()
          XCTAssertTrue(app.navigationBars["Original messages"].waitForExistence(timeout: 10))
          XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label == %@", expected)).firstMatch.exists)
          app.navigationBars.buttons.element(boundBy: 0).tap()
        }
        app.navigationBars.buttons.element(boundBy: 0).tap()
      }
      app.buttons["Legacy"].tap()
      app.buttons["Conversation activity"].tap()
      let legacy = app.staticTexts["Source links will appear when this overview is updated from saved messages."]
      XCTAssertTrue(legacy.waitForExistence(timeout: 10))
      XCTAssertFalse(app.buttons["Read original messages"].exists)
      capture(app, "legacy-source-state-" + appearance)
      app.buttons["Close activity"].tap()
      app.navigationBars.buttons.element(boundBy: 0).tap()
      app.buttons["Appearance"].tap()
    }
  }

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
    let button = app.buttons["Conversation activity"]
    XCTAssertTrue(button.waitForExistence(timeout: 15))
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Replace the plus with a button")).firstMatch.waitForExistence(timeout: 10))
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
      app.buttons["Close activity"].tap()
    }
    button.tap()
    XCTAssertTrue(app.staticTexts["Worktree experience"].waitForExistence(timeout: 10))
    capture(app, "overview-medium")
    app.swipeUp()
    let archive = app.buttons["Archive toast, expand"]
    for _ in 0..<5 { if archive.isHittable { break }; app.swipeUp() }
    XCTAssertTrue(archive.waitForExistence(timeout: 10))
    archive.tap()
    XCTAssertTrue(app.buttons["Read original decision: Keep the current toast height."].waitForExistence(timeout: 5))
    capture(app, "overview-expanded")
    app.buttons["Archive toast, collapse"].tap()
    app.buttons["Close activity"].tap()
    XCTAssertTrue(button.waitForExistence(timeout: 5))
    button.tap()
    XCTAssertTrue(app.staticTexts["Worktree experience"].waitForExistence(timeout: 5))
    app.buttons["Close activity"].tap()
    app.navigationBars.buttons.element(boundBy: 0).tap()
    for state in ["Empty", "Loading", "Creating", "Updating", "Refresh completes", "Failed", "Offline"] {
      app.buttons[state].tap()
      app.buttons["Conversation activity"].tap()
      XCTAssertTrue(app.buttons["Close activity"].waitForExistence(timeout: 5))
      if state == "Loading" || state == "Creating" {
        let feedback = app.staticTexts[state == "Loading" ? "Loading activity…" : "Creating activity…"]
        XCTAssertTrue(feedback.waitForExistence(timeout: 5))
        XCTAssertTrue(feedback.isHittable)
      }
      if state == "Updating" || state == "Refresh completes" {
        let feedback = app.staticTexts["Updating activity…"]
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
          XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Activity · Updated")).firstMatch.isHittable)
        }
      }
      if state == "Failed" {
        XCTAssertFalse(app.staticTexts["Updating activity…"].exists)
        app.buttons["Try again"].tap()
        XCTAssertFalse(app.staticTexts["Couldn’t update the overview."].exists)
      }
      capture(app, "overview-" + state.lowercased())
      app.buttons["Close activity"].tap()
      app.navigationBars.buttons.element(boundBy: 0).tap()
    }
    app.buttons["Appearance"].tap()
    app.buttons["Overview"].tap()
    capture(app, "overview-button-other-appearance")
    app.buttons["Conversation activity"].tap()
    XCTAssertTrue(app.staticTexts["Worktree experience"].waitForExistence(timeout: 5))
    capture(app, "overview-other-appearance")
    app.buttons["Close activity"].tap()
    app.navigationBars.buttons.element(boundBy: 0).tap()
    app.buttons["Updating"].tap()
    app.buttons["Conversation activity"].tap()
    XCTAssertTrue(app.staticTexts["Updating activity…"].waitForExistence(timeout: 5))
    capture(app, "overview-updating-other-appearance")
    print("OVERVIEW_TREE\n" + app.debugDescription)
    app.buttons["Close activity"].tap()
    app.navigationBars.buttons.element(boundBy: 0).tap()
    app.buttons["Appearance"].tap()
  }
}
