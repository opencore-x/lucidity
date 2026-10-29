import XCTest

@MainActor
final class TaskSheetUITests: XCTestCase {
  override func setUpWithError() throws { continueAfterFailure = false }

  func testTrashPermanentDeletion() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8099"]
    app.launch()
    XCTAssertTrue(app.buttons["Trash deletion fixture"].waitForExistence(timeout: 90), app.debugDescription)
    if app.buttons["Close task"].exists { app.buttons["Close task"].tap() }
    for theme in ["light", "dark"] {
      let themeButton = app.buttons["Use \(theme) theme"]
      if themeButton.exists { themeButton.tap() }
      app.buttons["Trash deletion fixture"].tap()
      XCTAssertTrue(app.staticTexts["Trash fixture parent"].waitForExistence(timeout: 10))
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Scheduled deletion:")).firstMatch.exists)
      capture(app, "trash-\(theme)")
      app.buttons["Delete permanently"].tap()
      XCTAssertTrue(app.alerts["Delete permanently?"].waitForExistence(timeout: 5))
      XCTAssertTrue(app.alerts.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "including separately trashed subtasks")).firstMatch.exists)
      capture(app, "trash-confirm-\(theme)")
      app.alerts.buttons["Cancel"].tap()
      XCTAssertTrue(app.staticTexts["Trash fixture parent"].exists)
      app.buttons["Delete permanently"].tap()
      app.alerts.buttons["Delete permanently"].tap()
      XCTAssertTrue(app.staticTexts["Trash is empty."].waitForExistence(timeout: 10))
      app.buttons["Back to preview"].tap()
    }
  }

  func testStatusMenu() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8099"]
    app.launch()
    var selected = "In Progress"
    XCTAssertTrue(app.buttons["Status: \(selected)"].waitForExistence(timeout: 60))
    let repeatMenu = app.buttons["Repeat: Weekly"]
    for _ in 0..<10 { if repeatMenu.exists && repeatMenu.isHittable { break }; app.swipeUp() }
    repeatMenu.tap()
    app.buttons["Never"].tap()
    XCTAssertTrue(app.buttons["Repeat: Never"].waitForExistence(timeout: 5))
    let initialFrame = app.buttons["Status: \(selected)"].frame
    capture(app, "task-status-dark")
    for status in ["Pending", "Blocked", "Deferred", "Completed", "In Progress"] {
      app.buttons["Status: \(selected)"].tap()
      XCTAssertTrue(app.buttons[status].waitForExistence(timeout: 5))
      if status == "Pending" { capture(app, "task-status-menu") }
      app.buttons[status].tap()
      selected = status
      XCTAssertTrue(app.buttons["Status: \(selected)"].waitForExistence(timeout: 5))
    }
    XCTAssertEqual(app.buttons["Status: \(selected)"].frame.width, initialFrame.width, accuracy: 1)
    app.buttons["Close task"].tap()
    if app.buttons["Use light theme"].exists { app.buttons["Use light theme"].tap() }
    app.buttons["Open task"].tap()
    XCTAssertTrue(app.buttons["Status: In Progress"].waitForExistence(timeout: 10))
    capture(app, "task-status-light")
    app.buttons["Close task"].tap()
    app.buttons["Read-only task"].tap()
    XCTAssertTrue(app.staticTexts["Status: In Progress"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Status: In Progress"].exists)
  }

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

  func testLucidHandoffAndDescription() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8099"]
    app.launch()
    let lucid = app.buttons["Work on task with Lucid"]
    XCTAssertTrue(lucid.waitForExistence(timeout: 60))
    XCTAssertLessThan(lucid.frame.midX, app.frame.midX)
    capture(app, "task-lucid-header")
    let description = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Bring the everyday details")).firstMatch
    XCTAssertTrue(description.waitForExistence(timeout: 10))
    description.tap()
    XCTAssertTrue(app.buttons["Save task text"].waitForExistence(timeout: 10))
    capture(app, "task-description-editor")
    let field = app.textFields.firstMatch
    if field.exists { field.typeText(" Updated.") }
    else { app.textViews.firstMatch.typeText(" Updated.") }
    app.buttons["Save task text"].tap()
    XCTAssertTrue(lucid.waitForExistence(timeout: 10))
    lucid.tap()
    let start = app.buttons["Start with Lucid"]
    XCTAssertTrue(start.waitForExistence(timeout: 10), app.debugDescription)
    capture(app, "task-handoff")
    start.tap()
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Started Lucid")).firstMatch.waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Updated.")).firstMatch.exists)
  }

  func testNewWorkerAndOffline() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8099"]
    app.launch()
    let lucid = app.buttons["Work on task with Lucid"]
    XCTAssertTrue(lucid.waitForExistence(timeout: 60))
    lucid.tap()
    let repository = app.buttons["Repository: Choose…"]
    if !repository.waitForExistence(timeout: 5) && lucid.exists { lucid.tap() }
    for _ in 0..<3 { if repository.exists && repository.isHittable { break }; app.swipeUp() }
    XCTAssertTrue(repository.waitForExistence(timeout: 10), app.debugDescription)
    repository.tap()
    app.buttons["lucidity"].tap()
    let start = app.buttons["Start new worker"]
    for _ in 0..<4 { if start.isHittable { break }; app.swipeUp() }
    start.tap()
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Started preview-worker-1")).firstMatch.waitForExistence(timeout: 10))
    app.buttons["Back to preview"].tap()
    app.buttons["Disconnect computer"].tap()
    app.buttons["Open task"].tap()
    XCTAssertTrue(lucid.waitForExistence(timeout: 10))
    lucid.tap()
    XCTAssertTrue(app.buttons["Start with Lucid"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Start with Lucid"].isEnabled)
    XCTAssertFalse(app.buttons["Start new worker"].isEnabled)
    capture(app, "task-handoff-offline")
  }

  func testLightThemeAndReadOnly() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8099"]
    app.launch()
    XCTAssertTrue(app.buttons["Close task"].waitForExistence(timeout: 60))
    app.buttons["Close task"].tap()
    if app.buttons["Use light theme"].exists { app.buttons["Use light theme"].tap() }
    app.buttons["Open task"].tap()
    XCTAssertTrue(app.buttons["Work on task with Lucid"].waitForExistence(timeout: 10))
    capture(app, "task-light-header")
    let goal = app.buttons["Goal: None"]
    for _ in 0..<7 { if goal.exists && goal.isHittable { break }; app.swipeUp() }
    capture(app, "task-light-goals")
    app.buttons["Close task"].tap()
    app.buttons["Read-only task"].tap()
    XCTAssertTrue(app.buttons["Work on task with Lucid"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Work on task with Lucid"].isEnabled)
    for _ in 0..<7 { if goal.exists && goal.isHittable { break }; app.swipeUp() }
    XCTAssertFalse(goal.isEnabled)
  }

  private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
