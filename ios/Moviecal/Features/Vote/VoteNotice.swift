import SwiftUI

/// Which vote a notification is about.
struct VoteNotice: Hashable {
    /// What the server sends about votes (`docs/api/v1-contract.md`).
    static let category = "tonights-vote"

    let voteId: Vote.ID
    let listId: WatchlistSummary.ID

    enum Problem {
        case failed
        /// The list was deleted, or the person isn't on it any more.
        case listGone
    }

    /// Goes on to the vote as it is now, or to its list if it's over. Returns why
    /// it can't. Does nothing once the task is canceled, as when the page closes.
    @MainActor
    func open(apiClient: APIClient, votes: TonightsVotes, navigator: AppNavigator) async -> Problem? {
        do {
            let lists = try await apiClient.fetchWatchlists()
            guard let list = lists.first(where: { $0.id == listId && $0.kind == .shared }) else { return .listGone }
            let vote = try await apiClient.fetchVote(on: listId)
            guard !Task.isCancelled else { return nil }
            if let vote, vote.youAreInIt {
                votes.vote(on: list)?.openedFromNotice(isAnother: vote.id != voteId)
                navigator.openVote(on: list)
            } else {
                navigator.open(list)
                navigator.isShowingVoteOver = true
            }
            return nil
        } catch VoteRefusal.listNotFound {
            return .listGone
        } catch {
            return .failed
        }
    }
}

/// Where a tapped notification goes. Each tap is its own page, also for the same vote.
struct VoteNoticeOpening: Hashable {
    let notice: VoteNotice
    let number: Int
}

/// Shows while the vote from a tapped notification is looked up, or why it can't open.
struct VoteNoticeScreen: View {
    let notice: VoteNotice
    let apiClient: APIClient

    @State private var problem: VoteNotice.Problem?
    @State private var tries = 0
    @Environment(TonightsVotes.self) private var votes: TonightsVotes?
    @Environment(AppNavigator.self) private var navigator: AppNavigator?

    var body: some View {
        VoteNoticeContentView(problem: problem) { tries += 1 }
            .navigationTitle("Pick for Tonight")
            .navigationBarTitleDisplayMode(.inline)
            .task(id: tries) {
                guard let votes, let navigator else { return }
                problem = nil
                let found = await notice.open(apiClient: apiClient, votes: votes, navigator: navigator)
                if !Task.isCancelled { problem = found }
            }
    }
}

struct VoteNoticeContentView: View {
    let problem: VoteNotice.Problem?
    let onRetry: () -> Void

    var body: some View {
        switch problem {
        case nil:
            ProgressView()
        case .failed:
            ContentUnavailableView {
                Label("Couldn’t Load the Vote", systemImage: "exclamationmark.triangle")
            } description: {
                Text("Check your connection and try again.")
            } actions: {
                Button("Retry", action: onRetry)
            }
        case .listGone:
            ContentUnavailableView(
                "You’re Not on This List", systemImage: "person.2.slash",
                description: Text("You left this list, or it was deleted, so you can’t open its vote.")
            )
        }
    }
}
