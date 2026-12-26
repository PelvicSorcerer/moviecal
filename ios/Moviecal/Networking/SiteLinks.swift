import Foundation

/// A page of the website that the app opens rather than rebuilding.
public struct SitePage: Identifiable, Equatable {
    public let url: URL

    public var id: URL { url }

    /// Apple's steps for removing an app from an Apple Account.
    static let removeFromAppleAccount = SitePage(url: URL(string: "https://support.apple.com/en-us/102571")!)
}

/// The website's pages, on the same site as the API this build talks to.
public struct SiteLinks: Equatable {
    public let createAccount: SitePage
    public let forgotPassword: SitePage
    public let privacy: SitePage

    public init(environment: APIEnvironment) {
        func page(_ path: String) -> SitePage {
            SitePage(url: environment.baseURL.appending(path: path))
        }
        createAccount = page("sign-up")
        forgotPassword = page("forgot-password")
        privacy = page("privacy")
    }
}
