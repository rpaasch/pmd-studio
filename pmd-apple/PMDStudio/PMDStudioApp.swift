import SwiftUI

/// PMD Studio as a document app for iPhone, iPad and Mac.
/// The editor is the same web app as everywhere else (Resources/pmd-studio.html),
/// shown in a WKWebView. The system owns the file: Files, iCloud Drive, the
/// Finder, autosave, versions and the recent documents list all work as in
/// any document app.
@main
struct PMDStudioApp: App {
    var body: some Scene {
        DocumentGroup(newDocument: PMDDocument()) { file in
            ContentView(document: file.$document, fileURL: file.fileURL)
        }
        #if os(macOS)
        .defaultSize(width: 1280, height: 820)
        #endif
    }
}
