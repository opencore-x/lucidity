import XCTest

@MainActor
final class MarkdownUITests: XCTestCase {
  func testTablesRemainVisibleAndScroll() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", "127.0.0.1:4461"]
    app.launch()
    XCTAssertTrue(app.buttons["Dark"].waitForExistence(timeout: 90), app.debugDescription)
    for appearance in ["light", "dark"] {
      let area = app.staticTexts["Area"]
      XCTAssertTrue(area.waitForExistence(timeout: 10), app.debugDescription)
      for label in ["Tasks", "Notes", "Dashboard", "Code", "Journal", "Messages", "Teams", "Automations"] {
        XCTAssertTrue(app.staticTexts[label].exists, "Missing table row: \(label)")
      }
      capture("\(appearance)-table-top")
      let origin = app.coordinate(withNormalizedOffset: .zero)
      let start = origin.withOffset(CGVector(dx: app.frame.width - 45, dy: 300))
      let end = origin.withOffset(CGVector(dx: 35, dy: 300))
      let before = area.frame.minX
      start.press(forDuration: 0.05, thenDragTo: end)
      XCTAssertLessThan(area.frame.minX, before - 15, "Table must scroll horizontally")
      capture("\(appearance)-table-scrolled")
      let ending = app.staticTexts["End of table. This paragraph must remain visible."]
      for _ in 0..<8 {
        if ending.isHittable { break }
        app.swipeUp()
      }
      XCTAssertTrue(ending.isHittable, app.debugDescription)
      capture("\(appearance)-table-end")
      app.buttons["Alignment"].tap()
      XCTAssertTrue(app.staticTexts["left|right"].waitForExistence(timeout: 5), app.debugDescription)
      capture("\(appearance)-alignment")
      app.buttons["Long table"].tap()
      if appearance == "light" { app.buttons["Dark"].tap() }
    }
    app.terminate()
  }

  private func capture(_ name: String) {
    let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
