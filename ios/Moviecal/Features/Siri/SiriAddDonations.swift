import AppIntents

/// Tells Siri when someone adds a movie to their own watchlist in the app, which
/// Apple says helps it choose the right action. The system records Siri's own
/// adds itself. See docs/technical/siri.md.
@MainActor
class SiriAddDonations {
    private var identifiers: [Int: IntentDonationIdentifier] = [:]

    nonisolated init() {}

    /// Leaves the year out, because people rarely say it.
    func added(tmdbId: Int, title: String) {
        guard #available(iOS 27.3, *) else { return }
        let intent = AddMovieByTitleIntent()
        intent.movieTitle = title
        identifiers[tmdbId] = IntentDonationManager.shared.donate(intent: intent)
    }

    /// Apple asks apps to take back a donation when the person undoes the action.
    func removed(tmdbId: Int) {
        guard let identifier = identifiers.removeValue(forKey: tmdbId) else { return }
        delete(.donationIdentifier(identifier))
    }

    /// Forgets every added title, so the next person to sign in doesn't inherit them.
    func clear() {
        identifiers = [:]
        guard #available(iOS 27.3, *) else { return }
        delete(.intentType(AddMovieByTitleIntent.self))
    }

    private func delete(_ predicate: IntentDonationMatchingPredicate) {
        Task { _ = try? await IntentDonationManager.shared.deleteDonations(matching: predicate) }
    }
}
