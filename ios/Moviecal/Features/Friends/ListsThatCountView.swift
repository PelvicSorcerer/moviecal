import SwiftUI

/// Which of the person's lists count in one circle as movies they want to see.
/// Opened from the circle's own screen and from the Friends tab.
struct ListsThatCountView: View {
    let id: FriendCircle.ID
    let viewModel: FriendsViewModel

    var body: some View {
        // Empty for a moment while the screen closes, once the circle is gone.
        if let lists = viewModel.lists[id] {
            ListsThatCountContentView(
                circleName: viewModel.circles.count > 1 ? viewModel.circle(id)?.name : nil,
                lists: lists.lists,
                isOn: lists.isOn,
                loadFailed: lists.loadFailed,
                errorMessage: lists.errorMessage,
                onChange: { counts, list in Task { await viewModel.setCounts(counts, for: list.id, in: id) } },
                onRetry: { await lists.load() }
            )
            .navigationTitle("Lists to Compare")
            .navigationBarTitleDisplayMode(.inline)
            .task { await lists.load() }
            .onChange(of: lists.errorMessage) { _, message in
                if let message { AccessibilityNotification.Announcement(message).post() }
            }
        }
    }
}

/// The screen's content, apart from it so each state can be snapshot-tested.
struct ListsThatCountContentView: View {
    /// Only for someone in several circles.
    var circleName: String?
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
            if let circleName {
                Section {
                    Label { Text(verbatim: circleName) } icon: { Image(systemName: "person.2") }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("For \(circleName)")
                        .accessibilityIdentifier("lists-that-count.circle")
                } footer: {
                    Text("What you choose here is only for this circle.")
                }
            }
            Section {
                VStack(alignment: .leading, spacing: 2) {
                    Text("My Watchlist")
                    Text("Always compared")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
            }
            Section {
                sharedLists
            } header: {
                Text("Shared Lists")
            } footer: {
                Text("MovieCal compares these lists with your friends’ lists to find movies you both want to see. Friends see only the movies you have in common, not the whole list. Movies you’ve watched are left out.")
            }
        }
        .refreshable { await onRetry() }
    }

    @ViewBuilder private var sharedLists: some View {
        if let lists {
            if lists.isEmpty {
                Text("You’re not on any shared lists. When you are, you can choose here whether to compare them.")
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

/// Asks once for each circle, on the Friends tab, which lists count.
struct ListsQuestionSection: View {
    /// Only for someone in several circles.
    var circleName: String?
    let onChoose: () -> Void
    let onDismiss: () -> Void

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Text(circleName.map { "Which lists do you want to compare in \($0)?" }
                    ?? "Which lists do you want to compare with your circle’s?")
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Text("My Watchlist is always compared. You can compare shared lists too, to find more movies you have in common.")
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
