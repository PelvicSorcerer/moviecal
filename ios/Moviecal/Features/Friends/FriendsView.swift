import SwiftUI

/// The Friends tab: open a circle the person is in, or start or join one.
struct FriendsView: View {
    let viewModel: FriendsViewModel
    let apiClient: APIClient

    private enum Place: Hashable {
        case circle(FriendCircle.ID)
        case lists(FriendCircle.ID)
        case movie(MovieOpening)
        case plan(MoviePlan.ID)
    }

    private enum Sheet: Hashable, Identifiable {
        case start, join
        case renameCircle(FriendCircle.ID), changeName(FriendCircle.ID)
        var id: Self { self }
    }

    @Environment(AppNavigator.self) private var navigator: AppNavigator?
    @Environment(PlanNotifications.self) private var notifications: PlanNotifications?
    @State private var path: [Place] = []
    @State private var sheet: Sheet?
    /// The last of the navigator's `friendsOpenings` that this tab followed.
    @State private var handledOpenings = 0

    var body: some View {
        NavigationStack(path: $path) {
            FriendsContentView(
                state: viewModel.state,
                notice: viewModel.notice,
                errorMessage: viewModel.errorMessage,
                shared: viewModel.shared.movies,
                newIds: viewModel.shared.newIds,
                sharedFailed: viewModel.shared.loadFailed,
                listsQuestion: viewModel.circleToAskAboutLists,
                circlesWithListsOff: viewModel.circlesWithListsOff,
                offersNotifications: viewModel.hasAskedAboutLists && notifications?.shouldOffer == true,
                plans: viewModel.plans.plans,
                planNews: viewModel.plans.news,
                plansFailed: viewModel.plans.loadFailed,
                onStart: { sheet = .start },
                onJoin: { sheet = .join },
                onOpen: { path = [.circle($0)] },
                onInvite: { id in
                    path = [.circle(id)]
                    let link = viewModel.link(to: id)
                    if link.invite == nil, !link.mayHaveBeenSent { Task { await viewModel.makeLink(to: id) } }
                },
                onLists: { path = [.lists($0)] },
                onJustMyWatchlist: { viewModel.lists[$0]?.answer() },
                onTurnOnNotifications: { Task { await notifications?.turnOn() } },
                onNoNotifications: { notifications?.turnOff() },
                onMovie: { path = [.movie(MovieOpening(movie: $0))] },
                onPlan: { path = [.plan($0)] },
                onRetry: { await viewModel.load() }
            )
            .mainTabTitle("Friends")
            .toolbar { AccountButton() }
            .navigationDestination(for: Place.self) { place in
                switch place {
                case .circle(let id):
                    CircleView(
                        id: id,
                        viewModel: viewModel,
                        onLists: { path.append(.lists(id)) },
                        onRename: { sheet = .renameCircle(id) },
                        onChangeName: { sheet = .changeName(id) }
                    )
                case .lists(let id):
                    ListsThatCountView(id: id, viewModel: viewModel)
                case .movie(let opening):
                    MoviePageScreen(opening: opening, apiClient: apiClient, onChange: { await viewModel.load() })
                case .plan(let id):
                    // Another plan can take this one's place, and is a new page.
                    PlanScreen(id: id, friends: viewModel).id(id)
                }
            }
        }
        // On the stack, so that a form can still say why it failed when the
        // circle's screen closes behind it.
        .sheet(item: $sheet) { form($0) }
        // At first too, because Siri can ask for a plan before this tab exists.
        .onChange(of: navigator?.friendsOpenings ?? 0, initial: true) { _, openings in
            // It runs again whenever the tab comes back to the front.
            guard openings != handledOpenings else { return }
            handledOpenings = openings
            path = navigator?.planToOpen.map { [.plan($0)] } ?? navigator?.circleToOpen.map { [.circle($0)] } ?? []
            navigator?.planToOpen = nil
            navigator?.circleToOpen = nil
        }
        .onChange(of: viewModel.circles.map(\.id)) { _, new in
            path = Self.path(path, whenCirclesChangeTo: new)
        }
        .onChange(of: viewModel.notice) { _, notice in
            if let notice { AccessibilityNotification.Announcement(notice).post() }
        }
        .onChange(of: viewModel.errorMessage) { _, message in
            if let message { AccessibilityNotification.Announcement(message).post() }
        }
    }

    /// Closes the screens of a circle that is gone, and what was opened from them.
    private static func path(_ path: [Place], whenCirclesChangeTo new: [FriendCircle.ID]) -> [Place] {
        if new.isEmpty { return [] }
        return Array(path.prefix { place in
            switch place {
            case .circle(let id), .lists(let id): new.contains(id)
            case .movie, .plan: true
            }
        })
    }

    @ViewBuilder private func form(_ sheet: Sheet) -> some View {
        switch sheet {
        case .start:
            StartCircleView { await viewModel.start(name: $0, memberName: $1) }
        case .join:
            JoinCircleView(friends: viewModel) { if let id = $0 { path = [.circle(id)] } }
        case .renameCircle(let id):
            CircleNameView(
                title: "Rename Circle", label: "Name", footer: "Everyone in the circle sees the new name.",
                limit: .circle, name: viewModel.circle(id)?.name ?? "", onSave: { await viewModel.rename(id, to: $0) }
            )
        case .changeName(let id):
            CircleNameView(
                title: "Change Your Name", label: "Your name", footer: "Friends in the circle see this name.",
                limit: .person, name: viewModel.circle(id)?.you?.name ?? "",
                onSave: { await viewModel.changeOwnName(in: id, to: $0) }
            )
        }
    }
}

