import SafariServices
import SwiftUI

extension View {
    /// Shows a website page over this screen in the in-app browser. Closing it
    /// comes back here with the screen as it was left.
    func sitePageSheet(_ page: Binding<SitePage?>) -> some View {
        sheet(item: page) { page in
            SitePageView(url: page.url)
                .ignoresSafeArea()
        }
    }
}

private struct SitePageView: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> SFSafariViewController {
        SFSafariViewController(url: url)
    }

    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
