import XCTest

@MainActor
final class DayPlanningUITests: XCTestCase {
  func testSavedDraftWorksOfflineAndKeepsTypedTitle() async throws {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8097"]
    app.launch()
    XCTAssertTrue(app.buttons["Adjust my plan"].waitForExistence(timeout: 30))
    tap(app, "Adjust my plan")
    let search = app.textFields["Find a task or write a new one"]
    for _ in 0..<8 { if search.isHittable { break }; app.swipeUp() }
    search.tap()
    search.typeText("Write release notes")
    tap(app, "Create new Inbox task")
    let title = app.textFields["Task title"].firstMatch
    for _ in 0..<8 { if title.isHittable { break }; app.swipeDown() }
    title.tap()
    title.typeText(" for the beta")
    XCTAssertEqual(title.value as? String, "Write release notes for the beta")
    capture(app, "planning-keyboard-dark")
    try await network("offline")
    app.terminate()
    app.launch()
    XCTAssertTrue(title.waitForExistence(timeout: 30), "A saved draft must open even if the API is unavailable")
    XCTAssertEqual(title.value as? String, "Write release notes for the beta")
    capture(app, "planning-offline-draft-dark")
    try await network("online")
    tap(app, "Save my day")
    XCTAssertTrue(app.buttons["Retry saving my day"].waitForExistence(timeout: 10))
    tap(app, "Retry saving my day")
    XCTAssertTrue(app.staticTexts["Your day,\nwith intention."].waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["Write release notes for the beta"].exists)
  }

  private func network(_ state: String) async throws {
    var request = URLRequest(url: URL(string: "http://127.0.0.1:3121/__preview/network/" + state)!)
    request.httpMethod = "POST"
    let (_, response) = try await URLSession.shared.data(for: request)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
  }

  func testReviewRetryAndReopen() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8097"]
    app.launch()
    XCTAssertTrue(app.buttons["Talk through my day"].waitForExistence(timeout: 45))
    capture(app, "planning-welcome-dark")
    app.buttons["Toggle appearance"].tap()
    capture(app, "planning-welcome-light")
    tap(app, "Talk through my day")
    XCTAssertTrue(app.buttons["Done speaking"].waitForExistence(timeout: 5), "The first mic tap starts capture")
    capture(app, "planning-capture-light")
    tap(app, "Done speaking")
    tap(app, "Review my plan")
    XCTAssertTrue(app.staticTexts["A little shape for your day."].waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["Time blocking"].exists)
    XCTAssertTrue(app.staticTexts["Lucidity · #37"].exists)
    capture(app, "planning-review-light")
    tap(app, "Save my day")
    XCTAssertTrue(app.buttons["Retry saving my day"].waitForExistence(timeout: 10))
    capture(app, "planning-retry-light")
    tap(app, "Retry saving my day")
    XCTAssertTrue(app.staticTexts["Your day,\nwith intention."].waitForExistence(timeout: 10))
    capture(app, "planning-saved-light")
    let complete = app.buttons["Mark complete"].firstMatch
    XCTAssertTrue(complete.exists)
    complete.tap()
    XCTAssertTrue(app.buttons["Undo completion"].waitForExistence(timeout: 10))
    app.buttons["Toggle appearance"].tap()
    capture(app, "planning-saved-dark")
    app.terminate()
    app.launch()
    XCTAssertTrue(app.staticTexts["Your day,\nwith intention."].waitForExistence(timeout: 30))
    XCTAssertFalse(app.buttons["Talk through my day"].exists)
    XCTAssertTrue(app.buttons["Undo completion"].exists)
    capture(app, "planning-reopened-dark")
  }

  private func tap(_ app: XCUIApplication, _ label: String) {
    let button = app.buttons[label].firstMatch
    XCTAssertTrue(button.waitForExistence(timeout: 10), label)
    for _ in 0..<8 {
      if button.isHittable { break }
      app.swipeUp()
    }
    XCTAssertTrue(button.isHittable, label)
    button.tap()
  }

  private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
