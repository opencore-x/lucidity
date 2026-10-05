import XCTest

@MainActor
final class TaskSheetUITests: XCTestCase {
  override func setUpWithError() throws { continueAfterFailure = false }

  func testGoalLinks() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8099"]
    app.launch()
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Polish the task sheet")).firstMatch.waitForExistence(timeout: 60))
    let goal = app.buttons["Goal: None"]
    for _ in 0..<7 { if goal.exists && goal.isHittable { break }; app.swipeUp() }
    XCTAssertTrue(goal.exists, app.debugDescription)
    capture(app, "task-goals-unlinked")
    goal.tap()
    app.buttons["Launch Lucidity in October"].tap()
    let linked = app.buttons["Goal: Launch Lucidity in October"]
    XCTAssertTrue(linked.waitForExistence(timeout: 10))
    capture(app, "task-goals-linked")
    linked.tap()
    app.buttons["Build a calmer daily routine"].tap()
    let multiple = app.buttons["Goal: 2 goals"]
    XCTAssertTrue(multiple.waitForExistence(timeout: 10))
    multiple.tap()
    app.buttons["Build a calmer daily routine"].tap()
    XCTAssertTrue(linked.waitForExistence(timeout: 10))
    linked.tap()
    app.buttons["Launch Lucidity in October"].tap()
    XCTAssertTrue(goal.waitForExistence(timeout: 10))
  }

  private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
