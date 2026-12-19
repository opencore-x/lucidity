import XCTest

final class SelectionPreviewTests: XCTestCase {
  private func capture(_ name: String) {
    let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }

  func testTaskLinksKeepTranscriptAndDraft() {
    let app = XCUIApplication()
    app.launchArguments = ["--task-links"]
    app.launch()
    let link = app.textViews["task-link"]
    XCTAssertTrue(link.waitForExistence(timeout: 10))
    app.scrollViews["transcript"].swipeUp()
    XCTAssertTrue(link.wait(for: \.isHittable, toEqual: true, timeout: 5))
    let position = link.frame.minY
    let title = app.staticTexts["Launch checklist"]
    let comment = app.staticTexts["Review the release notes together."]
    link.coordinate(withNormalizedOffset: CGVector(dx: 0.30, dy: 0.5)).tap()
    XCTAssertTrue(comment.waitForExistence(timeout: 5))
    capture("code-task-comment")
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).tap()
    XCTAssertTrue(title.waitForNonExistence(timeout: 5))
    XCTAssertEqual(link.frame.minY, position, accuracy: 2)
    XCTAssertEqual(app.textFields["draft"].value as? String, "Keep this draft")
    capture("code-task-dismissed")
    app.staticTexts["swift-link"].coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.5)).tap()
    XCTAssertTrue(title.waitForExistence(timeout: 5))
    XCTAssertFalse(comment.exists)
    capture("code-task-swiftui")
  }

  func testDMSansBubbleFitsAndGrowsWithTextSize() {
    let app = XCUIApplication()
    app.launchArguments = ["--dm-sans"]
    app.launch()
    let message = app.textViews["short-user-text"]
    let assistant = app.textViews["assistant-text"]
    XCTAssertTrue(assistant.waitForExistence(timeout: 10))
    let width = message.frame.width
    XCTAssertGreaterThan(width, 0)
    XCTAssertLessThan(width, assistant.frame.width)
    capture("dm-sans-standard-text")

    app.terminate()
    app.launchArguments.append("--large-text")
    app.launch()
    XCTAssertTrue(message.waitForExistence(timeout: 10))
    XCTAssertGreaterThan(message.frame.width, width)
    XCTAssertLessThan(message.frame.width, app.scrollViews["transcript"].frame.width)
    capture("dm-sans-large-text")
  }

  func testNativeSelectionAndReply() {
    let app = XCUIApplication()
    app.launch()
    let message = app.textViews["assistant-text"]
    XCTAssertTrue(message.waitForExistence(timeout: 10))
    let origin = message.coordinate(withNormalizedOffset: .zero)
    origin.withOffset(CGVector(dx: 52, dy: 10)).press(forDuration: 1)
    let reply = app.menuItems["Reply"]
    XCTAssertTrue(reply.waitForExistence(timeout: 5))
    XCTAssertTrue(app.menuItems["Copy"].exists)
    capture("native-word-selection")
    reply.tap()
    let quote = app.staticTexts["selected-quote"]
    XCTAssertTrue(quote.waitForExistence(timeout: 5))
    XCTAssertEqual(quote.label, "build")
    XCTAssertEqual(app.textFields["draft"].value as? String, "Keep this draft")
    capture("selected-reply-draft")

    // Repeating a long press on the same word can leave the edit menu hidden
    // while the handles remain active. Start this gesture from a fresh view.
    app.terminate()
    app.launch()
    XCTAssertTrue(message.waitForExistence(timeout: 10))
    origin.withOffset(CGVector(dx: 52, dy: 10)).press(forDuration: 1)
    XCTAssertTrue(reply.waitForExistence(timeout: 5))
    // iPhone 17 at standard text size. Hit the bottom of the native trailing handle,
    // below the first line, then extend the selection into the next paragraph.
    origin.withOffset(CGVector(dx: 67, dy: 25)).press(forDuration: 0.08,
      thenDragTo: origin.withOffset(CGVector(dx: 150, dy: 154)), withVelocity: .slow, thenHoldForDuration: 0.3)
    XCTAssertTrue(reply.waitForExistence(timeout: 5))
    capture("native-selection-after-drag")
    reply.tap()
    XCTAssertTrue(quote.waitForExistence(timeout: 5))
    XCTAssertTrue(quote.label.hasPrefix("build retries once"), quote.label)
    XCTAssertTrue(quote.label.contains("\n\nThe second"), quote.label)
    XCTAssertEqual(app.textFields["draft"].value as? String, "Keep this draft")
  }

  func testLinkCodeScrollAndWholeMessageMenu() {
    let app = XCUIApplication()
    app.launch()
    let link = app.textViews["linked-text"]
    XCTAssertTrue(link.waitForExistence(timeout: 10))
    link.coordinate(withNormalizedOffset: CGVector(dx: 0.44, dy: 0.25)).tap()
    XCTAssertTrue(app.staticTexts["Fixture link opened"].waitForExistence(timeout: 5))
    let code = app.textViews["code-text"]
    code.coordinate(withNormalizedOffset: CGVector(dx: 0.07, dy: 0.20)).press(forDuration: 1)
    let copy = app.menuItems["Copy"]
    XCTAssertTrue(copy.waitForExistence(timeout: 5))
    capture("native-code-selection")
    copy.tap()
    code.coordinate(withNormalizedOffset: CGVector(dx: 0.07, dy: 0.20)).press(forDuration: 1)
    // iOS exposes the overflow entries as buttons when it opens a vertical popover.
    let share = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label BEGINSWITH %@", "Share")).firstMatch
    for _ in 0..<3 where !share.exists {
      let forward = app.buttons["Forward"]
      if !forward.exists { break }
      forward.tap()
    }
    XCTAssertTrue(share.exists)
    capture("native-share-action")
    app.staticTexts["Main"].tap()
    app.scrollViews["transcript"].swipeUp()
    app.scrollViews["transcript"].swipeUp()
    XCTAssertTrue(app.staticTexts["End of fixture"].isHittable)
    XCTAssertEqual(app.textFields["draft"].value as? String, "Keep this draft")
    app.scrollViews["transcript"].swipeDown()
    app.scrollViews["transcript"].swipeDown()
    app.textViews["assistant-text"].coordinate(withNormalizedOffset: CGVector(dx: 0.55, dy: 1))
      .withOffset(CGVector(dx: 0, dy: 6)).press(forDuration: 1)
    XCTAssertTrue(app.descendants(matching: .any)["Reply to message"].firstMatch.waitForExistence(timeout: 5))
    capture("whole-message-menu")
  }
}
