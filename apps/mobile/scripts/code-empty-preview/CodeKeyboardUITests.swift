import XCTest

@MainActor
final class CodeKeyboardUITests: XCTestCase {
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

  private func verifySend(_ app: XCUIApplication, text: String, capture: String) {
    let field = app.textFields.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 15), app.debugDescription)
    field.tap()
    field.typeText(text)
    let keyboard = app.keyboards.firstMatch
    XCTAssertTrue(keyboard.waitForExistence(timeout: 10))
    let send = app.buttons["Send message"]
    XCTAssertTrue(send.waitForExistence(timeout: 5), app.debugDescription)
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = capture
    shot.lifetime = .keepAlways
    add(shot)
    // UIKit's keyboard AX frame excludes its 44-point prediction strip.
    XCTAssertLessThanOrEqual(send.frame.maxY, keyboard.frame.minY - 44, "Send must clear the prediction strip: \(app.debugDescription)")
    XCTAssertTrue(send.isHittable)
    send.tap()
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label == %@", text.trimmingCharacters(in: .whitespacesAndNewlines))).firstMatch.waitForExistence(timeout: 10), app.debugDescription)
  }
}
