import XCTest

@MainActor
final class VaultBrowserUITests: XCTestCase {
  func testBrowser() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8093"]
    app.launch()
    XCTAssertTrue(app.buttons["Notes options"].waitForExistence(timeout: 30))
    capture(app, "notes-files-dark")
    app.buttons["Travel, folder"].tap()
    XCTAssertTrue(app.buttons["Japan itinerary, note"].waitForExistence(timeout: 5))
    capture(app, "notes-tree-dark")
    app.buttons["Japan itinerary, note"].tap()
    XCTAssertTrue(element(app, "Edit Markdown").waitForExistence(timeout: 5))
    capture(app, "notes-reading-dark")
    element(app, "Edit Markdown").tap()
    let source = app.textViews["Markdown source"]
    XCTAssertTrue(source.waitForExistence(timeout: 5))
    XCTAssertTrue((source.value as? String ?? "").contains("[[Places to visit]]"))
    capture(app, "notes-editor-dark")
    source.tap()
    source.typeText(" ")
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["Bold"].isHittable)
    XCTAssertLessThan(app.keyboards.firstMatch.frame.minY - app.buttons["Bold"].frame.maxY, 24)
    capture(app, "notes-editor-keyboard")
    app.buttons["Bold"].tap()
    XCTAssertTrue((source.value as? String ?? "").contains("**text**"))
    element(app, "Read note").tap()
    XCTAssertTrue(app.staticTexts["Unsaved changes"].exists)
    element(app, "Edit Markdown").tap()
    XCTAssertTrue((source.value as? String ?? "").contains("**text**"))
    app.buttons["Save note"].tap()
    XCTAssertFalse(app.staticTexts["Unsaved changes"].exists)
    app.navigationBars.buttons["BackButton"].tap()

    app.buttons["Notes options"].tap()
    app.buttons["Storage & privacy"].tap()
    XCTAssertTrue(app.buttons["Close privacy details"].waitForExistence(timeout: 5))
    capture(app, "notes-storage-details")
    app.buttons["Close privacy details"].tap()

    let search = app.textFields["Search notes and files"]
    search.tap()
    search.typeText("Japan\n")
    XCTAssertTrue(app.buttons["Japan itinerary, note"].waitForExistence(timeout: 5))
    capture(app, "notes-search")
    app.terminate()
    app.launch()
    XCTAssertTrue(app.buttons["New note"].waitForExistence(timeout: 15))
    app.buttons["New note"].tap()
    let name = app.textFields["Note name"]
    XCTAssertTrue(name.waitForExistence(timeout: 5))
    name.tap()
    for character in "Visual test note" { name.typeText(String(character)) }
    XCTAssertEqual(name.value as? String, "Visual test note")
    app.buttons["Create note"].tap()
    XCTAssertTrue(app.buttons["Visual test note, note"].waitForExistence(timeout: 5))
    element(app, "Recent").tap()
    XCTAssertTrue(app.buttons["Visual test note, note"].exists)
    capture(app, "notes-recent")
    element(app, "Files").tap()
    element(app, "NP").tap()
    XCTAssertTrue(app.buttons["Light Mode"].waitForExistence(timeout: 5))
    capture(app, "notes-account-menu")
    app.buttons["Light Mode"].tap()
    capture(app, "notes-files-light")
    app.buttons["Travel, folder"].tap()
    app.buttons["Japan itinerary, note"].tap()
    capture(app, "notes-reading-light")
  }

  func testHeaderCollapses() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8093"]
    app.launch()
    XCTAssertTrue(app.buttons["Notes options"].waitForExistence(timeout: 30))
    let title = app.navigationBars.staticTexts["Notes"].firstMatch
    let largeHeight = title.frame.height
    capture(app, "notes-header-expanded")
    element(app, "Recent").tap()
    app.swipeUp()
    XCTAssertLessThan(title.frame.height, largeHeight)
    XCTAssertEqual(title.frame.midX, app.frame.midX, accuracy: 10)
    capture(app, "notes-header-collapsed")
  }

  private func element(_ app: XCUIApplication, _ label: String) -> XCUIElement {
    app.descendants(matching: .any).matching(identifier: label).firstMatch
  }
  private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
