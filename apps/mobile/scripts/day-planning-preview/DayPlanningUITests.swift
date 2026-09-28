import XCTest

@MainActor
final class DayPlanningUITests: XCTestCase {
  override func setUpWithError() throws { continueAfterFailure = false }
  func test01ReviewRetryAndNavigation() {
    let app = launch()
    XCTAssertTrue(app.buttons["Talk through your day"].waitForExistence(timeout: 45))
    capture(app, "redesign-welcome-dark")
    tap(app, "Plan options")
    tap(app, "Light Mode")
    capture(app, "redesign-welcome-light")
    tap(app, "Due today")
    XCTAssertTrue(app.navigationBars["Due today"].waitForExistence(timeout: 10))
    capture(app, "redesign-today-light")
    app.navigationBars.buttons.element(boundBy: 0).tap()
    tap(app, "Plan options")
    tap(app, "Open Deck")
    XCTAssertTrue(app.navigationBars.firstMatch.waitForExistence(timeout: 10))
    capture(app, "redesign-deck-light")
    tap(app, "Back to my day")
    tap(app, "Talk through your day")
    XCTAssertTrue(app.buttons["Done speaking"].waitForExistence(timeout: 5), "The first mic tap starts capture")
    capture(app, "redesign-listening-light")
    tap(app, "Done speaking")
    tap(app, "Review my plan")
    XCTAssertTrue(app.staticTexts["Does this\nfeel right?"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["Time blocking"].exists)
    XCTAssertTrue(app.staticTexts["LUCIDITY · #37"].exists)
    capture(app, "redesign-review-light")
    tap(app, "Back to thoughts")
    tap(app, "Review my plan")
    tap(app, "+ Add something else")
    XCTAssertTrue(app.textFields["Find a task or write a new one"].waitForExistence(timeout: 10))
    capture(app, "redesign-picker-light")
    tap(app, "Back to review")
    tap(app, "Plan options")
    tap(app, "Close planning")
    tap(app, "Continue planning")
    tap(app, "Save my day")
    XCTAssertTrue(app.buttons["Retry saving my day"].waitForExistence(timeout: 10))
    capture(app, "redesign-retry-light")
    tap(app, "Retry saving my day")
    XCTAssertTrue(app.staticTexts["Your day,\na little clearer."].waitForExistence(timeout: 10))
    capture(app, "redesign-saved-light")
    tap(app, "Complete Time blocking")
    XCTAssertTrue(app.buttons["Undo completion of Time blocking"].waitForExistence(timeout: 10))
    tap(app, "Plan options")
    tap(app, "Dark Mode")
    capture(app, "redesign-saved-dark")
    app.terminate()
    app.launch()
    openToday(app)
    XCTAssertTrue(app.staticTexts["Your day,\na little clearer."].waitForExistence(timeout: 30))
    XCTAssertTrue(app.buttons["Undo completion of Time blocking"].exists)
  }

  func test02SavedDraftWorksOfflineAndKeepsTypedTitle() async throws {
    let app = launch()
    guard app.buttons["Edit my plan"].waitForExistence(timeout: 30) else { XCTFail("Saved plan missing"); return }
    tap(app, "Edit my plan")
    tap(app, "+ Add something else")
    let search = app.textFields["Find a task or write a new one"]
    XCTAssertTrue(search.waitForExistence(timeout: 10))
    search.tap()
    if app.buttons["Continue"].exists { app.buttons["Continue"].tap() }
    search.typeText("Write release notes")
    tap(app, "+ Create a new Inbox task")
    let title = app.descendants(matching: .any).matching(identifier: "Task title").firstMatch
    for _ in 0..<6 { if title.isHittable { break }; app.swipeUp() }
    // A wrapping native field can place its default tap before the first line.
    // Tap past that line explicitly when testing an appended edit.
    title.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.25)).tap()
    title.typeText(" for the beta")
    XCTAssertEqual(title.value as? String, "Write release notes for the beta")
    capture(app, "redesign-keyboard-dark")
    try await network("offline")
    app.terminate()
    app.launch()
    openToday(app)
    XCTAssertTrue(title.waitForExistence(timeout: 30), "A saved draft must open even if the API is unavailable")
    XCTAssertEqual(title.value as? String, "Write release notes for the beta")
    capture(app, "redesign-offline-draft-dark")
    try await network("online")
    tap(app, "Save my day")
    XCTAssertTrue(app.buttons["Retry saving my day"].waitForExistence(timeout: 10))
    tap(app, "Retry saving my day")
    XCTAssertTrue(app.staticTexts["Your day,\na little clearer."].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Open Write release notes for the beta"].exists)
    tap(app, "Open Time blocking")
    XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Add Subtask")).firstMatch.waitForExistence(timeout: 10))
    capture(app, "redesign-open-task-dark")
  }

