import XCTest

@MainActor
final class TaskSheetUITests: XCTestCase {
  override func setUpWithError() throws { continueAfterFailure = false }

  func testIPadTaskPage() throws {
    try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Requires the iPad task-page presentation")
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    XCUIDevice.shared.orientation = .portrait
    app.launch()
    XCTAssertTrue(app.buttons["Open task"].waitForExistence(timeout: 90), app.debugDescription)
    for theme in ["light", "dark"] {
      let themeButton = app.buttons["Use \(theme) theme"]
      if themeButton.exists { themeButton.tap() }
      app.buttons["Open task"].tap()
      let close = app.buttons["Close task"]
      XCTAssertTrue(close.waitForExistence(timeout: 15), app.debugDescription)
      for orientation in [UIDeviceOrientation.portrait, .landscapeLeft] {
        XCUIDevice.shared.orientation = orientation
        let properties = app.staticTexts["Properties"]
        XCTAssertTrue(properties.waitForExistence(timeout: 10), app.debugDescription)
        let project = app.buttons["Project: Lucidity"]
        XCTAssertTrue(project.waitForExistence(timeout: 10))
        XCTAssertTrue(project.isHittable)
        // A full page fills the window in both orientations; no sheet inset.
        XCTAssertLessThan(close.frame.minX, 40)
        XCTAssertLessThan(close.frame.minY, 80)
        XCTAssertGreaterThan(properties.frame.midX, app.frame.width * 0.55)
        let landscape = orientation == .landscapeLeft
        let oriented = NSPredicate { _, _ in (app.frame.width > app.frame.height) == landscape }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: oriented, object: nil)], timeout: 10), .completed)
        captureDevice("ipad-task-\(theme)-\(orientation == .portrait ? "portrait" : "landscape")")
      }
      app.buttons["Status: In Progress"].tap()
      app.buttons["Blocked"].tap()
      XCTAssertTrue(app.buttons["Status: Blocked"].waitForExistence(timeout: 5))
      app.buttons["Status: Blocked"].tap()
      app.buttons["In Progress"].tap()
      let child = app.staticTexts["Refine spacing and hierarchy"]
      XCTAssertTrue(child.isHittable, app.debugDescription)
      child.tap()
      XCTAssertTrue(app.buttons["Back to parent task"].waitForExistence(timeout: 10))
      app.buttons["Back to parent task"].tap()
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Polish the task sheet")).firstMatch.waitForExistence(timeout: 10))
      XCTAssertFalse(app.buttons["Back to parent task"].exists)
      app.buttons["Share task"].tap()
      let copy = app.cells["Copy"]
      XCTAssertTrue(copy.waitForExistence(timeout: 10), app.debugDescription)
      copy.tap()
      app.buttons["Task actions"].tap()
      XCTAssertTrue(app.buttons["Report task"].waitForExistence(timeout: 5))
      app.tap()
      close.tap()
      XCTAssertTrue(app.buttons["Open task"].waitForExistence(timeout: 10))
    }
    XCUIDevice.shared.orientation = .portrait
    app.buttons["Read-only task"].tap()
    XCTAssertTrue(app.staticTexts["Status: In Progress"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Project: Lucidity"].isEnabled)
    XCTAssertFalse(app.buttons["Write a comment…"].exists)
    app.buttons["Task actions"].tap()
    XCTAssertTrue(app.buttons["Report task"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Delete task"].exists)
    app.tap()
    app.buttons["Close task"].tap()
    XCTAssertTrue(app.buttons["Editable task"].waitForExistence(timeout: 10))
    app.buttons["Editable task"].tap()
    let composer = app.buttons["Write a comment…"]
    scrollTaskTo(app, element: composer)
    composer.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Send comment"].exists)
    captureDevice("ipad-task-comment-keyboard")
  }

  private func scrollTaskTo(_ app: XCUIApplication, element: XCUIElement) {
    let x = UIDevice.current.userInterfaceIdiom == .pad ? 0.3 : 0.5
    for _ in 0..<24 {
      if element.exists && element.isHittable { return }
      app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.78)).press(forDuration: 0.1,
        thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.48)))
    }
    XCTAssertTrue(element.isHittable, app.debugDescription)
  }

  func testTaskFooterIcons() throws {
    try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "Requires the task bottom sheet")
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    XCTAssertTrue(app.buttons["Open task"].waitForExistence(timeout: 90), app.debugDescription)
    for theme in ["light", "dark"] {
      let themeButton = app.buttons["Use \(theme) theme"]
      if themeButton.exists { themeButton.tap() }
      app.buttons["Open task"].tap()
      let report = app.buttons["Report task"]
      let delete = app.buttons["Delete task"]
      let comment = app.buttons["Write a comment…"]
      XCTAssertTrue(app.buttons["Share task"].waitForExistence(timeout: 15))
      XCTAssertFalse(report.isHittable)
      XCTAssertFalse(delete.isHittable)
      XCTAssertFalse(comment.isHittable)
      captureDevice("task-actions-hidden-\(theme)")
      scrollTaskTo(app, element: comment)
      XCTAssertTrue(comment.isHittable)
      let commentY = comment.frame.midY
      scrollTaskTo(app, element: report)
      XCTAssertTrue(delete.isHittable)
      let list = app.collectionViews.firstMatch
      XCTAssertTrue(list.exists)
      XCTAssertGreaterThanOrEqual(report.frame.minY, list.frame.minY)
      XCTAssertLessThanOrEqual(report.frame.maxY, list.frame.maxY)
      for button in [report, delete] {
        XCTAssertEqual(button.frame.width, button.frame.height, accuracy: 2)
        XCTAssertGreaterThanOrEqual(button.frame.width, 44)
        XCTAssertLessThan(button.frame.width, 56)
        XCTAssertGreaterThan(button.frame.midX, app.frame.midX)
        XCTAssertGreaterThan(button.frame.midY, app.frame.height * 0.75)
      }
      XCTAssertTrue(comment.isHittable)
      XCTAssertEqual(comment.frame.width, comment.frame.height, accuracy: 2)
      XCTAssertGreaterThanOrEqual(comment.frame.width, 44)
      XCTAssertLessThan(comment.frame.midX, app.frame.midX)
      XCTAssertGreaterThan(list.frame.maxY, comment.frame.maxY)
      XCTAssertEqual(comment.frame.midY, commentY, accuracy: 3)
      captureDevice("task-actions-scrolled-\(theme)")
      list.swipeDown()
      XCTAssertFalse(report.isHittable)
      XCTAssertFalse(delete.isHittable)
      dismissTask(app)
    }
    app.buttons["Read-only task"].tap()
    XCTAssertTrue(app.buttons["Share task"].waitForExistence(timeout: 15))
    XCTAssertFalse(app.buttons["Report task"].isHittable)
    scrollTaskTo(app, element: app.buttons["Report task"])
    XCTAssertFalse(app.buttons["Delete task"].exists)
    XCTAssertFalse(app.buttons["Write a comment…"].exists)
    captureDevice("task-footer-icons-read-only")
    dismissTask(app)
    app.buttons["Editable task"].tap()
    let comment = app.buttons["Write a comment…"]
    scrollTaskTo(app, element: comment)
    comment.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Send comment"].exists)
    XCTAssertFalse(app.buttons["Delete task"].exists)
    captureDevice("task-footer-comment-keyboard")
  }

  func testConversationCards() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    let tablet = UIDevice.current.userInterfaceIdiom == .pad
    XCUIDevice.shared.orientation = .portrait
    app.launch()
    XCTAssertTrue(app.buttons["Open task"].waitForExistence(timeout: 90))
    for theme in ["light", "dark"] {
      let themeButton = app.buttons["Use \(theme) theme"]
      if themeButton.exists { themeButton.tap() }
      app.buttons["Open task"].tap()
      XCTAssertTrue(app.buttons["Share task"].waitForExistence(timeout: 15))
      scrollTaskTo(app, element: app.staticTexts["Activity"])
      scrollTaskTo(app, element: app.buttons["Comment actions"].firstMatch)
      let card = app.buttons["Comment actions"].firstMatch
      let distance = max(0, card.frame.minY - app.frame.height * 0.32)
      if distance > 0 {
        let x = tablet ? 0.3 : 0.5
        app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.82)).press(forDuration: 0.1,
          thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: max(0.38, 0.82 - distance / app.frame.height))))
      }
      captureDevice("conversation-\(tablet ? "ipad" : "iphone")-\(theme)-portrait")
      if tablet {
        XCUIDevice.shared.orientation = .landscapeLeft
        let landscape = NSPredicate { _, _ in app.frame.width > app.frame.height }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: landscape, object: nil)], timeout: 10), .completed)
        XCTAssertTrue(app.staticTexts["Properties"].waitForExistence(timeout: 10))
        captureDevice("conversation-ipad-\(theme)-landscape")
      }
      let actions = app.buttons.matching(identifier: "Activity actions").allElementsBoundByIndex.first(where: { $0.isHittable }) ?? app.buttons["Activity actions"].firstMatch
      scrollTaskTo(app, element: actions)
      actions.tap()
      XCTAssertTrue(app.buttons["Report activity"].waitForExistence(timeout: 5))
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).tap()
      let comments = app.buttons.matching(identifier: "Comment actions").allElementsBoundByIndex.first(where: { $0.isHittable }) ?? app.buttons["Comment actions"].firstMatch
      scrollTaskTo(app, element: comments)
      comments.tap()
      XCTAssertTrue(app.buttons["Share comment"].waitForExistence(timeout: 5))
      XCTAssertTrue(app.buttons["Report comment"].exists)
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).tap()
      if tablet {
        app.buttons["Close task"].tap()
        XCUIDevice.shared.orientation = .portrait
        let portrait = NSPredicate { _, _ in app.frame.height > app.frame.width }
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: portrait, object: nil)], timeout: 10), .completed)
      } else { dismissTask(app) }
    }
    app.buttons["Open task"].tap()
    let composer = app.buttons["Write a comment…"]
    scrollTaskTo(app, element: composer)
    composer.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Send comment"].exists)
    captureDevice("conversation-composer")
  }

  private func captureDevice(_ name: String) {
    let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }

  func testReadOnlyTaskProperties() throws {
    try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone, "Requires the iPhone details disclosure")
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    XCTAssertTrue(app.buttons["Read-only task"].waitForExistence(timeout: 90))
    app.buttons["Read-only task"].tap()
    XCTAssertTrue(app.staticTexts["Status: In Progress"].waitForExistence(timeout: 15))
    let more = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "More details")).firstMatch
    for _ in 0..<16 {
      if more.exists && more.isHittable { break }
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72)).press(forDuration: 0.1,
        thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)))
    }
    XCTAssertTrue(more.isEnabled)
    more.tap()
    XCTAssertTrue(app.buttons["Fewer details"].waitForExistence(timeout: 5))
    let goal = app.buttons["Goal: None"]
    for _ in 0..<10 {
      if goal.exists && goal.isHittable { break }
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72)).press(forDuration: 0.1,
        thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)))
    }
    XCTAssertTrue(goal.exists, app.debugDescription)
    XCTAssertFalse(goal.isEnabled)
    XCTAssertFalse(app.buttons["Write a comment…"].exists)
    capture(app, "iphone-read-only-properties")
  }

  func testUnifiedActivity() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    XCTAssertTrue(app.buttons["Open task"].waitForExistence(timeout: 90), app.debugDescription)
    app.buttons["Open task"].tap()
    let composer = app.buttons["Write a comment…"]
    XCTAssertTrue(app.buttons["Share task"].waitForExistence(timeout: 15), app.debugDescription)
    XCTAssertFalse(composer.exists)
    let activityHeading = app.staticTexts["Activity"]
    for _ in 0..<14 { if activityHeading.exists && activityHeading.isHittable { break }; app.swipeUp() }
    XCTAssertTrue(activityHeading.isHittable, app.debugDescription)
    XCTAssertTrue(composer.isHittable)
    capture(app, "task-unified-timeline")
    let actions = app.buttons["Activity actions"].firstMatch
    for _ in 0..<5 { if actions.exists && actions.isHittable { break }; app.swipeUp() }
    XCTAssertTrue(actions.isHittable, app.debugDescription)
    actions.tap()
    XCTAssertTrue(app.buttons["Report activity"].waitForExistence(timeout: 5))
    app.tap()
    composer.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10), app.debugDescription)
    capture(app, "task-timeline-composer")
  }

  func testCompactDetailsAndTimeline() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    XCTAssertTrue(app.buttons["Open task"].waitForExistence(timeout: 90))
    for theme in ["light", "dark"] {
      let themeButton = app.buttons["Use \(theme) theme"]
      if themeButton.exists { themeButton.tap() }
      app.buttons["Open task"].tap()
      XCTAssertTrue(app.buttons["Share task"].waitForExistence(timeout: 15))
      XCTAssertFalse(app.buttons["Write a comment…"].exists)
      capture(app, "task-compact-opening-\(theme)")
      let more = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "More details")).firstMatch
      // Short drags keep the disclosure in view instead of flinging past it.
      for _ in 0..<16 {
        if more.exists && more.isHittable { break }
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72)).press(forDuration: 0.1,
          thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)))
      }
      XCTAssertTrue(more.isHittable, app.debugDescription)
      more.tap()
      XCTAssertTrue(app.buttons["Fewer details"].waitForExistence(timeout: 5), app.debugDescription)
      let goal = app.buttons["Goal: None"]
      for _ in 0..<8 { if goal.exists && goal.isHittable { break }; app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72)).press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))) }
      XCTAssertTrue(goal.isHittable, app.debugDescription)
      let fewer = app.buttons["Fewer details"]
      for _ in 0..<5 { if fewer.exists && fewer.isHittable { break }; app.swipeDown() }
      fewer.tap()
      XCTAssertFalse(goal.exists)
      let activityHeading = app.staticTexts["Activity"]
      for _ in 0..<8 { if activityHeading.exists && activityHeading.isHittable { break }; app.swipeUp() }
      let distance = max(0, activityHeading.frame.minY - 290)
      if distance > 0 {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.82)).press(forDuration: 0.1,
          thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: max(0.25, 0.82 - distance / app.frame.height))))
      }
      XCTAssertTrue(app.buttons["Write a comment…"].isHittable)
      capture(app, "task-timeline-content-\(theme)")
      dismissTask(app)
    }
  }

  func testTrashPermanentDeletion() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    XCTAssertTrue(app.buttons["Trash deletion fixture"].waitForExistence(timeout: 90), app.debugDescription)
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
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    let open = app.buttons["Open task"]
    XCTAssertTrue(open.waitForExistence(timeout: 60))
    open.tap()
    var selected = "In Progress"
    XCTAssertTrue(app.buttons["Status: \(selected)"].waitForExistence(timeout: 60))
    let more = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "More details")).firstMatch
    for _ in 0..<8 { if more.exists && more.isHittable { break }; app.swipeUp() }
    more.tap()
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
    dismissTask(app)
    if app.buttons["Use light theme"].exists { app.buttons["Use light theme"].tap() }
    app.buttons["Open task"].tap()
    XCTAssertTrue(app.buttons["Status: In Progress"].waitForExistence(timeout: 10))
    capture(app, "task-status-light")
    dismissTask(app)
    app.buttons["Read-only task"].tap()
    XCTAssertTrue(app.staticTexts["Status: In Progress"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Status: In Progress"].exists)
  }

  func testGoalLinks() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    let open = app.buttons["Open task"]
    XCTAssertTrue(open.waitForExistence(timeout: 60))
    open.tap()
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Polish the task sheet")).firstMatch.waitForExistence(timeout: 60))
    let more = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "More details")).firstMatch
    for _ in 0..<8 { if more.exists && more.isHittable { break }; app.swipeUp() }
    more.tap()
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
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    let open = app.buttons["Open task"]
    XCTAssertTrue(open.waitForExistence(timeout: 60))
    open.tap()
    let lucid = app.buttons["Work on task with Lucid"]
    XCTAssertTrue(lucid.waitForExistence(timeout: 60))
    XCTAssertGreaterThan(lucid.frame.midX, app.frame.midX)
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
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    let open = app.buttons["Open task"]
    XCTAssertTrue(open.waitForExistence(timeout: 60))
    open.tap()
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
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    let open = app.buttons["Open task"]
    XCTAssertTrue(open.waitForExistence(timeout: 60))
    open.tap()
    XCTAssertTrue(app.buttons["Share task"].waitForExistence(timeout: 60))
    dismissTask(app)
    if app.buttons["Use light theme"].exists { app.buttons["Use light theme"].tap() }
    app.buttons["Open task"].tap()
    XCTAssertTrue(app.buttons["Work on task with Lucid"].waitForExistence(timeout: 10))
    capture(app, "task-light-header")
    let more = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "More details")).firstMatch
    for _ in 0..<8 { if more.exists && more.isHittable { break }; app.swipeUp() }
    more.tap()
    let goal = app.buttons["Goal: None"]
    for _ in 0..<7 { if goal.exists && goal.isHittable { break }; app.swipeUp() }
    capture(app, "task-light-goals")
    dismissTask(app)
    app.buttons["Read-only task"].tap()
    XCTAssertTrue(app.buttons["Work on task with Lucid"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Work on task with Lucid"].isEnabled)
    for _ in 0..<7 { if goal.exists && goal.isHittable { break }; app.swipeUp() }
    XCTAssertFalse(goal.isEnabled)
  }

  func testShareControlsAndComments() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    let open = app.buttons["Open task"]
    XCTAssertTrue(open.waitForExistence(timeout: 60))
    open.tap()
    for theme in ["light", "dark"] {
      XCTAssertTrue(app.buttons["Share task"].waitForExistence(timeout: 60))
      dismissTask(app)
      let themeButton = app.buttons["Use \(theme) theme"]
      if themeButton.exists { themeButton.tap() }
      app.buttons["Open task"].tap()
      let share = app.buttons["Share task"]
      let lucid = app.buttons["Work on task with Lucid"]
      XCTAssertTrue(share.waitForExistence(timeout: 10))
      XCTAssertLessThan(share.frame.midX, lucid.frame.midX)
      // iOS scales the sheet; its 44-point labels measure about 42 points here.
      XCTAssertGreaterThanOrEqual(share.frame.width, 41)
      XCTAssertGreaterThanOrEqual(lucid.frame.width, 41)
      XCTAssertFalse(app.buttons["Close task"].exists)
      capture(app, "task-header-\(theme)")
      share.tap()
      let copy = app.cells["Copy"]
      XCTAssertTrue(copy.waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "task-share-\(theme)")
      copy.tap()
      XCTAssertTrue(share.waitForExistence(timeout: 10))
      let actions = app.buttons["Comment actions"].firstMatch
      for _ in 0..<15 {
        if actions.exists && actions.isHittable { break }
        app.swipeUp()
      }
      XCTAssertTrue(actions.exists && actions.isHittable, app.debugDescription)
      capture(app, "task-comments-\(theme)")
      XCTAssertFalse(app.buttons["Report comment"].exists)
      actions.tap()
      XCTAssertTrue(app.buttons["Report comment"].waitForExistence(timeout: 5))
      XCTAssertTrue(app.buttons["Share comment"].exists)
      capture(app, "comment-menu-\(theme)")
      app.buttons["Share comment"].tap()
      XCTAssertTrue(copy.waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "comment-share-\(theme)")
      copy.tap()
    }
  }

  func testSharedCommentDestination() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    let link = app.buttons["Shared comment link"]
    XCTAssertTrue(link.waitForExistence(timeout: 60))
    link.tap()
    let reopen = app.buttons["Open comment"]
    if reopen.waitForExistence(timeout: 5) && reopen.isHittable { reopen.tap() }
    XCTAssertTrue(app.staticTexts["Linked comment"].waitForExistence(timeout: 20), app.debugDescription)
    let actions = app.buttons["Comment actions"].firstMatch
    XCTAssertTrue(actions.exists && actions.isHittable)
    actions.tap()
    XCTAssertTrue(app.buttons["Share comment"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["Report comment"].exists)
    capture(app, "focused-comment-menu")
    app.buttons["Share comment"].tap()
    XCTAssertTrue(app.cells["Copy"].waitForExistence(timeout: 10))
    app.cells["Copy"].tap()
  }

  func testCompactCommentAttribution() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    XCTAssertTrue(app.buttons["Shared comment link"].waitForExistence(timeout: 60))
    app.buttons["Shared comment link"].tap()
    let reopen = app.buttons["Open comment"]
    if reopen.waitForExistence(timeout: 5) && reopen.isHittable { reopen.tap() }
    XCTAssertTrue(app.staticTexts["Linked comment"].waitForExistence(timeout: 20))
    XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Conductor")).firstMatch.exists)
    XCTAssertTrue(app.images["Codex AI comment"].exists)
    assertInlineCommentTime(app, beside: app.images["Codex AI comment"])
    capture(app, "compact-comment-authors-dark")
    app.buttons.matching(identifier: "Comment actions").element(boundBy: 1).tap()
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Model: GPT-6 Astra")).firstMatch.waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Via Codex")).firstMatch.exists)
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Client: Conductor")).firstMatch.exists)
    XCTAssertFalse(app.buttons["Model: GPT-6 Astra"].exists)
    XCTAssertTrue(app.buttons["Report comment"].exists)
    capture(app, "comment-attribution-menu-dark")
  }

  func testCompactTaskCommentRows() { checkCompactTaskCommentRows("dark") }
  func testCompactTaskCommentRowsLight() { checkCompactTaskCommentRows("light") }

  private func checkCompactTaskCommentRows(_ theme: String) {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.launchArguments = ["-RCT_jsLocation", ProcessInfo.processInfo.environment["TASK_PREVIEW_URL"] ?? "localhost:8099"]
    app.launch()
    XCTAssertTrue(app.buttons["Open task"].waitForExistence(timeout: 60))
    let themeButton = app.buttons["Use \(theme) theme"]
    if themeButton.exists { themeButton.tap() }
    app.buttons["Open task"].tap()
    let claude = app.images["Claude AI comment"]
    for _ in 0..<15 {
      if claude.exists && claude.isHittable { break }
      app.swipeUp()
    }
    XCTAssertTrue(claude.exists && claude.isHittable, app.debugDescription)
    assertInlineCommentTime(app, beside: claude)
    XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Conductor")).firstMatch.exists)
    capture(app, "compact-task-comments-\(theme)")
    let actions = app.buttons.matching(identifier: "Comment actions").allElementsBoundByIndex
    let menu = actions.first { abs($0.frame.midY - claude.frame.midY) < 24 }
    XCTAssertNotNil(menu)
    menu?.tap()
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Model: Claude Opus 5.5")).firstMatch.waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Sam Lee (@sam)")).firstMatch.exists)
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Client: Conductor")).firstMatch.exists)
    capture(app, "task-comment-attribution-menu-\(theme)")
  }

  private func assertInlineCommentTime(_ app: XCUIApplication, beside icon: XCUIElement) {
    let times = app.staticTexts.matching(identifier: "just now").allElementsBoundByIndex
    XCTAssertTrue(times.contains { abs($0.frame.midY - icon.frame.midY) < 12 }, app.debugDescription)
  }

  private func dismissTask(_ app: XCUIApplication) {
    let header = app.buttons["Share task"].frame
    let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
      .withOffset(CGVector(dx: app.frame.midX, dy: header.minY - 15))
    let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.96))
    start.press(forDuration: 0.1, thenDragTo: end)
    if !app.buttons["Open task"].waitForExistence(timeout: 3) {
      start.press(forDuration: 0.1, thenDragTo: end)
    }
    XCTAssertTrue(app.buttons["Open task"].waitForExistence(timeout: 5))
  }

  private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
