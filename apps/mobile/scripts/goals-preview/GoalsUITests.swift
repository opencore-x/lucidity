import XCTest

@MainActor
final class GoalsUITests: XCTestCase {
  override func setUpWithError() throws { continueAfterFailure = false }
  func testGoalCardEditEvidenceAndCreation() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8107"]
    app.launch()
    XCTAssertTrue(app.buttons["See progress"].waitForExistence(timeout: 60))
    capture(app, "goals-dark")
    app.buttons["Change theme"].tap()
    capture(app, "goals-light")
    let initial = app.staticTexts["Launch Lucidity\nin October."]
    XCTAssertTrue(initial.exists)
    let originalHeight = app.otherElements["goal-card-glance"].firstMatch.frame.height
    app.buttons["Flip to edit goal"].tap()
    let title = app.descendants(matching: .any).matching(identifier: "goal-title").firstMatch
    XCTAssertTrue(title.waitForExistence(timeout: 8))
    title.tap()
    title.typeText(" Ready")
    let draft = title.value as! String
    capture(app, "goals-keyboard")
    if app.keyboards.buttons["Done"].exists { app.keyboards.buttons["Done"].tap() }
    app.buttons["Flip to goal progress"].tap()
    XCTAssertTrue(app.buttons["See progress"].waitForExistence(timeout: 8))
    XCTAssertTrue(initial.exists, "Flipping does not save")
    XCTAssertEqual(app.otherElements["goal-card-glance"].firstMatch.frame.height, originalHeight, accuracy: 2)
    app.buttons["Flip to edit goal"].tap()
    XCTAssertTrue(title.waitForExistence(timeout: 8))
    XCTAssertEqual(title.value as? String, draft, "The draft survives both flips")
    capture(app, "goals-editor")
    app.buttons["Save changes"].tap()
    XCTAssertTrue(app.buttons["See progress"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts[draft.trimmingCharacters(in: .whitespacesAndNewlines)].exists)
    app.buttons["See progress"].tap()
    XCTAssertTrue(app.buttons["Discuss with Lucid"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Fix sign-in"].firstMatch.exists)
    capture(app, "goals-evidence")
    app.buttons["Context"].tap()
    XCTAssertTrue(app.buttons["Remove link"].waitForExistence(timeout: 10))
    capture(app, "goals-links")
    app.navigationBars.buttons.element(boundBy: 0).tap()
    XCTAssertTrue(app.buttons["New goal"].waitForExistence(timeout: 10))
    let proposed = expectation(description: "Create synthetic draft proposal")
    var request = URLRequest(url: URL(string: "http://127.0.0.1:3127/__preview/propose")!)
    request.httpMethod = "POST"
    URLSession.shared.dataTask(with: request) { _, _, _ in proposed.fulfill() }.resume()
    wait(for: [proposed], timeout: 10)
    app.terminate(); app.launch()
    XCTAssertTrue(app.buttons["Review action"].waitForExistence(timeout: 30))
    app.buttons["Review action"].tap()
    XCTAssertTrue(app.buttons["Approve draft"].waitForExistence(timeout: 10))
    capture(app, "goals-permission")
    app.buttons["Approve draft"].tap()
    XCTAssertTrue(app.buttons["Stop this draft"].waitForExistence(timeout: 10))
    capture(app, "goals-approved")
    app.buttons["Stop this draft"].tap()
    XCTAssertTrue(app.staticTexts["Declined or stopped. No further work will run for this proposal."].waitForExistence(timeout: 10))
    app.navigationBars.buttons.element(boundBy: 0).tap()
    app.buttons["New goal"].tap()
    XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "goal-title").firstMatch.waitForExistence(timeout: 10))
    app.descendants(matching: .any).matching(identifier: "goal-title").firstMatch.tap()
    app.descendants(matching: .any).matching(identifier: "goal-title").firstMatch.typeText("Read six books this year")
    if app.keyboards.buttons["Done"].exists { app.keyboards.buttons["Done"].tap() }
    app.buttons["Year"].tap()
    let create = app.buttons["Create goal"]
    for _ in 0..<4 { if create.isHittable { break }; app.swipeUp() }
    XCTAssertTrue(create.isEnabled)
    capture(app, "goals-create")
    create.tap()
    XCTAssertTrue(app.buttons["Context"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["Read six books this year"].exists)
  }
  private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name; attachment.lifetime = .keepAlways; add(attachment)
  }
  func testLargeTextKeepsGoalActionsReachable() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8107"]
    app.launch()
    XCTAssertTrue(app.buttons["See progress"].waitForExistence(timeout: 45))
    XCTAssertTrue(app.buttons["See progress"].isHittable)
    XCTAssertTrue(app.buttons["Flip to edit goal"].isHittable)
    capture(app, "goals-large-text")
    app.buttons["Flip to edit goal"].tap()
    XCTAssertTrue(app.descendants(matching: .any).matching(identifier: "goal-title").firstMatch.waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Save changes"].isHittable)
    XCTAssertTrue(app.buttons["Flip to goal progress"].isHittable)
    capture(app, "goals-large-editor")
  }
}
