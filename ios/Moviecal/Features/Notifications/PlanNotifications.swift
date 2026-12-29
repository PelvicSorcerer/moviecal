import Foundation
import Observation

/// Whether this phone tells the signed-in person about their movie plans and votes.
///
/// The phone keeps each account's choice, and which account the server last
/// confirmed. Apple's device token is as private as a password: it is only ever
/// in memory, and never logged.
@Observable
@MainActor
final class PlanNotifications {
    private static let choicesKey = "plan-notifications"
    private static let confirmedKey = "plan-notifications-confirmed"

    /// What iOS allows. Nil until it has answered.
    private(set) var permission: NotificationPermission?
    /// Apple's question is on screen.
    private(set) var isAsking = false
    /// Nil while the person hasn't chosen.
    private var choice: Bool?
    private var account: UUID?
    /// Who the server last sent this phone's notifications to, also after they
    /// were signed out. Only in memory.
    @ObservationIgnored private(set) var lastRecipient: UUID?

    private let apiClient: APIClient
    private let system: NotificationSystem
    private let defaults: UserDefaults
    /// How long signing out waits for the server.
    private let patience: Duration

    @ObservationIgnored private var isStarted = false
    @ObservationIgnored private var previousAccount: UUID?
    @ObservationIgnored private var token: String?
    /// The server has this phone, as far as this run of the app knows.
    @ObservationIgnored private var isSent = false
    @ObservationIgnored private var isSigningOut = false
    @ObservationIgnored private var latestRead = 0
    /// The look at what iOS allows that signing in starts.
    @ObservationIgnored private(set) var firstRead: Task<Void, Never>?
    /// The newest request. Each waits for the one before it, so that the server
    /// hears the last thing the person did last.
    @ObservationIgnored private(set) var lastRequest: Task<Void, Never>?

    init(
        apiClient: APIClient, system: NotificationSystem, defaults: UserDefaults = .standard,
        patience: Duration = .seconds(2)
    ) {
        self.apiClient = apiClient
        self.system = system
        self.defaults = defaults
        self.patience = patience
    }

    /// Whether notifications arrive, which takes both the person and iOS.
    var isOn: Bool { account != nil && choice == true && permission == .allowed }

    /// Whether the Friends tab and a vote should offer them. Someone who said yes on a phone
    /// that this one was restored from hasn't been asked by iOS here.
    var shouldOffer: Bool {
        guard account != nil, !isAsking, let permission else { return false }
        return permission == .notAsked ? choice != false : choice == nil
    }

    // MARK: - What the person does

    /// From a tap only, because it can bring up Apple's question. Where iOS
    /// no longer asks, it opens iOS's settings.
    func turnOn() async {
        guard account != nil, !isAsking else { return }
        choose(true)
        if permission == .blocked { return system.openSettings() }
        isAsking = true
        await system.ask()
        await refresh()
        isAsking = false
    }

    /// Also the answer Not Now.
    func turnOff() {
        guard account != nil else { return }
        choose(false)
        let token = token
        stop()
        if let token { forgetPhone(token) }
    }

    /// Runs `work`, which signs out, after telling the server. That can't fail
    /// it, or hold it up for more than a moment.
    func signOut(_ work: () async throws -> Void) async throws {
        isSigningOut = true
        if let token { await wait(for: forgetPhone(token)) }
        do {
            try await work()
            isSigningOut = false
        } catch {
            isSigningOut = false
            // Still signed in, perhaps.
            isSent = false
            registerIfNeeded()
            throw error
        }
    }

    // MARK: - What happens around it

    /// Nil when signed out, however that came about.
    func accountChanged(to id: UUID?) {
        guard !isStarted || id != account else { return }
        isStarted = true
        if account != nil { previousAccount = account }
        let wasSignedIn = account != nil
        account = id
        choice = id.flatMap { choices[$0.uuidString] }
        // At launch too, for a session that ended while the app was closed.
        if wasSignedIn || choice != true { stop() }
        firstRead = id == nil ? nil : Task { await refresh() }
    }

    /// Reads what iOS allows, which can change outside the app, and tries again
    /// to register if that hasn't worked yet. For each time the app opens.
    func refresh() async {
        latestRead += 1
        let read = latestRead
        let current = await system.permission()
        guard read == latestRead else { return }
        permission = current
        registerIfNeeded()
    }

    /// Apple's answer to registering. Late ones, after the person turned
    /// notifications off or signed out, are ignored.
    func received(deviceToken: Data) {
        guard isOn, !isSigningOut, let account else { return }
        let new = deviceToken.map { String(format: "%02x", $0) }.joined()
        if new == token, isSent { return }
        token = new
        isSent = false
        enqueue { [weak self] in await self?.send(new, for: account) }
    }

    /// Leaves nothing behind of the account that was just deleted.
    func forget() {
        guard let previousAccount else { return }
        choices[previousAccount.uuidString] = nil
        lastRecipient = nil
    }

    // MARK: - Private

    private func registerIfNeeded() {
        if isOn, !isSent, !isSigningOut { system.register() }
    }

    /// Works offline.
    private func stop() {
        system.unregister()
        system.clear()
        token = nil
        isSent = false
        if let confirmed = defaults.string(forKey: Self.confirmedKey) { lastRecipient = UUID(uuidString: confirmed) }
        defaults.removeObject(forKey: Self.confirmedKey)
    }

    private func isCurrent(_ token: String, for account: UUID) -> Bool {
        isOn && !isSigningOut && self.account == account && self.token == token
    }

    private func send(_ token: String, for account: UUID) async {
        guard isCurrent(token, for: account) else { return }
        do {
            try await apiClient.registerPushDevice(token: token)
            guard isCurrent(token, for: account) else { return }
            isSent = true
            defaults.set(account.uuidString, forKey: Self.confirmedKey)
        } catch {
            // The server may still have the phone under someone who signed out
            // offline, and their notifications must not arrive here.
            if isCurrent(token, for: account), defaults.string(forKey: Self.confirmedKey) != account.uuidString {
                system.unregister()
            }
        }
    }

    @discardableResult
    private func forgetPhone(_ token: String) -> Task<Void, Never> {
        enqueue { [apiClient] in try? await apiClient.forgetPushDevice(token: token) }
    }

    @discardableResult
    private func enqueue(_ work: @escaping @MainActor () async -> Void) -> Task<Void, Never> {
        let earlier = lastRequest
        let task = Task {
            await earlier?.value
            await work()
        }
        lastRequest = task
        return task
    }

    /// Returns when the request is done or patience runs out. The request goes on.
    private func wait(for request: Task<Void, Never>) async {
        let (moments, moment) = AsyncStream<Void>.makeStream()
        let done = Task { await request.value; moment.finish() }
        let timeout = Task { [patience] in try? await Task.sleep(for: patience); moment.finish() }
        for await _ in moments {}
        done.cancel()
        timeout.cancel()
    }

    private func choose(_ new: Bool) {
        guard let account else { return }
        choice = new
        choices[account.uuidString] = new
    }

    private var choices: [String: Bool] {
        get { defaults.dictionary(forKey: Self.choicesKey) as? [String: Bool] ?? [:] }
        set { defaults.set(newValue, forKey: Self.choicesKey) }
    }
}
