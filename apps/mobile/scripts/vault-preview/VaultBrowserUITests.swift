import XCTest

@MainActor
final class VaultBrowserUITests: XCTestCase {
  func testContentSearch() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8093"]
    app.launch()
    let search = app.textFields["Search notes and files"]
    XCTAssertTrue(search.waitForExistence(timeout: 30))
    search.tap()
    search.typeText("Higashiyama\n")
    let result = app.buttons["Japan itinerary, note"]
    XCTAssertTrue(result.waitForExistence(timeout: 15), "Body-only matches should appear through the real SQLite index")
    capture(app, "notes-content-search")
    result.tap()
    XCTAssertTrue(element(app,"note-search-match").waitForExistence(timeout: 10))
    XCTAssertTrue(element(app,"note-search-match").isHittable)
    capture(app, "notes-search-passage")
    app.buttons["Browse files"].tap()
    let drawerSearch = app.textFields["Find a file"]
    XCTAssertTrue(drawerSearch.waitForExistence(timeout: 5))
    drawerSearch.tap()
    drawerSearch.typeText("bookshop")
    XCTAssertTrue(app.buttons["Japan itinerary, note"].waitForExistence(timeout: 10))
    capture(app, "notes-drawer-content-search")
    app.buttons["Japan itinerary, note"].tap()
    XCTAssertTrue(element(app,"note-search-match").waitForExistence(timeout: 10))
    XCTAssertTrue(element(app,"note-search-match").isHittable)
  }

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
    let privacyAction = app.sheets.buttons["Storage & privacy"]
    XCTAssertTrue(privacyAction.waitForExistence(timeout: 5))
    privacyAction.tap()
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
    app.buttons["Travel, folder"].tap()
    app.buttons["Japan itinerary, note"].tap()
    app.buttons["Browse files"].tap()
    app.buttons["Switch to light mode"].tap()
    XCTAssertTrue(app.buttons["Switch to dark mode"].waitForExistence(timeout: 5))
    app.buttons["Close file drawer"].tap()
    capture(app, "notes-reading-light")
    app.navigationBars.buttons["BackButton"].tap()
    capture(app, "notes-files-light")
  }

  func testFileDrawerAndUnsavedChanges() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8093"]
    app.launch()
    XCTAssertTrue(app.buttons["Browse files"].waitForExistence(timeout: 30))
    app.buttons["Browse files"].tap()
    XCTAssertTrue(app.buttons["Close file drawer"].waitForExistence(timeout: 5))
    let drawer = element(app, "file-drawer")
    XCTAssertGreaterThan(drawer.frame.minX, 30)
    XCTAssertEqual(drawer.frame.maxX, app.frame.maxX, accuracy: 2)
    capture(app, "notes-drawer-dark")
    drawer.buttons["Projects, folder"].tap()
    drawer.buttons["Lucidity, folder"].tap()
    drawer.buttons["Ideas, note"].tap()
    XCTAssertTrue(app.staticTexts["Ideas.md"].waitForExistence(timeout: 5))
    app.buttons["Browse files"].tap()
    XCTAssertTrue(drawer.buttons["Ideas, note"].waitForExistence(timeout: 5))
    XCTAssertTrue(drawer.buttons["Ideas, note"].isSelected)
    capture(app, "notes-drawer-current-file")
    let search = drawer.textFields["Find a file"]
    search.tap()
    search.typeText("Japan")
    drawer.buttons["Japan itinerary, note"].tap()
    XCTAssertTrue(app.staticTexts["Japan itinerary.md"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Close file drawer"].exists)
    app.buttons["Browse files"].tap()
    drawer.buttons["Switch to light mode"].tap()
    XCTAssertTrue(drawer.buttons["Switch to dark mode"].waitForExistence(timeout: 5))
    XCTAssertTrue(drawer.buttons["Japan itinerary, note"].waitForExistence(timeout: 5))
    XCTAssertTrue(drawer.buttons["Japan itinerary, note"].isSelected)
    capture(app, "notes-drawer-light")
    app.buttons["Dismiss file drawer"].tap()
    XCTAssertTrue(element(app, "Edit Markdown").waitForExistence(timeout: 5))

    element(app, "Edit Markdown").tap()
    let source = app.textViews["Markdown source"]
    source.tap()
    source.typeText(" keep this draft")
    app.buttons["Browse files"].tap()
    XCTAssertTrue(drawer.buttons["Places to visit, note"].waitForExistence(timeout: 5))
    drawer.buttons["Places to visit, note"].tap()
    XCTAssertTrue(app.alerts["Keep your changes?"].waitForExistence(timeout: 5))
    app.alerts.buttons["Keep editing"].tap()
    XCTAssertTrue(source.waitForExistence(timeout: 5))
    XCTAssertTrue((source.value as? String ?? "").contains("keep this draft"))
    app.buttons["Browse files"].tap()
    drawer.buttons["Places to visit, note"].tap()
    XCTAssertTrue(app.alerts["Keep your changes?"].waitForExistence(timeout: 5))
    app.alerts.buttons["Discard"].tap()
    XCTAssertTrue(app.staticTexts["Places to visit.md"].waitForExistence(timeout: 5))
    app.navigationBars.buttons["BackButton"].tap()
    XCTAssertTrue(app.buttons["Notes options"].waitForExistence(timeout: 5))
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

  func testCompactDocumentChrome() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8093"]
    app.launch()
    XCTAssertTrue(app.buttons["Browse files"].waitForExistence(timeout: 30))
    app.buttons["Travel, folder"].tap()
    app.buttons["Japan itinerary, note"].tap()
    let title = element(app, "note-header-title")
    XCTAssertTrue(title.waitForExistence(timeout: 5))
    XCTAssertEqual(title.label, "Japan itinerary")
    XCTAssertFalse(app.buttons["Switch to light mode"].exists)
    XCTAssertLessThanOrEqual(element(app, "note-controls").frame.height, 60)
    let footer = element(app, "note-footer")
    let viewport = element(app, "note-reading-content")
    let controls = element(app, "note-controls")
    XCTAssertEqual(controls.frame.maxX, app.frame.maxX - 20, accuracy: 2)
    XCTAssertEqual(controls.frame.maxY, footer.frame.minY - 12, accuracy: 2)
    XCTAssertLessThan(viewport.frame.minY, app.navigationBars.firstMatch.frame.maxY + 8)
    XCTAssertEqual(viewport.frame.maxY, app.frame.maxY, accuracy: 2)
    XCTAssertEqual(footer.frame.maxY, app.frame.maxY, accuracy: 2)
    XCTAssertEqual(element(app, "note-footer-folder").label, "Travel")
    XCTAssertLessThan(element(app, "note-footer-filename").frame.maxY, app.frame.maxY - 18)
    XCTAssertGreaterThan(element(app, "note-footer-filename").frame.maxY, app.frame.maxY - 50)
    capture(app, "notes-compact-reading-dark")
    viewport.swipeUp()
    XCTAssertLessThan(app.staticTexts["Return after sunset."].firstMatch.frame.maxY, controls.frame.minY)
    capture(app, "notes-footer-end-clearance-dark")

    app.buttons["Browse files"].tap()
    let drawer = element(app, "file-drawer")
    drawer.buttons["Switch to light mode"].tap()
    drawer.buttons["Close file drawer"].tap()
    capture(app, "notes-compact-reading-light")
    app.buttons["Browse files"].tap()
    let longTitle = "A very long travel plan with reservations and places for a relaxed autumn holiday in Japan"
    drawer.buttons[longTitle + ", note"].tap()
    XCTAssertTrue(element(app, "note-footer-filename").waitForExistence(timeout: 5))
    XCTAssertEqual(element(app, "note-footer-filename").label, longTitle + ".md")
    XCTAssertLessThanOrEqual(element(app, "note-header-title").frame.width, app.frame.width - 130)
    XCTAssertLessThan(element(app, "note-footer-filename").frame.maxY, app.frame.maxY - 18)
    XCTAssertGreaterThan(element(app, "note-footer-filename").frame.height, 20)
    capture(app, "notes-long-title-light")
  }

  func testDeleteNote() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8093"]
    app.launch()
    XCTAssertTrue(app.buttons["Notes options"].waitForExistence(timeout: 30))
    app.buttons["Travel, folder"].tap()
    let note = app.buttons["Japan itinerary, note"]
    note.press(forDuration: 1)
    XCTAssertTrue(app.alerts.buttons["Export a copy"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.alerts.buttons["Delete"].exists)
    capture(app, "notes-file-actions")
    app.alerts.buttons["Cancel"].tap()
    XCTAssertTrue(note.exists)
    note.press(forDuration: 1)
    app.alerts.buttons["Delete"].tap()
    XCTAssertTrue(app.alerts["Delete note?"].waitForExistence(timeout: 5))
    capture(app, "notes-delete-confirmation")
    app.alerts.buttons["Cancel"].tap()
    XCTAssertTrue(note.exists)
    note.press(forDuration: 1)
    app.alerts.buttons["Delete"].tap()
    XCTAssertTrue(app.alerts["Delete note?"].waitForExistence(timeout: 5))
    app.alerts.buttons["Delete"].tap()
    XCTAssertTrue(note.waitForNonExistence(timeout: 5))
    XCTAssertTrue(app.buttons["Travel, folder"].exists)
    XCTAssertTrue(app.buttons["Boarding pass.pdf, document"].exists)
    app.buttons["Browse files"].tap()
    let drawer = element(app, "file-drawer")
    drawer.buttons["Travel, folder"].tap()
    drawer.buttons["Places to visit, note"].press(forDuration: 1)
    app.alerts.buttons["Delete"].tap()
    XCTAssertTrue(app.alerts["Delete note?"].waitForExistence(timeout: 5))
    app.alerts.buttons["Delete"].tap()
    XCTAssertTrue(app.buttons["Places to visit, note"].waitForNonExistence(timeout: 5))
    XCTAssertTrue(app.buttons["Boarding pass.pdf, document"].exists)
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

final class JournalVaultUITests: XCTestCase {
  func testMigrationCaptureCorrectionAndDiskFailure() {
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app")
    app.launchArguments = ["-RCT_jsLocation", "localhost:8094"]
    app.launch()
    let move = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Move Journal to iCloud")).firstMatch
    XCTAssertTrue(move.waitForExistence(timeout: 45))
    move.tap()
    let mic = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Start talking")).firstMatch
    XCTAssertTrue(mic.waitForExistence(timeout: 15))
    let enabled = NSPredicate(format: "enabled == true")
    expectation(for: enabled, evaluatedWith: mic)
    waitForExpectations(timeout: 20)
    capture(app, "journal-private-timeline")
    mic.tap()
    app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Stop")).firstMatch.tap()
    let words = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Synthetic Kyoto capture saved")).firstMatch
    XCTAssertTrue(words.waitForExistence(timeout: 15))
    words.press(forDuration: 1.0)
    app.buttons["Fix the words"].tap()
    let editor = app.textViews.firstMatch
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    editor.tap()
    editor.typeText("\nCorrected privately in the vault.")
    app.buttons["Save"].tap()
    let corrected = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Corrected privately in the vault.")).firstMatch
    XCTAssertTrue(corrected.waitForExistence(timeout: 10))
    capture(app, "journal-private-correction")
    app.buttons["Fail next save"].tap()
    mic.tap()
    app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Stop")).firstMatch.tap()
    let retry = app.buttons["Retry saving"]
    XCTAssertTrue(retry.waitForExistence(timeout: 10))
    capture(app, "journal-unsaved-capture-retry")
    retry.tap()
    XCTAssertTrue(retry.waitForNonExistence(timeout: 10))
  }
  private func capture(_ app: XCUIApplication, _ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
