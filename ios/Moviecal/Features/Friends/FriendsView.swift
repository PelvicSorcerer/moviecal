import SwiftUI

/// The Friends tab: start or join a circle, or open the one the person is in.
struct FriendsView: View {
    let viewModel: FriendsViewModel

    private enum Place { case circle }

    private enum Sheet: Int, Identifiable {
        case start, join, renameCircle, changeName
        var id: Int { rawValue }
    }

    @State private var path: [Place] = []
    @State private var sheet: Sheet?
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        NavigationStack(path: $path) {
            FriendsContentView(
                state: viewModel.state,
                notice: viewModel.notice,
                errorMessage: viewModel.errorMessage,
                onStart: { sheet = .start },
                onJoin: { sheet = .join },
                onOpen: { path = [.circle] },
                onRetry: { await viewModel.load() }
            )
            .mainTabTitle("Friends")
            .toolbar { AccountButton() }
            .navigationDestination(for: Place.self) { _ in
                CircleView(
                    viewModel: viewModel,
                    onRename: { sheet = .renameCircle },
                    onChangeName: { sheet = .changeName }
                )
            }
        }
        // On the stack, so that a form can still say why it failed when the
        // circle's screen closes behind it.
        .sheet(item: $sheet) { form($0) }
        // Also catches being removed while the app was in the background.
        .task(id: scenePhase) {
            if scenePhase == .active { await viewModel.load() }
        }
        .onChange(of: viewModel.circle == nil) { _, isGone in
            if isGone { path = [] }
        }
        .onChange(of: viewModel.notice) { _, notice in
            if let notice { AccessibilityNotification.Announcement(notice).post() }
        }
        .onChange(of: viewModel.errorMessage) { _, message in
            if let message { AccessibilityNotification.Announcement(message).post() }
        }
    }

    @ViewBuilder private func form(_ sheet: Sheet) -> some View {
        switch sheet {
        case .start:
            StartCircleView { await viewModel.start(name: $0, memberName: $1) }
        case .join:
            JoinCircleView(friends: viewModel)
        case .renameCircle:
            CircleNameView(
                title: "Rename Circle", label: "Name", footer: "Everyone in the circle sees the new name.",
                limit: .circle, name: viewModel.circle?.name ?? "", onSave: viewModel.rename
            )
        case .changeName:
            CircleNameView(
                title: "Change Your Name", label: "Your name", footer: "Friends in the circle see this name.",
                limit: .person, name: viewModel.circle?.you?.name ?? "", onSave: viewModel.changeOwnName
            )
        }
    }
}

/// The tab's content, apart from it so each state can be snapshot-tested.
struct FriendsContentView: View {
    let state: FriendsViewModel.State
    var notice: String?
    var errorMessage: String?
    var onStart: () -> Void = {}
    var onJoin: () -> Void = {}
    var onOpen: () -> Void = {}
    var onRetry: () async -> Void = {}

    var body: some View {
        switch state {
        case .loading:
            // Fills the screen, so the title keeps its place.
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        case .failed:
            ContentUnavailableView {
                Label("Couldn’t Load Friends", systemImage: "exclamationmark.triangle")
            } description: {
                Text("Check your connection and try again.")
            } actions: {
                Button("Retry") { Task { await onRetry() } }
            }
        case .noCircle:
            list { noCircle }
        case .inCircle(let circle):
            list {
                Section {
                    Button(action: onOpen) { CircleRow(circle: circle) }
                        .accessibilityIdentifier("friends.circle")
                }
                Section {
                    Text("Movies that you and your friends both want to see will show here.")
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    private func list(@ViewBuilder _ content: () -> some View) -> some View {
        List {
            CircleMessages(notice: notice, errorMessage: errorMessage)
            content()
        }
        .listStyle(.insetGrouped)
        .refreshable { await onRetry() }
    }

    private var noCircle: some View {
        Section {
            WelcomeRow(
                title: "Start a Circle", subtitle: "Then invite your friends with one link", systemImage: "person.2",
                action: onStart
            )
            .accessibilityIdentifier("friends.start")
            WelcomeRow(
                title: "Join a Circle", subtitle: "Paste the invite link you were sent", systemImage: "link",
                action: onJoin
            )
            .accessibilityIdentifier("friends.join")
        } header: {
            VStack(alignment: .leading, spacing: 6) {
                Text("Find Movies to See Together")
                    .font(.title2.bold())
                    .foregroundStyle(Color.primary)
                    .accessibilityAddTraits(.isHeader)
                Text("A circle shows you and your friends which movies you all want to see.")
                    .font(.callout)
                    .foregroundStyle(Color.secondary)
                    .accessibilityRemoveTraits(.isHeader)
            }
            .textCase(nil)
            .padding(.bottom, 8)
        }
    }
}

/// What just happened, or went wrong, at the top of a list.
struct CircleMessages: View {
    let notice: String?
    let errorMessage: String?

    var body: some View {
        if let notice {
            Label(notice, systemImage: "info.circle")
                .accessibilityIdentifier("friends.notice")
        }
        if let errorMessage {
            Label(errorMessage, systemImage: "exclamationmark.triangle")
                .foregroundStyle(.red)
                .accessibilityIdentifier("friends.error")
        }
    }
}

private struct CircleRow: View {
    let circle: FriendCircle
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 12))
        HStack {
            layout {
                FriendInitials(names: circle.members.map(\.name))
                Text(verbatim: circle.name)
                    .font(.headline)
                    .foregroundStyle(Color.primary)
            }
            Spacer()
            Image(systemName: "chevron.forward")
                .font(.footnote.bold())
                // Not `.tertiary`, which takes the button's blue.
                .foregroundStyle(Color(.tertiaryLabel))
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(circle.name), \(circle.members.count == 1 ? "only you" : "\(circle.members.count) people")")
        .accessibilityAddTraits(.isButton)
    }
}

/// Friends' first letters in colored circles. The names are always nearby or in
/// a label, so VoiceOver skips these.
struct FriendInitials: View {
    let names: [String]
    var isLarge = false

    private static let shown = 5
    private static let colors: [Color] = [
        Color(red: 0, green: 0.39, blue: 0.78), Color(red: 0.54, green: 0.25, blue: 0.39),
        Color(red: 0.18, green: 0.42, blue: 0.37), Color(red: 0.49, green: 0.33, blue: 0.14),
        Color(red: 0.35, green: 0.31, blue: 0.6),
    ]

    var body: some View {
        let letters = names.prefix(Self.shown).map { String($0.prefix(1)).uppercased() }
        HStack(spacing: 3) {
            ForEach(Array(letters.enumerated()), id: \.offset) { index, letter in
                bubble(letter, Self.colors[index])
            }
            if names.count > Self.shown { bubble("+\(names.count - Self.shown)", Color(white: 0.35)) }
        }
        .accessibilityHidden(true)
    }

    private func bubble(_ text: String, _ color: Color) -> some View {
        Text(verbatim: text)
            .font(.system(size: isLarge ? 20 : 14, weight: .semibold))
            .minimumScaleFactor(0.6)
            .foregroundStyle(.white)
            .frame(width: isLarge ? 44 : 30, height: isLarge ? 44 : 30)
            .background(color, in: .circle)
    }
}
