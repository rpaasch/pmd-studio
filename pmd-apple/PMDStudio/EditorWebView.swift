import SwiftUI
import WebKit
import UniformTypeIdentifiers
#if os(iOS)
import UIKit
typealias PlatformViewRepresentable = UIViewRepresentable
#else
import AppKit
typealias PlatformViewRepresentable = NSViewRepresentable
#endif

/// Shows PMD Studio (the web app) for one document and connects it to the file.
///
/// The page and this view talk through `window.PMDHost` (see `hostScript`):
/// - the page says `ready`, and the view hands it the file with `pmdHostLoad(text, name)`;
/// - every edit comes back as `change`, which updates the document, so the
///   system saves it like any other document;
/// - `export` (PDF, Word, CSV) opens the share sheet on iOS and a save panel on the Mac;
/// - `openLink` opens web, mail and phone links outside the app.
struct EditorWebView: PlatformViewRepresentable {
    @Binding var text: String
    let fileName: String

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    #if os(iOS)
    func makeUIView(context: Context) -> WKWebView { context.coordinator.makeWebView() }
    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.parent = self
        context.coordinator.syncFromDocument()
    }
    #else
    func makeNSView(context: Context) -> WKWebView { context.coordinator.makeWebView() }
    func updateNSView(_ view: WKWebView, context: Context) {
        context.coordinator.parent = self
        context.coordinator.syncFromDocument()
    }
    #endif

    // MARK: - Coordinator

    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
        var parent: EditorWebView
        weak var webView: WKWebView?
        private var pageReady = false
        /// The text the page has, so a change that came from the page is not sent back to it.
        private var pageText: String?

        init(_ parent: EditorWebView) { self.parent = parent }

        func makeWebView() -> WKWebView {
            let contents = WKUserContentController()
            contents.addUserScript(WKUserScript(source: Self.hostScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            contents.add(WeakMessageHandler(self), name: "pmd")
            let config = WKWebViewConfiguration()
            config.userContentController = contents
            #if os(iOS)
            config.dataDetectorTypes = []
            #endif
            let view = WKWebView(frame: .zero, configuration: config)
            view.navigationDelegate = self
            view.uiDelegate = self
            #if DEBUG
            if #available(iOS 16.4, macOS 13.3, *) { view.isInspectable = true }
            #endif
            if let url = Bundle.main.url(forResource: "pmd-studio", withExtension: "html") {
                view.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
            }
            webView = view
            return view
        }

        /// Sends the document to the page when it changed outside the page (a new file, iCloud, Revert).
        func syncFromDocument() {
            guard pageReady, parent.text != pageText else { return }
            sendDocument()
        }

        private func sendDocument() {
            guard let view = webView,
                  let json = try? JSONSerialization.data(withJSONObject: [parent.text, parent.fileName]),
                  let args = String(data: json, encoding: .utf8) else { return }
            pageText = parent.text
            view.evaluateJavaScript("window.pmdHostLoad.apply(null, \(args))")
        }

        // MARK: Messages from the page

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
            switch type {
            case "ready":
                pageReady = true
                sendDocument()
            case "change":
                guard let text = body["text"] as? String else { return }
                pageText = text
                if parent.text != text { parent.text = text }
            case "export":
                let id = body["id"] as? Int ?? 0
                let name = (body["name"] as? String).map(Self.safeFileName) ?? "Dokument"
                let data: Data
                if let b64 = body["base64"] as? String, let decoded = Data(base64Encoded: b64) { data = decoded }
                else if let text = body["text"] as? String { data = Data(text.utf8) }
                else { return reply(id, nil) }
                export(data, name: name) { [weak self] saved in self?.reply(id, saved) }
            case "openLink":
                guard let string = body["url"] as? String, let url = URL(string: string),
                      ["http", "https", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") else { return }
                #if os(iOS)
                UIApplication.shared.open(url)
                #else
                NSWorkspace.shared.open(url)
                #endif
            default:
                break
            }
        }

        private func reply(_ id: Int, _ savedName: String?) {
            let arg = savedName.flatMap { try? JSONSerialization.data(withJSONObject: [$0]) }
                .flatMap { String(data: $0, encoding: .utf8) } ?? "[null]"
            webView?.evaluateJavaScript("window.PMDHost._reply(\(id), \(arg)[0])")
        }

        /// File names from the page: letters, digits, spaces and . _ - only.
        static func safeFileName(_ name: String) -> String {
            let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: " ._-"))
            let cleaned = String(name.unicodeScalars.filter { allowed.contains($0) })
            return cleaned.isEmpty ? "Dokument" : cleaned
        }

        // MARK: Export

        private func export(_ data: Data, name: String, done: @escaping (String?) -> Void) {
            #if os(iOS)
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
            do { try data.write(to: url, options: .atomic) } catch { return done(nil) }
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            sheet.completionWithItemsHandler = { _, completed, _, _ in done(completed ? name : nil) }
            guard let presenter = Self.topViewController() else { return done(nil) }
            if let pop = sheet.popoverPresentationController, let view = webView {
                pop.sourceView = view
                pop.sourceRect = CGRect(x: view.bounds.maxX - 80, y: 10, width: 1, height: 1)
            }
            presenter.present(sheet, animated: true)
            #else
            let panel = NSSavePanel()
            panel.nameFieldStringValue = name
            let ext = (name as NSString).pathExtension
            if let type = UTType(filenameExtension: ext) { panel.allowedContentTypes = [type] }
            panel.canCreateDirectories = true
            let finish: (NSApplication.ModalResponse) -> Void = { response in
                guard response == .OK, let url = panel.url else { return done(nil) }
                do { try data.write(to: url, options: .atomic); done(url.lastPathComponent) } catch { done(nil) }
            }
            if let window = webView?.window { panel.beginSheetModal(for: window, completionHandler: finish) }
            else { finish(panel.runModal()) }
            #endif
        }

        #if os(iOS)
        private static func topViewController() -> UIViewController? {
            let scene = UIApplication.shared.connectedScenes
                .compactMap { $0 as? UIWindowScene }
                .first { $0.activationState == .foregroundActive }
            var top = scene?.windows.first { $0.isKeyWindow }?.rootViewController
            while let next = top?.presentedViewController { top = next }
            return top
        }
        #endif

        // MARK: Choosing files in the page (pictures, filled-in forms)

        #if os(macOS)
        func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
            let panel = NSOpenPanel()
            panel.allowsMultipleSelection = parameters.allowsMultipleSelection
            panel.canChooseDirectories = false
            if let window = webView.window {
                panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
            } else {
                completionHandler(panel.runModal() == .OK ? panel.urls : nil)
            }
        }
        #endif

        // Links inside the page that would navigate away open outside the app instead.
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if let url = action.request.url, action.navigationType == .linkActivated, url.scheme != "file" {
                if ["http", "https", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") {
                    #if os(iOS)
                    UIApplication.shared.open(url)
                    #else
                    NSWorkspace.shared.open(url)
                    #endif
                }
                return decisionHandler(.cancel)
            }
            decisionHandler(.allow)
        }

        // target="_blank" links
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url, ["http", "https", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") {
                #if os(iOS)
                UIApplication.shared.open(url)
                #else
                NSWorkspace.shared.open(url)
                #endif
            }
            return nil
        }

        // MARK: The bridge in the page

        static let hostScript = #"""
        (function () {
          "use strict";
          const post = (m) => window.webkit.messageHandlers.pmd.postMessage(m);
          const waiting = new Map();
          let next = 1;
          const base64 = (u8) => {
            let s = "";
            for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
            return btoa(s);
          };
          window.PMDHost = {
            name: "apple",
            documentMode: true,
            title: "PMD Studio",
            ready() { post({ type: "ready" }); },
            change(text) { post({ type: "change", text: text }); },
            export(o) {
              return new Promise((resolve) => {
                const id = next++;
                waiting.set(id, resolve);
                if (typeof o.data === "string") post({ type: "export", id: id, name: o.name, text: o.data, mime: o.mime });
                else post({ type: "export", id: id, name: o.name, base64: base64(o.data), mime: o.mime });
              });
            },
            openLink(url) { post({ type: "openLink", url: url }); },
            _reply(id, name) {
              const resolve = waiting.get(id);
              if (resolve) { waiting.delete(id); resolve(name); }
            },
          };
        })();
        """#
    }
}

/// WKUserContentController keeps its handlers strongly; this breaks the cycle.
private final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}
