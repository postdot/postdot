import ExpoModulesCore
import UIKit

/// Hands a post and its files to another app. Receiving a share needs a share
/// extension, which is a target of its own signed with the Apple account.
public class PostdotShareModule: Module {
    public func definition() -> ModuleDefinition {
        Name("PostdotShare")

        Events("onShared")

        AsyncFunction("send") { (text: String?, files: [String], _: String) in
            guard let host = self.appContext?.utilities?.currentViewController() else {
                throw Exceptions.MissingViewController()
            }
            var items: [Any] = files.compactMap { URL(string: $0) }
            if let text, !text.isEmpty { items.append(text) }
            let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
            // An iPad shows it from a point, and refuses to without one.
            sheet.popoverPresentationController?.sourceView = host.view
            sheet.popoverPresentationController?.sourceRect = CGRect(
                x: host.view.bounds.midX, y: host.view.bounds.maxY, width: 0, height: 0
            )
            host.present(sheet, animated: true)
        }.runOnQueue(.main)

        AsyncFunction("take") { () -> [String: Any]? in nil }
    }
}