  func test03TypingAndClosingDraft() async throws {
    var request = URLRequest(url: URL(string: "http://127.0.0.1:3121/__preview/clear-plan")!)
    request.httpMethod = "POST"
    let (_, response) = try await URLSession.shared.data(for: request)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else { XCTFail("Fixture reset failed"); return }
    let app = launch()
    guard app.buttons["I’d rather type"].waitForExistence(timeout: 30) else { XCTFail("Welcome missing"); return }
    capture(app, "redesign-welcome-text-check")
    tap(app, "I’d rather type")
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10), "Typing starts from the first tap")
    if app.buttons["Continue"].exists { app.buttons["Continue"].tap() }
    let field = app.descendants(matching: .any).matching(identifier: "Today I want to…").firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    field.typeText("Review the daily planning redesign")
    capture(app, "redesign-typing-text-check")
    tap(app, "Close planning")
    tap(app, "Continue planning")
    XCTAssertEqual(field.value as? String, "Review the daily planning redesign")
    tap(app, "Review my plan")
    XCTAssertTrue(app.staticTexts["Does this\nfeel right?"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Save my day"].isHittable)
    capture(app, "redesign-review-text-check")
    tap(app, "Plan options")
    tap(app, "Discard draft")
    XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5))
    // The runner skips animation-idle waits; allow the native alert to finish presenting.
    try await Task.sleep(for: .milliseconds(500))
    app.alerts.buttons["Discard draft"].tap()
    XCTAssertTrue(app.buttons["Talk through your day"].waitForExistence(timeout: 10))
  }

  func test04ReviewFailureStaysBesideAction() async throws {
    try await preview("clear-plan")
    let app = launch()
    XCTAssertTrue(app.buttons["I’d rather type"].waitForExistence(timeout: 45))
    tap(app, "I’d rather type")
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
    if app.buttons["Continue"].exists { app.buttons["Continue"].tap() }
    let field = app.descendants(matching: .any).matching(identifier: "Today I want to…").firstMatch
    let words = "Review the beta notes\nCall Nitin before lunch\nRead the design feedback\nPlan tomorrow\nWrite the release checklist"
    field.typeText(words)
    try await preview("interpretation/unavailable")
    tap(app, "Review my plan")
    let error = app.staticTexts.matching(identifier: "Speech review is unavailable right now. Your words are kept; you can add tasks manually.").firstMatch
    XCTAssertTrue(error.waitForExistence(timeout: 10))
    XCTAssertGreaterThanOrEqual(error.frame.minY, app.navigationBars.firstMatch.frame.maxY)
    XCTAssertLessThanOrEqual(error.frame.maxY, app.buttons["Review my plan"].frame.minY)
    XCTAssertLessThan(app.buttons["Review my plan"].frame.minY - error.frame.maxY, 60)
    XCTAssertEqual(field.value as? String, words)
    XCTAssertTrue(app.buttons["Choose tasks"].isHittable)
    capture(app, "review-unavailable-visible")
    try await preview("interpretation/available")
    tap(app, "Review my plan")
    XCTAssertTrue(app.staticTexts["Does this\nfeel right?"].waitForExistence(timeout: 10))
    tap(app, "Plan options")
    tap(app, "Discard draft")
    XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5))
    try await Task.sleep(for: .milliseconds(500))
    app.alerts.buttons["Discard draft"].tap()
    XCTAssertTrue(app.buttons["Talk through your day"].waitForExistence(timeout: 10))
  }

  func test05SpeakWhenEmptyAndClearWords() async throws {
    try await preview("clear-plan")
    let app = launch()
    XCTAssertTrue(app.buttons["I’d rather type"].waitForExistence(timeout: 45))
    tap(app, "I’d rather type")
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
    if app.buttons["Continue"].exists { app.buttons["Continue"].tap() }
    XCTAssertFalse(app.buttons["Review my plan"].exists)
    XCTAssertTrue(app.buttons["Speak"].isHittable)
    tap(app, "Speak")
    XCTAssertTrue(app.buttons["Done speaking"].waitForExistence(timeout: 5))
    tap(app, "Done speaking")
    let field = app.descendants(matching: .any).matching(identifier: "Today I want to…").firstMatch
    XCTAssertTrue(app.buttons["Review my plan"].waitForExistence(timeout: 10))
    let spoken = field.value as? String
    XCTAssertFalse(spoken?.isEmpty ?? true)
    tap(app, "Clear text")
    XCTAssertFalse(app.buttons["Review my plan"].exists)
    XCTAssertFalse(app.keyboards.firstMatch.exists)
    let speakReady = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: app.buttons["Speak"])
    guard XCTWaiter.wait(for: [speakReady], timeout: 5) == .completed else {
      XCTFail("Speak must become tappable after clearing the words")
      return
    }
    XCTAssertTrue((field.value as? String ?? "").isEmpty || field.value as? String == "Today I want to…")
    capture(app, "capture-empty-speak")
    tap(app, "Undo clear")
    XCTAssertEqual(field.value as? String, spoken)
    XCTAssertTrue(app.buttons["Review my plan"].exists)
    capture(app, "capture-clear-text")
    tap(app, "Clear text")
    field.tap()
    field.typeText("Read the beta notes")
    XCTAssertTrue(app.buttons["Review my plan"].waitForExistence(timeout: 5))
    tap(app, "Clear text")
    XCTAssertFalse(app.buttons["Review my plan"].exists)
    let keyboardClosed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: app.keyboards.firstMatch)
    guard XCTWaiter.wait(for: [keyboardClosed], timeout: 5) == .completed else {
      XCTFail("Clear text must dismiss the keyboard")
      return
    }
    capture(app, "capture-cleared-typed-text")
    app.terminate()
    app.launch()
    openToday(app)
    XCTAssertTrue(app.buttons["Speak"].waitForExistence(timeout: 30))
    XCTAssertFalse(app.buttons["Review my plan"].exists)
    XCTAssertTrue((field.value as? String ?? "").isEmpty || field.value as? String == "Today I want to…")
    tap(app, "Choose tasks")
    XCTAssertTrue(app.textFields["Find a task or write a new one"].waitForExistence(timeout: 10))
  }

  func test06StopThinkingKeepsWordsAndAllowsRetry() async throws {
    try await preview("clear-plan")
    let app = launch()
    XCTAssertTrue(app.buttons["Plan options"].waitForExistence(timeout: 45))
    if !app.buttons["I’d rather type"].exists {
      tap(app, "Plan options")
      tap(app, "Discard draft")
      XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5))
      try await Task.sleep(for: .milliseconds(500))
      app.alerts.buttons["Discard draft"].tap()
    }
    tap(app, "I’d rather type")
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
    let field = app.descendants(matching: .any).matching(identifier: "Today I want to…").firstMatch
    field.typeText("Clean my room")
    try await preview("interpretation/slow")
    tap(app, "Review my plan")
    XCTAssertTrue(app.buttons["Thinking through your day…"].waitForExistence(timeout: 5))
    capture(app, "thinking-with-stop")
    tap(app, "Stop review")
    XCTAssertTrue(app.buttons["Review my plan"].waitForExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, "Clean my room")
    try await preview("interpretation/available")
    tap(app, "Review my plan")
    XCTAssertTrue(app.staticTexts["Does this\nfeel right?"].waitForExistence(timeout: 10))
    let title = app.descendants(matching: .any).matching(identifier: "Task title").firstMatch
    XCTAssertEqual(title.value as? String, "Clean my room")
    capture(app, "thinking-review-result")
  }

  private func preview(_ path: String) async throws {
    var request = URLRequest(url: URL(string: "http://127.0.0.1:3121/__preview/" + path)!)
    request.httpMethod = "POST"
    let (_, response) = try await URLSession.shared.data(for: request)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
  }

  private func launch() -> XCUIApplication {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    // Xcode 26 waits forever for the floating bar's animation-idle notification.
    // Keep explicit element waits; skip only that idle heuristic in this UI runner.
    if app.responds(to: NSSelectorFromString("setIdleAnimationWaitEnabled:")) {
      app.setValue(false, forKey: "idleAnimationWaitEnabled")
    }
    app.launchArguments = ["-RCT_jsLocation", "localhost:8097"]
    app.launch()
    openToday(app)
    return app
  }
  private func openToday(_ app: XCUIApplication) {
    let today = app.staticTexts["Today"].firstMatch
    XCTAssertTrue(today.waitForExistence(timeout: 30), "Dashboard must open before planning")
    for _ in 0..<6 { if today.isHittable { break }; app.swipeUp() }
    XCTAssertTrue(today.isHittable)
    today.tap()
  }
  private func network(_ state: String) async throws {
    var request = URLRequest(url: URL(string: "http://127.0.0.1:3121/__preview/network/" + state)!)
    request.httpMethod = "POST"
    let (_, response) = try await URLSession.shared.data(for: request)
    XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
  }
  private func tap(_ app: XCUIApplication, _ label: String) {
    let button = app.buttons[label].firstMatch
    XCTAssertTrue(button.waitForExistence(timeout: 10), label)
    for _ in 0..<8 { if button.isHittable { break }; app.swipeUp() }
    XCTAssertTrue(button.isHittable, label)
    button.tap()
  }
  private func capture(_ app: XCUIApplication, _ name: String) {
    // Let native menu dismissal and glass transitions finish before the still.
    Thread.sleep(forTimeInterval: 0.5)
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
