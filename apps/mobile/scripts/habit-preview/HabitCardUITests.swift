import XCTest

@MainActor
final class HabitCardUITests: XCTestCase {
  func testGraphFlipEditAndSharedOldDeck() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8097"]
    app.launch()
    XCTAssertTrue(app.buttons["Log today"].waitForExistence(timeout: 40))
    XCTAssertTrue(app.staticTexts.matching(identifier: "Completion rate").firstMatch.isHittable)
    XCTAssertLessThan(app.staticTexts.matching(identifier: "Completion rate").firstMatch.frame.maxY, app.buttons["Log today"].frame.minY)
    capture(app, "habit-dark")
    app.buttons["Change theme"].tap()
    capture(app, "habit-light")
    app.buttons["Log today"].tap()
    XCTAssertTrue(app.buttons["Undo today"].waitForExistence(timeout: 5))
    capture(app, "habit-logged")
    app.buttons["Undo today"].tap()
    XCTAssertTrue(app.buttons["Log today"].waitForExistence(timeout: 5))

    app.buttons["Edit this habit"].tap()
    let name = app.textViews["Habit name"]
    XCTAssertTrue(name.waitForExistence(timeout: 5))
    capture(app, "habit-editor")
    name.tap()
    name.typeText(" daily")
    let draftedName = name.value as! String
    XCTAssertTrue(draftedName.contains("daily"))
    XCTAssertTrue(app.keyboards.firstMatch.exists)
    capture(app, "habit-editor-keyboard")
    name.typeText("\n")
    app.buttons["Show habit contributions"].tap()
    XCTAssertTrue(app.buttons["Log today"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["Guitar practice"].exists, "Flipping must not save the draft")
    app.buttons["Edit this habit"].tap()
    XCTAssertTrue(name.waitForExistence(timeout: 5))
    XCTAssertEqual(name.value as? String, draftedName, "Flipping must preserve the draft")
    app.descendants(matching: .any).matching(identifier: "Berry").firstMatch.tap()
    capture(app, "habit-colour-draft")
    app.buttons["Save changes"].tap()
    XCTAssertTrue(app.buttons["Log today"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts[draftedName].exists)
    capture(app, "habit-colour-saved")
    app.buttons["Log today"].tap()
    XCTAssertTrue(app.buttons["Undo today"].waitForExistence(timeout: 5))
    app.buttons["Other habit deck"].tap()
    XCTAssertTrue(app.staticTexts["DAILY RHYTHM"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.descendants(matching: .any).matching(identifier: draftedName + ", Make time for a little music.").firstMatch.exists, "Both decks must read the same habit")
    XCTAssertTrue(app.staticTexts.matching(identifier: "1 of 1 done today").firstMatch.exists)
    capture(app, "habit-original-deck")
  }
  func testLargeTextAndKeyboard() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8097"]
    app.launch()
    XCTAssertTrue(app.buttons["Log today"].waitForExistence(timeout: 40))
    XCTAssertTrue(app.buttons["Log today"].isHittable)
    capture(app, "habit-large-text-front")
    app.buttons["Edit this habit"].tap()
    let name = app.textViews["Habit name"]
    XCTAssertTrue(name.waitForExistence(timeout: 5))
    name.tap()
    name.typeText(" often\n")
    let berry = app.descendants(matching: .any).matching(identifier: "Berry").firstMatch
    // XCTest scrolls the native interior to reveal the colour control before tapping.
    berry.tap()
    XCTAssertTrue(berry.isHittable)
    XCTAssertTrue(app.buttons["Save changes"].isHittable)
    capture(app, "habit-large-text-editor")
    app.buttons["Save changes"].tap()
    XCTAssertTrue(app.buttons["Log today"].waitForExistence(timeout: 5))
  }
  private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
