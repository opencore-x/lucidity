import XCTest

@MainActor
final class CodeKeyboardUITests: XCTestCase {
  func testEmptyTipsFollowKeyboard() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", "localhost:4381"]
    app.launch()
    XCTAssertTrue(app.buttons["Worktree"].waitForExistence(timeout: 90))
    for appearance in ["dark", "light"] {
      for state in ["Main", "Worktree"] {
        app.buttons[state].tap()
        let tip = app.staticTexts[state == "Main" ? "Try a worktree for independent work" : "Ask Lucid to review your changes"]
        XCTAssertTrue(tip.waitForExistence(timeout: 10))
        let field = app.textFields.firstMatch
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(tip.waitForNonExistence(timeout: 5))
        capture(app, "\(state)-\(appearance)-tip-hidden")
        let origin = app.coordinate(withNormalizedOffset: .zero)
        origin.withOffset(CGVector(dx: app.frame.width / 2, dy: 260))
          .press(forDuration: 0.05, thenDragTo: origin.withOffset(CGVector(dx: app.frame.width / 2, dy: 500)))
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
        XCTAssertTrue(tip.waitForExistence(timeout: 5))
        app.navigationBars.buttons.element(boundBy: 0).tap()
      }
      app.buttons["Appearance"].tap()
    }
  }

  func testPreparingAndFailedStates() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", "localhost:4381"]
    app.launch()
    XCTAssertTrue(app.buttons["Creating worktree"].waitForExistence(timeout: 90), app.debugDescription)
    for appearance in ["dark", "light"] {
      for state in ["Loading Main", "Creating worktree", "Running setup"] {
        app.buttons[state].tap()
        let tip = state == "Loading Main" ? "Try a worktree for independent work" : "Ask Lucid to review your changes"
        XCTAssertTrue(app.staticTexts[tip].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["Preparing your worktree. You can write your first message now."].exists)
        capture(app, "\(state)-\(appearance)-empty")
        verifySend(app, text: "Preparing draft", capture: "\(state)-\(appearance)-keyboard")
        app.navigationBars.buttons.element(boundBy: 0).tap()
      }
      app.buttons["Setup failed"].tap()
      XCTAssertTrue(app.staticTexts["Retry setup"].waitForExistence(timeout: 10))
      XCTAssertTrue(app.staticTexts["The setup command did not finish."].exists)
      app.staticTexts["Retry setup"].tap()
      XCTAssertTrue(app.staticTexts["Ask Lucid to review your changes"].waitForExistence(timeout: 10))
      app.navigationBars.buttons.element(boundBy: 0).tap()
      app.buttons["Appearance"].tap()
    }
  }

  func testScrollDismissAndResume() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", "localhost:4381"]
    app.launch()
    XCTAssertTrue(app.buttons["History"].waitForExistence(timeout: 90))
    app.buttons["History"].tap()
    let field = app.textFields.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    field.tap(); field.typeText("Keep this draft")
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
    let origin = app.coordinate(withNormalizedOffset: .zero)
    let start = origin.withOffset(CGVector(dx: app.frame.width / 2, dy: field.frame.minY - 80))
    let end = origin.withOffset(CGVector(dx: app.frame.width / 2, dy: app.frame.maxY - 80))
    start.press(forDuration: 0.05, thenDragTo: end)
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
    // A transcript tap restores the composer after the phone's scroll-to-hide behavior.
    origin.withOffset(CGVector(dx: app.frame.width / 2, dy: 300)).tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
    XCTAssertEqual(field.value as? String, "Keep this draft")
    let send = app.buttons["Send message"]
    XCTAssertTrue(send.waitForExistence(timeout: 5))
    XCTAssertLessThanOrEqual(send.frame.maxY, app.keyboards.firstMatch.frame.minY - 44)
    capture(app, "scroll-dismiss-resume")
    send.tap()
    XCTAssertTrue(app.staticTexts["Keep this draft"].waitForExistence(timeout: 10))
  }

  func testEmptyChatSendAboveKeyboard() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", "localhost:4381"]
    app.launch()
    XCTAssertTrue(app.buttons["Worktree"].waitForExistence(timeout: 90), app.debugDescription)
    for appearance in ["dark", "light"] {
      for state in ["Main", "Worktree"] {
        app.buttons[state].tap()
        verifySend(app, text: "Keyboard regression check", capture: "\(state)-\(appearance)-keyboard")
        // Growing the input and then removing the empty state must both retain Send.
        verifySend(app, text: String(repeating: "A longer draft wraps across several lines. ", count: 7), capture: "\(state)-\(appearance)-long-draft")
        app.navigationBars.buttons.element(boundBy: 0).tap()
      }
      app.buttons["Appearance"].tap()
    }
  }

  func testQueuedImageAndMultilineDraftClearKeyboard() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", "localhost:4381"]
    app.launch()
    XCTAssertTrue(app.buttons["Queued image"].waitForExistence(timeout: 90))
    for appearance in ["dark", "light"] {
      app.buttons["Queued image"].tap()
      let image = app.buttons["Remove photo"]
      XCTAssertTrue(image.waitForExistence(timeout: 15), app.debugDescription)
      let field = app.textFields.firstMatch
      field.tap()
      let text = String(repeating: "Keep this image with the queued draft. ", count: 7)
      field.typeText(text)
      let keyboard = app.keyboards.firstMatch
      XCTAssertTrue(keyboard.waitForExistence(timeout: 10))
      let send = app.buttons["Send message"]
      XCTAssertTrue(send.waitForExistence(timeout: 5))
      capture(app, "queued-image-\(appearance)-keyboard")
      XCTAssertLessThanOrEqual(send.frame.maxY, keyboard.frame.minY - 44, app.debugDescription)
      XCTAssertLessThanOrEqual(image.frame.maxY, keyboard.frame.minY - 44)
      XCTAssertGreaterThanOrEqual(image.frame.minY, app.navigationBars.firstMatch.frame.maxY)
      XCTAssertTrue(send.isHittable)
      XCTAssertTrue(image.isHittable)
      let floatingControls = app.descendants(matching: .any).matching(identifier: "chat-floating-controls").firstMatch
      XCTAssertTrue(floatingControls.exists, app.debugDescription)
      XCTAssertGreaterThanOrEqual(floatingControls.frame.minY, app.navigationBars.firstMatch.frame.maxY,
        "Floating controls must clear the header: \(app.debugDescription)")
      let attachments = app.descendants(matching: .any).matching(identifier: "composer-attachments").firstMatch
      let controls = app.descendants(matching: .any).matching(identifier: "composer-controls").firstMatch
      XCTAssertTrue(attachments.exists && controls.exists, app.debugDescription)
      XCTAssertLessThanOrEqual(attachments.frame.maxY, field.frame.minY, "Draft must start below attachments: \(app.debugDescription)")
      XCTAssertLessThanOrEqual(field.frame.maxY, controls.frame.minY, "Draft must end above controls: \(app.debugDescription)")
      send.tap()
      let sentText = text.trimmingCharacters(in: .whitespacesAndNewlines)
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label == %@", sentText)).firstMatch.waitForExistence(timeout: 10), app.debugDescription)
      XCTAssertTrue(image.waitForNonExistence(timeout: 5), "The attachment draft must clear after sending")
      app.navigationBars.buttons.element(boundBy: 0).tap()
      app.buttons["Appearance"].tap()
    }
  }

  private func verifySend(_ app: XCUIApplication, text: String, capture: String) {
    let field = app.textFields.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 15), app.debugDescription)
    field.tap()
    field.typeText(text)
    let keyboard = app.keyboards.firstMatch
    XCTAssertTrue(keyboard.waitForExistence(timeout: 10))
    XCTAssertFalse(app.staticTexts["Try a worktree for independent work"].exists)
    XCTAssertFalse(app.staticTexts["Ask Lucid to review your changes"].exists)
    let send = app.buttons["Send message"]
    XCTAssertTrue(send.waitForExistence(timeout: 5), app.debugDescription)
    self.capture(app, capture)
    // UIKit's keyboard AX frame excludes its 44-point prediction strip.
    XCTAssertLessThanOrEqual(send.frame.maxY, keyboard.frame.minY - 44, "Send must clear the prediction strip: \(app.debugDescription)")
    XCTAssertTrue(send.isHittable)
    send.tap()
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label == %@", text.trimmingCharacters(in: .whitespacesAndNewlines))).firstMatch.waitForExistence(timeout: 10), app.debugDescription)
  }

  private func capture(_ app: XCUIApplication, _ name: String) {
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }
}