/// The tab's content, apart from it so each state can be snapshot-tested.
struct FriendsContentView: View {
    let state: FriendsViewModel.State
    var notice: String?
    var errorMessage: String?
    var shared: [MovieInCommon]?
    var newIds: Set<Int> = []
    var sharedFailed = false
    /// The circle to ask about, if any.
    var listsQuestion: FriendCircle?
    var circlesWithListsOff: Set<FriendCircle.ID> = []
    var offersNotifications = false
    var plans: [MoviePlan]?
    var planNews: (MoviePlan) -> PlanNews? = { _ in nil }
    var plansFailed = false
    var today = WatchlistArrangement.day()
    var onStart: () -> Void = {}
    var onJoin: () -> Void = {}
    var onOpen: (FriendCircle.ID) -> Void = { _ in }
    var onInvite: (FriendCircle.ID) -> Void = { _ in }
    var onLists: (FriendCircle.ID) -> Void = { _ in }
    var onJustMyWatchlist: (FriendCircle.ID) -> Void = { _ in }
    var onTurnOnNotifications: () -> Void = {}
    var onNoNotifications: () -> Void = {}
    var onMovie: (Movie) -> Void = { _ in }
    var onPlan: (MoviePlan.ID) -> Void = { _ in }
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
        case .inCircles(let circles):
            list {
                Section {
                    ForEach(circles) { circle in
                        Button { onOpen(circle.id) } label: { CircleRow(circle: circle) }
                            .accessibilityIdentifier("friends.circle")
                    }
                    anotherCircle(isPossible: circles.count < FriendsViewModel.mostCircles)
                }
                // One question at a time.
                if let circle = listsQuestion {
                    ListsQuestionSection(
                        circleName: circles.count > 1 ? circle.name : nil,
                        onChoose: { onLists(circle.id) }, onDismiss: { onJustMyWatchlist(circle.id) }
                    )
                } else if offersNotifications {
                    NotificationsOfferSection(onTurnOn: onTurnOnNotifications, onNotNow: onNoNotifications)
                }
                PlansSection(
                    plans: plans ?? [], news: planNews,
                    circleName: { plan in
                        circles.count > 1 ? circles.first { $0.id == plan.circle.id }?.name ?? plan.circle.name : nil
                    },
                    loadFailed: plansFailed, onOpen: onPlan, onRetry: onRetry
                )
                SharedMoviesSection(
                    circles: circles, movies: shared, newIds: newIds, loadFailed: sharedFailed,
                    circlesWithListsOff: circlesWithListsOff, today: today,
                    onInvite: onInvite, onLists: onLists, onOpen: onMovie, onRetry: onRetry
                )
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

    @ViewBuilder private func anotherCircle(isPossible: Bool) -> some View {
        if isPossible {
            Menu {
                Button("Start a Circle", systemImage: "person.2", action: onStart)
                    .accessibilityIdentifier("friends.start")
                Button("Join with an Invite Link", systemImage: "link", action: onJoin)
                    .accessibilityIdentifier("friends.join")
            } label: {
                // Large text wraps, and a menu would center it.
                Text("Start or Join Another Circle").multilineTextAlignment(.leading)
            }
            .accessibilityIdentifier("friends.another")
        } else {
            Text(FriendsViewModel.tooManyMessage)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .accessibilityIdentifier("friends.too-many")
        }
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
            RowChevron()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(circle.name), \(circle.members.count == 1 ? "only you" : "\(circle.members.count) people")")
        .accessibilityAddTraits(.isButton)
    }
}

/// For a row that opens something but isn't a navigation link.
struct RowChevron: View {
    var body: some View {
        Image(systemName: "chevron.forward")
            .font(.footnote.bold())
            // Not `.tertiary`, which takes the button's blue.
            .foregroundStyle(Color(.tertiaryLabel))
            .accessibilityHidden(true)
    }
}

/// Friends' first letters in colored circles. The names are always nearby or in
/// a label, so VoiceOver skips these.
struct FriendInitials: View {
    struct Person {
        let name: String
        /// Their place in the circle, which sets the color.
        let place: Int
    }

    enum Size: CGFloat {
        case small = 26, regular = 30, large = 44

        var letter: CGFloat {
            switch self {
            case .small: 12
            case .regular: 14
            case .large: 20
            }
        }
    }

    let people: [Person]
    var size = Size.regular

    private static let shown = 5
    private static let colors: [Color] = [
        Color(red: 0, green: 0.39, blue: 0.78), Color(red: 0.54, green: 0.25, blue: 0.39),
        Color(red: 0.18, green: 0.42, blue: 0.37), Color(red: 0.49, green: 0.33, blue: 0.14),
        Color(red: 0.35, green: 0.31, blue: 0.6),
    ]

    init(people: [Person], size: Size = .regular) {
        self.people = people
        self.size = size
    }

    /// For a whole circle, longest in it first.
    init(names: [String], size: Size = .regular) {
        self.init(people: names.enumerated().map { Person(name: $1, place: $0) }, size: size)
    }

    var body: some View {
        HStack(spacing: 3) {
            ForEach(Array(people.prefix(Self.shown).enumerated()), id: \.offset) { _, person in
                bubble(String(person.name.prefix(1)).uppercased(), Self.colors[person.place % Self.colors.count])
            }
            if people.count > Self.shown { bubble("+\(people.count - Self.shown)", Color(white: 0.35)) }
        }
        .accessibilityHidden(true)
    }

    private func bubble(_ text: String, _ color: Color) -> some View {
        Text(verbatim: text)
            .font(.system(size: size.letter, weight: .semibold))
            .minimumScaleFactor(0.6)
            .foregroundStyle(.white)
            .frame(width: size.rawValue, height: size.rawValue)
            .background(color, in: .circle)
    }
}
