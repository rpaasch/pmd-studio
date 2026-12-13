import XCTest

/// Walks through PMD Studio on an iPhone or iPad simulator and keeps a
/// screenshot of every step, so a run on another machine shows what it saw.
final class PMDStudioUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = true
    }

    private func shot(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// The document browser's button for a new file. Its label depends on the
    /// iOS version and the simulator's language.
    private func createDocument(_ app: XCUIApplication) -> Bool {
        for label in ["Create Document", "Opret dokument", "New Document", "Nyt dokument", "Create"] {
            let button = app.buttons[label]
            if button.waitForExistence(timeout: 2) { button.tap(); return true }
        }
        let any = app.buttons.matching(NSPredicate(format:
            "label CONTAINS[c] 'create' OR label CONTAINS[c] 'new document' OR identifier CONTAINS[c] 'add'")).firstMatch
        if any.waitForExistence(timeout: 3) { any.tap(); return true }
        return false
    }

    func testNewLetterFromTemplate() throws {
        let app = XCUIApplication()
        app.launch()
        sleep(3)
        shot(app, "01 Dokumentvælger")

        XCTAssertTrue(createDocument(app), "Fandt ingen knap til at oprette et dokument")
        let web = app.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 30), "Editoren kom ikke frem")
        sleep(6)
        shot(app, "02 Nyt dokument med skabeloner")

        let letter = web.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Brev'")).firstMatch
        XCTAssertTrue(letter.waitForExistence(timeout: 20), "Skabelonen Brev blev ikke vist")
        if letter.exists { letter.tap() }
        sleep(4)
        shot(app, "03 Brev i editoren")

        let pages = web.buttons.matching(NSPredicate(format: "label == 'Sider'")).firstMatch
        if pages.waitForExistence(timeout: 5) {
            pages.tap()
            sleep(3)
            shot(app, "04 Siderne")
        }

        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(4)
        shot(app, "05 Liggende")
        XCUIDevice.shared.orientation = .portrait
        sleep(2)

        let share = web.buttons.matching(NSPredicate(format: "label == 'Del'")).firstMatch
        if share.waitForExistence(timeout: 5) {
            share.tap()
            sleep(2)
            shot(app, "06 Del-menuen")
        }
    }
}
