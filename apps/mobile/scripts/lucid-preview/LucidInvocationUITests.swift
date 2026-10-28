import XCTest

@MainActor
final class LucidInvocationUITests: XCTestCase {
  override func setUpWithError() throws { continueAfterFailure = false }
  private func launch() -> XCUIApplication {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "127.0.0.1:4231"]
    app.launch()
    XCTAssertTrue(app.buttons["Chat queued"].waitForExistence(timeout: 60), app.debugDescription)
    return app
  }
  private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name; attachment.lifetime = .keepAlways; add(attachment)
  }
  private func text(_ app: XCUIApplication, _ contains: String) -> XCUIElement {
    app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", contains)).firstMatch
  }
  func testPrivateReplyPreviewAndShare() {
    let app = launch()
    for kind in ["message", "comment"] {
      let menu = app.buttons["Private \(kind) reply"]
      for _ in 0..<5 { if menu.isHittable { break }; app.swipeDown() }
      menu.tap()
      let open = app.buttons["View private reply"]
      for _ in 0..<7 { if open.isHittable { break }; app.swipeUp() }
      XCTAssertTrue(open.waitForExistence(timeout: 10), app.debugDescription)
      XCTAssertFalse(text(app, "Private note:").exists)
      open.tap()
      XCTAssertTrue(text(app, "Private note:").waitForExistence(timeout: 10), app.debugDescription)
      capture(app, "private-\(kind)-reply")
      let destination = kind == "message" ? "conversation" : "task comments"
      app.buttons["Share to \(destination)"].tap()
      XCTAssertTrue(text(app, "Everyone with access will see").exists)
      capture(app, "private-\(kind)-preview")
      app.buttons["Cancel"].tap()
      XCTAssertFalse(app.buttons["Post to \(destination)"].exists)
      app.buttons["Share to \(destination)"].tap()
      let field = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.firstMatch
      field.tap()
      field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: String(describing: field.value).count))
      field.typeText("The checklist is ready.")
      // Dismiss the keyboard by dragging the form; leave the reviewed text intact.
      app.swipeDown()
      let post = app.buttons["Post to \(destination)"]
      for _ in 0..<5 { if post.isHittable { break }; app.swipeUp() }
      post.tap()
      XCTAssertTrue(text(app, "Could not share.").waitForExistence(timeout: 10), app.debugDescription)
      XCTAssertEqual(String(describing: field.value), "The checklist is ready.")
      capture(app, "private-\(kind)-retry")
      post.tap()
      XCTAssertTrue(text(app, "A copy has been shared").waitForExistence(timeout: 10), app.debugDescription)
      XCTAssertTrue(text(app, "Private note:").exists)
      capture(app, "private-\(kind)-shared")
      app.navigationBars.buttons.firstMatch.tap()
      if kind == "message" {
        XCTAssertTrue(text(app, "The checklist is ready.").waitForExistence(timeout: 10))
        XCTAssertFalse(text(app, "Private note:").exists)
        app.navigationBars.buttons.firstMatch.tap()
      }
    }
  }
  func testChatStopAndReplyLinks() {
    let app = launch()
    app.buttons["Chat queued"].tap()
    XCTAssertTrue(app.buttons["Cancel Lucid request"].waitForExistence(timeout: 10), app.debugDescription)
    XCTAssertTrue(text(app, "Starts when your computer connects.").exists)
    capture(app, "chat-queued")
    app.buttons["Cancel Lucid request"].tap()
    XCTAssertTrue(text(app, "Lucid stopped").waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Cancel Lucid request"].exists)
    capture(app, "chat-stopped")
    app.navigationBars.buttons.firstMatch.tap()
    app.buttons["Chat completed"].tap()
    XCTAssertTrue(text(app, "Requested by you").waitForExistence(timeout: 10))
    app.buttons["View request"].tap()
    XCTAssertTrue(app.buttons["View Lucid reply"].waitForExistence(timeout: 10))
    capture(app, "chat-linked-request")
    app.buttons["View Lucid reply"].tap()
    capture(app, "chat-linked-reply")
  }
  func testCommentActivityPresentation() {
    let app = launch()
    for appearance in 1...2 {
      for _ in 0..<5 { if app.buttons["Appearance"].isHittable { break }; app.swipeDown() }
      app.buttons["Appearance"].tap()
      app.buttons["Activity queued"].tap()
      let cancel = app.buttons["Cancel Lucid request"]
      for _ in 0..<8 { if cancel.isHittable { break }; app.swipeUp() }
      XCTAssertTrue(cancel.isHittable, app.debugDescription)
      XCTAssertTrue(text(app, "Starts when your computer connects.").exists)
      capture(app, "comment-activity-waiting-\(appearance)")
      cancel.tap()
      XCTAssertTrue(text(app, "Lucid stopped").waitForExistence(timeout: 10))
      app.buttons["Close task"].tap()
      app.buttons["Activity completed"].tap()
      let request = app.buttons["View request"]
      for _ in 0..<8 { if request.isHittable { break }; app.swipeUp() }
      XCTAssertTrue(request.isHittable, app.debugDescription)
      XCTAssertTrue(text(app, "Requested by you").exists)
      XCTAssertTrue(text(app, "The reminder editor is ready").exists)
      capture(app, "comment-activity-reply-\(appearance)")
      request.tap()
      XCTAssertTrue(app.buttons["View Lucid reply"].waitForExistence(timeout: 10))
      app.buttons["View Lucid reply"].tap()
      XCTAssertTrue(text(app, "Requested by you").waitForExistence(timeout: 10))
      capture(app, "comment-focused-reply-\(appearance)")
      app.buttons["Close task"].tap()
    }
  }
  func testCommentStopAndComposer() {
    let app = launch()
    app.buttons["Comment running"].tap()
    XCTAssertTrue(app.buttons["Stop Lucid"].waitForExistence(timeout: 20), app.debugDescription)
    capture(app, "comment-running")
    app.buttons["Stop Lucid"].tap()
    XCTAssertTrue(text(app, "Lucid stopped").waitForExistence(timeout: 10))
    app.buttons["Reply"].tap()
    let field = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 10), app.debugDescription)
    field.tap(); field.typeText("@lu")
    let suggestion = app.buttons["Lucid · assistant · @lucid"]
    XCTAssertTrue(suggestion.waitForExistence(timeout: 10), app.debugDescription)
    capture(app, "comment-suggestion")
    suggestion.tap()
    XCTAssertTrue(String(describing: field.value).contains("@lucid"))
    capture(app, "comment-completed-mention")
  }
  func testOlderRequestAndOtherInvoker() {
    let app = launch()
    for _ in 0..<3 { if app.buttons["Older request link"].isHittable { break }; app.swipeUp() }
    app.buttons["Older request link"].tap()
    XCTAssertTrue(app.buttons["View request"].waitForExistence(timeout: 10))
    app.buttons["View request"].tap()
    XCTAssertTrue(app.buttons["View Lucid reply"].waitForExistence(timeout: 10), app.debugDescription)
    capture(app, "chat-older-request")
    app.navigationBars.buttons.firstMatch.tap()
    for _ in 0..<3 { if app.buttons["Other person's request"].isHittable { break }; app.swipeUp() }
    app.buttons["Other person's request"].tap()
    XCTAssertTrue(text(app, "Requested by @ankit").waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Stop Lucid"].exists)
    capture(app, "chat-other-invoker")
  }
  func testBothAppearances() {
    let app = launch()
    for index in 1...2 {
      app.buttons["Appearance"].tap()
      app.buttons["Chat completed"].tap()
      XCTAssertTrue(text(app, "Requested by you").waitForExistence(timeout: 10))
      capture(app, "chat-appearance-\(index)")
      app.navigationBars.buttons.firstMatch.tap()
      app.buttons["Comment completed"].tap()
      XCTAssertTrue(app.buttons["View Lucid reply"].waitForExistence(timeout: 15))
      app.buttons["View Lucid reply"].tap()
      XCTAssertTrue(text(app, "Requested by you").waitForExistence(timeout: 10))
      capture(app, "comment-appearance-\(index)")
      app.buttons["Close task"].tap()
    }
  }
  func testMessageComposerSubmission() {
    let app = launch()
    app.buttons["Chat queued"].tap()
    let field = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    field.tap(); field.typeText("@lu")
    let suggestion = app.buttons["Lucid · assistant · @lucid"]
    XCTAssertTrue(suggestion.waitForExistence(timeout: 10))
    suggestion.tap(); field.typeText(" summarize this")
    app.buttons["Send message"].tap()
    XCTAssertTrue(text(app, "summarize this").waitForExistence(timeout: 10), app.debugDescription)
    XCTAssertTrue(app.buttons["Cancel Lucid request"].exists)
    capture(app, "chat-new-request")
  }
  func testChatStatusHierarchy() {
    let app = launch()
    let sourceId = "01900000-0000-7000-8000-000000000500"
    for appearance in 1...2 {
      for _ in 0..<5 { if app.buttons["Appearance"].isHittable { break }; app.swipeDown() }
      app.buttons["Appearance"].tap()
      for status in ["queued", "running", "completed", "failed", "invalidated"] {
        let scenario = app.buttons["Chat \(status)"]
        for _ in 0..<5 { if scenario.isHittable { break }; app.swipeUp() }
        scenario.tap()
        let message = app.otherElements["message-content-\(sourceId)"]
        let state = app.otherElements["lucid-status-\(sourceId)"]
        XCTAssertTrue(state.waitForExistence(timeout: 10), app.debugDescription)
        XCTAssertGreaterThanOrEqual(state.frame.minY, message.frame.maxY,
          "Lucid's state must be outside and below the message")
        if status == "completed" {
          XCTAssertTrue(text(app, "Requested by you").exists)
          XCTAssertTrue(text(app, "Before placing the order").exists)
          capture(app, "chat-hierarchy-completed-initial-\(appearance)")
          for _ in 0..<5 { if app.buttons["View request"].isHittable { break }; app.swipeUp() }
          XCTAssertTrue(app.buttons["View request"].isHittable)
        } else if status == "queued" {
          XCTAssertTrue(text(app, "Lucid is waiting").exists)
          XCTAssertTrue(text(app, "Starts when your computer connects.").exists)
          XCTAssertTrue(app.buttons["Cancel Lucid request"].isHittable)
        }
        capture(app, "chat-hierarchy-\(status)-\(appearance)")
        if status == "queued" {
          let field = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.firstMatch
          field.tap(); field.typeText("Thanks")
          XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
          capture(app, "chat-hierarchy-keyboard-\(appearance)")
        }
        app.navigationBars.buttons.firstMatch.tap()
      }
    }
  }
  func testMessageKeyboardGap() {
    let app = launch()
    for index in 1...2 {
      app.buttons["Appearance"].tap()
      app.buttons["Chat queued"].tap()
      let field = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.firstMatch
      XCTAssertTrue(field.waitForExistence(timeout: 10))
      field.tap(); field.typeText("@lucid are you here")
      let keyboard = app.keyboards.firstMatch
      XCTAssertTrue(keyboard.waitForExistence(timeout: 10))
      let send = app.buttons["Send message"]
      XCTAssertTrue(send.isHittable)
      let gap = keyboard.frame.minY - send.frame.maxY
      capture(app, "chat-keyboard-\(index)")
      XCTAssertGreaterThanOrEqual(gap, 0, "Send overlaps the keyboard")
      // iOS excludes the prediction strip from Keyboard.frame. Allow that strip
      // plus the composer's padding, but never an additional navigation header.
      XCTAssertLessThanOrEqual(gap, UIDevice.current.userInterfaceIdiom == .pad ? 76 : 64, "Composer is floating \(gap) points above the keyboard")
      send.tap()
      XCTAssertTrue(text(app, "@lucid are you here").waitForExistence(timeout: 10))
      XCTAssertFalse(String(describing: field.value).contains("@lucid"))
      app.navigationBars.buttons.firstMatch.tap()
    }
  }
  func testMessageKeyboardDismissAndResumeOnIPad() throws {
    try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Exercises the iPad system keyboard's down arrow")
    let app = launch()
    defer { XCUIDevice.shared.orientation = .portrait }
    for orientation in [UIDeviceOrientation.portrait, .landscapeLeft] {
      XCUIDevice.shared.orientation = orientation
      for appearance in 1...2 {
        app.buttons["Appearance"].tap()
        app.buttons["Chat queued"].tap()
        let field = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap(); field.typeText("Draft to keep")
        let hide = app.buttons["Hide keyboard"]
        XCTAssertTrue(hide.waitForExistence(timeout: 10))
        capture(app, "message-keyboard-\(orientation.rawValue)-\(appearance)")
        hide.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 10))
        XCTAssertEqual(field.value as? String, "Draft to keep")
        capture(app, "message-dismissed-\(orientation.rawValue)-\(appearance)")
        field.tap()
        XCTAssertTrue(hide.waitForExistence(timeout: 10))
        field.typeText(" and finish")
        let continued = field.value as? String ?? ""
        // Tapping to resume may place the caret before the preserved draft.
        XCTAssertTrue(continued.contains("Draft to keep"))
        XCTAssertTrue(continued.contains(" and finish"))
        app.buttons["Send message"].tap()
        XCTAssertTrue(text(app, continued.trimmingCharacters(in: .whitespacesAndNewlines)).waitForExistence(timeout: 10))
        XCTAssertFalse(String(describing: field.value).contains("Draft to keep"))
        app.navigationBars.buttons.firstMatch.tap()
      }
    }
  }
  func testMessageDragDismissal() {
    let app = launch()
    app.buttons["Chat queued"].tap()
    let field = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    field.tap(); field.typeText("Keep this draft")
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
    let origin = app.coordinate(withNormalizedOffset: .zero)
    let start = origin.withOffset(CGVector(dx: app.frame.width / 2, dy: field.frame.minY - 80))
    let end = origin.withOffset(CGVector(dx: app.frame.width / 2, dy: app.frame.maxY - 80))
    start.press(forDuration: 0.05, thenDragTo: end)
    XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, "Keep this draft")
    capture(app, "message-drag-dismissed")
    field.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
  }
  func testLinkedMessageReply() {
    let app = launch()
    app.buttons["Chat queued"].tap()
    let source = text(app, "@lucid summarize the measurements")
    XCTAssertTrue(source.waitForExistence(timeout: 15), app.debugDescription)
    source.press(forDuration: 1)
    app.buttons["Reply"].tap()
    XCTAssertTrue(text(app, "Replying to").waitForExistence(timeout: 10), app.debugDescription)
    let field = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.firstMatch
    field.tap(); field.typeText("Confirmed")
    app.buttons["Send message"].tap()
    XCTAssertTrue(app.buttons["View replied message"].waitForExistence(timeout: 15), app.debugDescription)
    XCTAssertFalse(app.buttons["Cancel reply"].exists)
    capture(app, "chat-linked-human-reply")
  }
  func testPrivateFollowupSaveCancelAndSource() {
    let app = launch()
    for appearance in 1...2 {
      for _ in 0..<5 { if app.buttons["Private reminder request"].isHittable { break }; app.swipeDown() }
      app.buttons["Private reminder request"].tap()
      XCTAssertTrue(app.buttons["Private follow-up"].waitForExistence(timeout: 15), app.debugDescription)
      XCTAssertFalse(app.buttons["View Lucid reply"].exists)
      app.buttons["Private follow-up"].tap()
      XCTAssertTrue(text(app, "Choose an exact time").waitForExistence(timeout: 15), app.debugDescription)
      capture(app, "followup-details-\(appearance)")
      for _ in 0..<8 { if app.buttons["Time: 14:30"].isHittable { break }; app.swipeUp() }
      app.buttons["Time: 14:30"].tap()
      for _ in 0..<4 { if app.buttons["Use selected time"].isHittable { break }; app.swipeUp() }
      app.buttons["Use selected time"].tap()
      for _ in 0..<10 { if app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Condition")).firstMatch.isHittable { break }; app.swipeUp() }
      app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Condition")).firstMatch.tap()
      app.buttons["If Ankit has not replied"].tap()
      for _ in 0..<8 { if app.buttons["Save reminder"].isHittable { break }; app.swipeUp() }
      app.buttons["Save reminder"].tap()
      for _ in 0..<10 { if text(app, "Scheduled privately").isHittable { break }; app.swipeDown() }
      XCTAssertTrue(text(app, "Scheduled privately").exists, app.debugDescription)
      capture(app, "followup-scheduled-\(appearance)")
      app.buttons["Open source"].tap()
      XCTAssertTrue(text(app, "Confirm the north wall measurement").waitForExistence(timeout: 15), app.debugDescription)
      XCTAssertTrue(app.buttons["Latest messages"].exists)
      app.navigationBars.buttons.firstMatch.tap()
      for _ in 0..<10 { if app.buttons["Cancel reminder"].isHittable { break }; app.swipeUp() }
      app.buttons["Cancel reminder"].tap()
      for _ in 0..<10 { if text(app, "Cancelled by you").isHittable { break }; app.swipeDown() }
      XCTAssertTrue(text(app, "Cancelled by you").exists, app.debugDescription)
      capture(app, "followup-cancelled-\(appearance)")
      app.navigationBars.buttons.firstMatch.tap()
      app.navigationBars.buttons.firstMatch.tap()
      for _ in 0..<5 { if app.buttons["Appearance"].isHittable { break }; app.swipeDown() }
      app.buttons["Appearance"].tap()
    }
  }
  func testPrivateFollowupFailedSavePreservesEdits() {
    let app = launch()
    for _ in 0..<5 { if app.buttons["Reminder save failure"].isHittable { break }; app.swipeDown() }
    app.buttons["Reminder save failure"].tap()
    app.buttons["Private follow-up"].tap()
    let field = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 15), app.debugDescription)
    field.tap(); field.typeText(" before ordering")
    let list = app.collectionViews.firstMatch
    if list.exists { list.swipeUp() } else {
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.4)).press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.15)))
    }
    for _ in 0..<10 { if app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Condition")).firstMatch.isHittable { break }; app.swipeUp() }
    app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Condition")).firstMatch.tap()
    app.buttons["Always"].tap()
    for _ in 0..<8 { if app.buttons["Save reminder"].isHittable { break }; app.swipeUp() }
    app.buttons["Save reminder"].tap()
    for _ in 0..<10 { if text(app, "Your edits are kept").isHittable { break }; app.swipeDown() }
    XCTAssertTrue(text(app, "Your edits are kept").exists, app.debugDescription)
    XCTAssertTrue(String(describing: field.value).contains("before ordering"), app.debugDescription)
    capture(app, "followup-save-error")
    for _ in 0..<10 { if app.buttons["Save reminder"].isHittable { break }; app.swipeUp() }
    app.buttons["Save reminder"].tap()
    for _ in 0..<10 { if text(app, "Scheduled privately").isHittable { break }; app.swipeDown() }
    XCTAssertTrue(text(app, "Scheduled privately").exists, app.debugDescription)
    app.navigationBars.buttons.firstMatch.tap(); app.buttons["Private follow-up"].tap()
    XCTAssertTrue(String(describing: field.value).contains("before ordering"), app.debugDescription)
    capture(app, "followup-saved-edit")
  }
  func testSavedFollowupNotificationResponse() {
    let app = launch()
    for title in ["Saved reminder tap", "Unavailable reminder tap", "Other account reminder tap"] {
      for _ in 0..<6 { if app.buttons[title].isHittable { break }; app.swipeUp() }
      app.buttons[title].tap()
      if title == "Saved reminder tap" {
        XCTAssertTrue(text(app, "Confirm the north wall measurement").waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertTrue(app.buttons["Latest messages"].exists)
        capture(app, "followup-saved-notification-source")
        app.navigationBars.buttons.firstMatch.tap()
      } else if title == "Unavailable reminder tap" {
        XCTAssertTrue(text(app, "The source changed or is no longer available").waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertFalse(app.buttons["Open source"].exists)
        capture(app, "followup-saved-notification-unavailable")
        app.navigationBars.buttons.firstMatch.tap()
      } else {
        XCTAssertTrue(app.alerts["Reminder unavailable"].waitForExistence(timeout: 15), app.debugDescription)
        app.alerts.buttons["OK"].tap()
        XCTAssertFalse(app.buttons["Latest messages"].exists)
      }
      app.navigationBars.buttons.firstMatch.tap()
    }
  }
  func testRepositoryConsentChangeStopAndWorktree() {
    let app = launch()
    for appearance in 1...2 {
      app.buttons["Repository request"].tap()
      XCTAssertTrue(app.buttons["Repository and worktree"].waitForExistence(timeout: 15), app.debugDescription)
      app.buttons["Repository and worktree"].tap()
      XCTAssertTrue(app.buttons["Stop Lucid"].waitForExistence(timeout: 15), app.debugDescription)
      for _ in 0..<8 { if app.buttons["Allow repository routing"].isHittable { break }; app.swipeUp() }
      capture(app, "repository-consent-\(appearance)")
      app.buttons["Allow repository routing"].tap()
      for _ in 0..<8 { if app.buttons["Turn off repository routing"].isHittable { break }; app.swipeUp() }
      XCTAssertTrue(app.buttons["Turn off repository routing"].exists, app.debugDescription)
      app.buttons["Turn off repository routing"].tap()
      XCTAssertTrue(app.buttons["Allow repository routing"].waitForExistence(timeout: 15))
      for _ in 0..<8 { if app.buttons["Synthetic documentation"].isHittable { break }; app.swipeDown() }
      app.buttons["Synthetic documentation"].tap()
      for _ in 0..<8 { if app.buttons["Stop Lucid"].isHittable { break }; app.swipeDown() }
      XCTAssertTrue(text(app, "Previous destination").waitForExistence(timeout: 15), app.debugDescription)
      app.buttons["Stop Lucid"].tap()
      XCTAssertTrue(text(app, "Stopped.").waitForExistence(timeout: 15), app.debugDescription)
      XCTAssertFalse(app.buttons["Stop Lucid"].exists)
      let link = "Use Synthetic documentation for this conversation"
      let forgetLink = "Forget Linked: Synthetic documentation for this conversation"
      let forgetLearned = "Forget Learned from your choice: Synthetic documentation for this conversation"
      for _ in 0..<8 { if app.buttons[link].isHittable { break }; app.swipeUp() }
      app.buttons[link].tap()
      XCTAssertTrue(app.buttons[forgetLink].waitForExistence(timeout: 15), app.debugDescription)
      capture(app, "repository-saved-choices-\(appearance)")
      app.buttons[forgetLink].tap()
      XCTAssertTrue(app.buttons[link].waitForExistence(timeout: 15))
      app.buttons[forgetLearned].tap()
      XCTAssertTrue(text(app, "No saved choices").waitForExistence(timeout: 15), app.debugDescription)
      for _ in 0..<8 { if text(app, "Stopped.").isHittable { break }; app.swipeDown() }
      XCTAssertTrue(text(app, "Previous destination").exists, app.debugDescription)
      XCTAssertFalse(app.buttons["Stop Lucid"].exists)
      capture(app, "repository-stopped-\(appearance)")
      let worktree = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Synthetic documentation")).firstMatch
      XCTAssertTrue(worktree.exists, app.debugDescription); worktree.tap()
      XCTAssertTrue(text(app, "Saved Code worktree").waitForExistence(timeout: 15), app.debugDescription)
      for _ in 0..<3 { app.navigationBars.buttons.firstMatch.tap() }
      for _ in 0..<4 { if app.buttons["Appearance"].isHittable { break }; app.swipeDown() }
      app.buttons["Appearance"].tap()
    }
  }
}
