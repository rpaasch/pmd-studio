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

    /// WebKit hands the HTML id to XCUITest as the element's identifier, which
    /// stays the same whether a button shows its text or only its icon.
    private func byID(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    func testNewLetterFromTemplate() throws {
        let app = XCUIApplication()
        app.launch()
        sleep(3)
        shot(app, "01 Dokumentvælger")

        XCTAssertTrue(createDocument(app), "Fandt ingen knap til at oprette et dokument")
        // A new file opens the template chooser. It is a modal dialog, so the
        // rest of the page is hidden from accessibility until it closes; wait
        // for a template rather than for the toolbar.
        let letter = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Brev'")).firstMatch
        XCTAssertTrue(letter.waitForExistence(timeout: 45), "Skabelonvælgeren kom ikke frem")
        sleep(4)
        shot(app, "02 Nyt dokument med skabeloner")

        if letter.exists { letter.tap() }
        XCTAssertTrue(byID(app, "btn-new").waitForExistence(timeout: 20)
            || element(app, ["Ny", "Nyt dokument fra en skabelon"]).waitForExistence(timeout: 5), "Editoren kom ikke frem")
        sleep(4)
        shot(app, "03 Brev i editoren")

        // The Tilpas panel: view (Markdown, both, pages) and the look.
        let custom = byID(app, "btn-custom")
        if custom.waitForExistence(timeout: 5), custom.isHittable {
            custom.tap()
            sleep(2)
            shot(app, "04 Tilpas")
            for (id, name) in [("view-md", "04b Markdown"), ("view-both", "04c Begge"), ("view-pages", "04d Sider")] {
                let b = byID(app, id)
                if b.waitForExistence(timeout: 3), b.isHittable { b.tap(); sleep(2); shot(app, name) }
            }
            let done = byID(app, "custom-done")
            if done.exists, done.isHittable { done.tap() }
            sleep(2)
            shot(app, "04e Siderne")
        }

        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(6)
        shot(app, "05 Liggende")
        // The whole screen as well: shows whether the app turned or only the
        // picture of it did.
        let screen = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        screen.name = "05b Liggende hele skaermen"
        screen.lifetime = .keepAlways
        add(screen)
        let frame = app.windows.firstMatch.frame
        let wide = XCTAttachment(string: "Vinduets ramme liggende: \(frame)")
        wide.name = "05c Vinduets ramme"
        wide.lifetime = .keepAlways
        add(wide)
        XCUIDevice.shared.orientation = .portrait
        sleep(2)

        let share = byID(app, "btn-share").exists ? byID(app, "btn-share") : element(app, ["Del", "Gem som, PDF og Word"])
        XCTAssertTrue(share.waitForExistence(timeout: 5), "Del-knappen blev ikke fundet")
        if share.exists {
            share.tap()
            sleep(2)
            shot(app, "06 Del-menuen")
        }
    }
}
