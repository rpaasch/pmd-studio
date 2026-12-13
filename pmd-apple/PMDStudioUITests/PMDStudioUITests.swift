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

    /// Finds an element by any of its accessible names. On a narrow screen the
    /// web app's toolbar buttons are named by their description, and pop-up
    /// buttons are not of type button for XCUITest.
    private func element(_ app: XCUIApplication, _ labels: [String]) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", labels)).firstMatch
    }

    func testNewLetterFromTemplate() throws {
        let app = XCUIApplication()
        app.launch()
        sleep(3)
        shot(app, "01 Dokumentvælger")

        XCTAssertTrue(createDocument(app), "Fandt ingen knap til at oprette et dokument")
        XCTAssertTrue(element(app, ["Ny", "Nyt dokument fra en skabelon"]).waitForExistence(timeout: 40), "Editoren kom ikke frem")
        sleep(4)
        shot(app, "02 Nyt dokument med skabeloner")

        let letter = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Brev'")).firstMatch
        XCTAssertTrue(letter.waitForExistence(timeout: 20), "Skabelonen Brev blev ikke vist")
        if letter.exists { letter.tap() }
        sleep(4)
        shot(app, "03 Brev i editoren")

        let pages = element(app, ["Sider", "Skift mellem editor og visning"])
        if pages.waitForExistence(timeout: 5), pages.isHittable {
            pages.tap()
            sleep(3)
            shot(app, "04 Siderne")
            pages.tap()   // back to the text
            sleep(2)
        }

        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(4)
        shot(app, "05 Liggende")
        XCUIDevice.shared.orientation = .portrait
        sleep(2)

        let share = element(app, ["Del", "Gem som, PDF og Word"])
        XCTAssertTrue(share.waitForExistence(timeout: 5), "Del-knappen blev ikke fundet")
        if share.exists {
            share.tap()
            sleep(2)
            shot(app, "06 Del-menuen")
        }
    }
}
