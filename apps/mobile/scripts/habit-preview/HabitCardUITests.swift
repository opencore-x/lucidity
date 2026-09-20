import XCTest

@MainActor
final class HabitCardUITests: XCTestCase {
  func testGraphFlipEditAndSharedOldDeck() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8097"]
    app.launch()
    XCTAssertTrue(app.buttons["Mark today"].waitForExistence(timeout: 40))
    let graphHint = app.staticTexts.matching(identifier: "Last 13 weeks · Tap a day").firstMatch
    XCTAssertTrue(graphHint.isHittable)
    XCTAssertLessThan(graphHint.frame.maxY, app.buttons["Mark today"].frame.minY)
    let earlierDay = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Logged on '")).firstMatch
    earlierDay.tap()
    XCTAssertTrue(app.staticTexts.matching(identifier: earlierDay.label).firstMatch.exists, "Selecting a day should show its detail")
    XCTAssertTrue(app.buttons["Mark today"].exists, "Selecting a day must not log today")
    capture(app, "habit-dark")
    app.buttons["Change theme"].tap()
    capture(app, "habit-light")
    app.buttons["Mark today"].tap()
    XCTAssertTrue(app.buttons["Marked today"].waitForExistence(timeout: 5))
    capture(app, "habit-logged")
    app.buttons["Marked today"].tap()
    XCTAssertTrue(app.buttons["Mark today"].waitForExistence(timeout: 5))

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
    XCTAssertTrue(app.buttons["Mark today"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts.matching(identifier: "Guitar practice").firstMatch.exists, "Flipping must not save the draft")
    app.buttons["Edit this habit"].tap()
    XCTAssertTrue(name.waitForExistence(timeout: 5))
    XCTAssertEqual(name.value as? String, draftedName, "Flipping must preserve the draft")
    app.descendants(matching: .any).matching(identifier: "Berry").firstMatch.tap()
    app.descendants(matching: .any).matching(identifier: "Book icon").firstMatch.tap()
    XCTAssertTrue(app.staticTexts.matching(identifier: "Habit icon · Book").firstMatch.exists)
    capture(app, "habit-colour-draft")
    app.buttons["Show habit contributions"].tap()
    app.buttons["Edit this habit"].tap()
    XCTAssertTrue(app.staticTexts.matching(identifier: "Habit icon · Book").firstMatch.waitForExistence(timeout: 5), "Flipping preserves the unsaved icon")
    app.buttons["Save changes"].tap()
    XCTAssertTrue(app.buttons["Mark today"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts.matching(identifier: draftedName).firstMatch.exists)
    capture(app, "habit-colour-saved")
    app.buttons["Edit this habit"].tap()
    XCTAssertTrue(app.staticTexts.matching(identifier: "Habit icon · Book").firstMatch.waitForExistence(timeout: 5), "Saved icon returns in the editor")
    app.buttons["Show habit contributions"].tap()
    app.buttons["Mark today"].tap()
    XCTAssertTrue(app.buttons["Marked today"].waitForExistence(timeout: 5))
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
    XCTAssertTrue(app.buttons["Mark today"].waitForExistence(timeout: 40))
    XCTAssertTrue(app.buttons["Mark today"].isHittable)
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
    let icon = app.descendants(matching: .any).matching(identifier: "Book icon").firstMatch
    icon.tap()
    XCTAssertTrue(icon.isHittable)
    XCTAssertTrue(app.buttons["Save changes"].isHittable)
    capture(app, "habit-large-text-editor")
    app.buttons["Save changes"].tap()
    XCTAssertTrue(app.buttons["Mark today"].waitForExistence(timeout: 5))
  }
  private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
