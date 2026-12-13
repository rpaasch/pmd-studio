import SwiftUI

struct ContentView: View {
    @Binding var document: PMDDocument
    let fileURL: URL?

    var body: some View {
        EditorWebView(text: $document.text, fileName: fileURL?.lastPathComponent ?? "Uden titel.pmd")
            .ignoresSafeArea(.container, edges: .bottom)
            #if os(iOS)
            .toolbarRole(.editor)
            #endif
    }
}
