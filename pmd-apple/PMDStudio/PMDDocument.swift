import SwiftUI
import UniformTypeIdentifiers

extension UTType {
    /// Portable Markdown, declared in Info.plist (UTExportedTypeDeclarations).
    static let pmd = UTType(exportedAs: "dk.rpaasch.pmd", conformingTo: .utf8PlainText)
    /// Markdown, opened and converted to PMD on the first save.
    static let markdownText = UTType(importedAs: "net.daringfireball.markdown", conformingTo: .plainText)
}

/// A .pmd file is one UTF-8 text file, so the document is just its text.
struct PMDDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.pmd, .markdownText, .plainText] }
    static var writableContentTypes: [UTType] { [.pmd] }

    /// The whole file. Empty for a new document: the editor then shows its templates.
    var text: String

    init(text: String = "") {
        self.text = text
    }

    init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents else {
            throw CocoaError(.fileReadCorruptFile)
        }
        // Accept UTF-8 with or without a byte order mark.
        var bytes = data
        if bytes.starts(with: [0xEF, 0xBB, 0xBF]) { bytes = bytes.dropFirst(3) }
        guard let string = String(data: bytes, encoding: .utf8) else {
            throw CocoaError(.fileReadInapplicableStringEncoding)
        }
        text = string
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: Data(text.utf8))
    }
}
