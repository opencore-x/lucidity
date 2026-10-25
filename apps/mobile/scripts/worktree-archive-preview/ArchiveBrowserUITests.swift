import XCTest

@MainActor
final class ArchiveBrowserUITests: XCTestCase {
  private func capture(_ app: XCUIApplication, _ name: String) {
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = name; shot.lifetime = .keepAlways; add(shot)
  }
  func testBrowseSearchAndRestore() {
    continueAfterFailure = false
    let app = XCUIApplication(bundleIdentifier: "com.lucidity.app.dev")
    app.activate()
    // This guard prevents the test from restoring anything outside the synthetic preview.
    XCTAssertTrue(app.staticTexts["60 worktrees · Newest activity first"].waitForExistence(timeout: 30))
    capture(app, "archive-browser-dark")
    let restoreButtons = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Restore "))
    XCTAssertGreaterThanOrEqual(restoreButtons.allElementsBoundByIndex.filter { $0.isHittable }.count, 6)
    let search = app.searchFields["Search title or branch"]
    XCTAssertTrue(search.waitForExistence(timeout: 10))
    search.tap(); search.typeText("keyboard-focus-34")
    XCTAssertTrue(app.staticTexts["1 of 60 worktrees"].waitForExistence(timeout: 10))
    let restore = app.buttons["Restore Restore keyboard focus after sending, fix/keyboard-focus-34"]
    XCTAssertTrue(restore.waitForExistence(timeout: 10))
    XCTAssertGreaterThanOrEqual(restore.frame.width, 44)
    XCTAssertGreaterThanOrEqual(restore.frame.height, 44)
    capture(app, "archive-browser-filtered")
    restore.tap()
    XCTAssertTrue(app.staticTexts["0 of 59 worktrees"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["No matching worktrees."].exists)
    let dismissSearch = app.buttons["Close"].exists ? app.buttons["Close"] : app.buttons["Cancel"]
    dismissSearch.firstMatch.tap()
    XCTAssertTrue(app.staticTexts["59 worktrees · Newest activity first"].waitForExistence(timeout: 10))
    // Check the settings entry is one row and its cached count reflects the restore.
    app.navigationBars.buttons.firstMatch.tap()
    app.buttons["Theme"].tap()
    app.buttons["Repo settings"].tap()
    let archiveEntry = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Archived worktrees")).firstMatch
    XCTAssertTrue(archiveEntry.waitForExistence(timeout: 10))
    capture(app, "archive-settings-light")
    archiveEntry.tap()
    XCTAssertTrue(app.staticTexts["59 worktrees · Newest activity first"].waitForExistence(timeout: 10))
    capture(app, "archive-browser-light")
    print("ARCHIVE_BROWSER_TREE\n" + app.debugDescription)
  }
}
