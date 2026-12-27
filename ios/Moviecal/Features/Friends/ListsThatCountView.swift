import SwiftUI

/// Which of the person's lists count as movies they want to see. Opened from
/// the circle's own screen and from the Friends tab.
struct ListsThatCountView: View {
    let viewModel: FriendsViewModel

    var body: some View {
        ListsThatCountContentView(
            lists: viewModel.lists.lists,
            isOn: viewModel.lists.isOn,
            loadFailed: viewModel.lists.loadFailed,
            errorMessage: viewModel.lists.errorMessage,
            onChange: { counts, list in Task { await viewModel.setCounts(counts, for: list.id) } },
            onRetry: { await viewModel.lists.load() }
        )
        .navigationTitle("Lists That Count")
        .navigationBarTitleDisplayMode(.inline)
        .task { await viewModel.lists.load() }
        .onChange(of: viewModel.lists.errorMessage) { _, message in
            if let message { AccessibilityNotification.Announcement(message).post() }
        }
    }
}

/// The screen's content, apart from it so each state can be snapshot-tested.
struct ListsThatCountContentView: View {
    /// Nil while loading, and after that failed.
    let lists: [CountableList]?
    var isOn: (CountableList) -> Bool = \.counts
    var loadFailed = false
    var errorMessage: String?
    var onChange: (Bool, CountableList) -> Void = { _, _ in }
    var onRetry: () async -> Void = {}

    var body: some View {
        List {
            CircleMessages(notice: nil, errorMessage: errorMessage)
            Section {
                VStack(alignment: .leading, spacing: 2) {
                    Text("My Watchlist")
                    Text("Always counts")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
            } footer: {
                Text("Movies on lists that count are the ones you want to see, until you mark them watched.")
            }
            Section {
                sharedLists
            } header: {
                Text("Shared Lists")
            } footer: {
                if lists?.isEmpty == false {
                    Text(
                        """
                        Everything on a list you turn on counts, whoever added it. Friends see only the movies you \
                        have in common, never the list.
                        """
                    )
                }
            }
        }
        .refreshable { await onRetry() }
    }

    @ViewBuilder private var sharedLists: some View {
        if let lists {
            if lists.isEmpty {
                Text("You’re not on any shared lists. When you are, you can choose here whether they count.")
                    .foregroundStyle(.secondary)
            }
            ForEach(lists) { list in
                Toggle(isOn: Binding(get: { isOn(list) }, set: { onChange($0, list) })) {
                    Text(verbatim: list.name)
                }
                .accessibilityIdentifier("lists-that-count.\(list.id)")
            }
        } else if loadFailed {
            Text("Couldn’t load your shared lists.")
            Button("Retry") { Task { await onRetry() } }
                .accessibilityIdentifier("lists-that-count.retry")
        } else {
            ProgressView().frame(maxWidth: .infinity)
        }
    }
}

/// Asks once, on the Friends tab, which lists count.
struct ListsQuestionSection: View {
    let onChoose: () -> Void
    let onDismiss: () -> Void

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Text("Which lists have movies you want to see?")
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Text("My Watchlist always counts. You can count shared lists too, so friends can find more in common with you.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            Button("Choose Lists", action: onChoose)
                .accessibilityIdentifier("friends.choose-lists")
            Button("Just My Watchlist", action: onDismiss)
                .accessibilityIdentifier("friends.just-my-watchlist")
        }
    }
}
