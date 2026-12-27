import Foundation
@testable import Moviecal

/// iOS's side of notifications and MovieCal's server, for one phone.
@MainActor
final class FakePhone {
    var permission = NotificationPermission.notAsked
    /// What the person answers to Apple's question.
    var answer = NotificationPermission.allowed
    /// Runs while Apple's question is on screen.
    var whileAsking: () -> Void = {}
    private(set) var questions = 0
    private(set) var isRegistered = false
    private(set) var registrations = 0
    private(set) var clearings = 0
    private(set) var settingsOpenings = 0

    var system: NotificationSystem {
        NotificationSystem(
            permission: { self.permission },
            ask: {
                guard self.permission == .notAsked else { return }
                self.questions += 1
                self.whileAsking()
                self.permission = self.answer
            },
            register: {
                self.isRegistered = true
                self.registrations += 1
            },
            unregister: { self.isRegistered = false },
            clear: { self.clearings += 1 },
            clearPlan: { _ in },
            openSettings: { self.settingsOpenings += 1 }
        )
    }
}

/// Keeps the requests about phones, and can hold up or refuse them.
final class FakePushServer: @unchecked Sendable {
    private let lock = NSLock()
    private var received: [String] = []
    private var refused = false
    private var delay: TimeInterval = 0

    /// Such as `PUT 0aff`, in the order they arrived.
    var requests: [String] { lock.withLock { received } }
    var isRefusing: Bool {
        get { lock.withLock { refused } }
        set { lock.withLock { refused = newValue } }
    }
    var slowness: TimeInterval {
        get { lock.withLock { delay } }
        set { lock.withLock { delay = newValue } }
    }

    func handle(_ request: URLRequest) throws -> (HTTPURLResponse, Data) {
        let body = try JSONDecoder().decode([String: String].self, from: FakeImportServer.body(of: request))
        let isPhone = request.url!.path == "/api/v1/push-device" && request.url!.query == nil
        lock.withLock { received.append("\(isPhone ? request.httpMethod! : "?") \(body["token"] ?? "")") }
        Thread.sleep(forTimeInterval: slowness)
        if isRefusing { throw URLError(.notConnectedToInternet) }
        return (HTTPURLResponse(url: request.url!, statusCode: 204, httpVersion: nil, headerFields: nil)!, Data())
    }
}
