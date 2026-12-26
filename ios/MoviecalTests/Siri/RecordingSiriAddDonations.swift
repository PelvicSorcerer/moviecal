@testable import Moviecal

/// Records what the app would tell Siri, without telling it.
@MainActor
final class RecordingSiriAddDonations: SiriAddDonations {
    private(set) var log: [String] = []

    override func added(tmdbId: Int, title: String) { log.append("added \(tmdbId) \(title)") }
    override func removed(tmdbId: Int) { log.append("removed \(tmdbId)") }
    override func clear() { log.append("cleared") }
}
