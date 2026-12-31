import SwiftUI

/// Tonight's vote on a shared list, kept up to date while it is open.
struct VoteScreen: View {
    let tonight: TonightsVote

    @State private var isStartingOver = false
    @Environment(\.scenePhase) private var scenePhase
    @Environment(AppNavigator.self) private var navigator: AppNavigator?

    private struct Visit: Equatable {
        let isActive: Bool
        /// Opening the vote while it is on screen changes nothing else.
        let arrivals: Int?
    }

    var body: some View {
        VoteContentView(tonight: tonight)
            .navigationTitle("Pick for Tonight")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if tonight.canStartOver {
                    ToolbarItem(placement: .secondaryAction) {
                        Button("Start Over", systemImage: "arrow.counterclockwise") { isStartingOver = true }
                            .disabled(tonight.isBusy)
                            .accessibilityIdentifier("vote.start-over")
                    }
                }
            }
            .alert("Start Over?", isPresented: $isStartingOver) {
                Button("Start Over", role: .destructive) { Task { await tonight.startOver() } }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text(tonight.onePhone == nil
                    ? "This ends the vote for everyone in it and deletes the answers."
                    : "This deletes the answers on this phone.")
            }
            .onAppear { tonight.appeared() }
            .onDisappear { tonight.disappeared() }
            .task(id: Visit(isActive: scenePhase == .active, arrivals: navigator?.arrivals)) {
                if scenePhase == .active { await tonight.load() }
            }
            .task(id: scenePhase == .active && tonight.isFollowing) {
                if scenePhase == .active, tonight.isFollowing { await tonight.follow() }
            }
    }
}

/// Every step of the vote. Apart from the loading so it can be snapshot-tested.
struct VoteContentView: View {
    let tonight: TonightsVote

    var body: some View {
        Group {
            switch tonight.step {
            case .loading:
                ProgressView()
            case .failed:
                ContentUnavailableView {
                    Label("Couldn’t Load the Vote", systemImage: "exclamationmark.triangle")
                } actions: {
                    Button("Retry") { Task { await tonight.load() } }
                }
            case .gone:
                ContentUnavailableView(
                    "List Unavailable", systemImage: "lock",
                    description: Text("This list was removed or you no longer have access.")
                )
            case .name: VoteNameView(tonight: tonight)
            case .setUp: VoteSetUpView(tonight: tonight)
            case .notAsked:
                ContentUnavailableView(
                    "A Vote Is Open", systemImage: "popcorn",
                    description: Text("\(tonight.voters.names) are choosing a movie. You weren’t asked this time.")
                )
            case .handOver(let person): VoteHandOverView(tonight: tonight, person: person)
            // A new view for each movie starts at the top, and VoiceOver on its title.
            case .movie(let ballot): VoteMovieView(tonight: tonight, ballot: ballot).id(ballot.current?.id)
            case .waiting: VoteWaitingView(tonight: tonight)
            // Another vote's result starts again, without what was crossed out in the last.
            case .result(let result): VoteResultView(tonight: tonight, result: result).id(tonight.vote?.id)
            case .ranOut:
                ContentUnavailableView(
                    "Nothing Left Tonight", systemImage: "popcorn",
                    description: Text("The last showing of every movie in this vote has started. Start over to vote again.")
                )
            }
        }
        .disabled(tonight.isBusy)
        .onChange(of: notice) { _, notice in
            if let notice { AccessibilityNotification.Announcement(notice).post() }
        }
    }

    private var notice: String? { tonight.notice }
}

private extension TonightsVote {
    var notice: String? {
        cantSave ? "We couldn’t save your last answer. Keep MovieCal open, and we’ll keep trying." : message
    }
}

/// Content with large buttons under it, which stay in sight unless the text is so
/// large that they would cover it.
struct VotePage<Content: View, Actions: View>: View {
    let tonight: TonightsVote
    @ViewBuilder let content: Content
    @ViewBuilder let actions: Actions

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        List {
            if let notice = tonight.notice {
                Section {
                    Label(notice, systemImage: "exclamationmark.circle")
                        .accessibilityIdentifier("vote.notice")
                }
            }
            content
            if typeSize.isAccessibilitySize {
                Section { buttons }
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: 6, leading: 0, bottom: 6, trailing: 0))
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !typeSize.isAccessibilitySize {
                VStack(spacing: 10) { buttons }
                    .padding(EdgeInsets(top: 10, leading: 20, bottom: 12, trailing: 20))
                    .background(.bar)
            }
        }
    }

    private var buttons: some View {
        actions
            .font(.headline)
            .controlSize(.large)
            .buttonBorderShape(.capsule)
    }
}

struct VoteButton: View {
    let title: String
    var isMain = false
    var isOn = false
    let action: () -> Void

    var body: some View {
        let button = Button(action: action) {
            HStack {
                if isOn { Image(systemName: "checkmark").accessibilityHidden(true) }
                Text(title)
            }
            .frame(maxWidth: .infinity)
        }
        .accessibilityAddTraits(isOn ? .isSelected : [])
        if isMain { button.buttonStyle(.borderedProminent) } else { button.buttonStyle(.bordered).tint(.accentColor) }
    }
}

/// Centered on the page, without a row's background.
struct VoteHeading: View {
    let title: String
    let detail: String

    var body: some View {
        VStack(spacing: 6) {
            Text(verbatim: title).font(.title2.bold()).accessibilityAddTraits(.isHeader)
            Text(verbatim: detail).foregroundStyle(.secondary)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .listRowBackground(Color.clear)
    }
}

// MARK: - Before the vote

private struct VoteNameView: View {
    let tonight: TonightsVote

    @State private var name = ""

    var body: some View {
        Form {
            Section {
                CircleNameField(label: "Your name", limit: .person, name: $name)
                    .accessibilityIdentifier("vote.name")
            } header: {
                Text("What should the others call you?")
            } footer: {
                Text("Everyone on this list sees this name when you choose a movie together. They don’t see your email.")
            }
            Section {
                FormProblem(message: tonight.message)
                FormButton(title: "Continue", working: "Saving…", isWorking: tonight.isBusy) {
                    await tonight.setName(name.trimmingCharacters(in: .whitespacesAndNewlines))
                }
                .disabled(!CircleNameLimit.person.allows(name))
                .accessibilityIdentifier("vote.save-name")
            }
            .listRowBackground(Color.clear)
        }
    }
}

private struct VoteSetUpView: View {
    let tonight: TonightsVote

    @State private var absent: Set<VotePerson.ID> = []
    @State private var isOnOnePhone = false

    private var others: [VotePerson] { tonight.people.filter { !$0.isYou } }
    private var watching: [VotePerson] { others.filter { !absent.contains($0.id) } }

    var body: some View {
        if others.isEmpty {
            ContentUnavailableView(
                "Nobody to Vote With Yet", systemImage: "person.2",
                description: Text("You can vote once someone else is on this list.")
            )
        } else {
            VotePage(tonight: tonight) {
                Section {
                    ForEach(tonight.people.filter(\.isYou)) { Text("\($0.name ?? "You") (You)") }
                    ForEach(others) { person in
                        Toggle(isOn: isWatching(person)) { Text(verbatim: person.name ?? "Someone with no name yet") }
                            .accessibilityIdentifier("vote.person-\(person.id)")
                    }
                } header: {
                    Text("Who’s watching?")
                } footer: {
                    if watching.isEmpty { Text("Choose at least one other person.") }
                }
                Section {
                    Picker("How to vote", selection: $isOnOnePhone) {
                        Text("On our own phones").tag(false)
                        Text("Pass one phone around").tag(true)
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                } header: {
                    Text("How do you want to vote?")
                } footer: {
                    Text(isOnOnePhone
                        ? "You take turns on this phone. The answers stay on it."
                        : "Each of you votes in MovieCal. You all see the result once everyone has finished.")
                }
            } actions: {
                VoteButton(title: "Start", isMain: true) {
                    Task { await tonight.start(with: watching, onOnePhone: isOnOnePhone) }
                }
                .disabled(watching.isEmpty)
                .accessibilityIdentifier("vote.start")
            }
        }
    }

    private func isWatching(_ person: VotePerson) -> Binding<Bool> {
        Binding { !absent.contains(person.id) } set: { isOn in
            if isOn { absent.remove(person.id) } else { absent.insert(person.id) }
        }
    }
}

// MARK: - Voting

private struct VoteHandOverView: View {
    let tonight: TonightsVote
    let person: VotePerson

    var body: some View {
        VotePage(tonight: tonight) {
            VoteHeading(
                title: person.name.map { "Pass the Phone to \($0)" } ?? "Pass the Phone to the Next Person",
                detail: "Everyone answers by themselves. You see the result together at the end."
            )
            .padding(.top, 60)
        } actions: {
            VoteButton(title: person.name.map { "I’m \($0)" } ?? "I Have the Phone", isMain: true, action: tonight.takePhone)
                .accessibilityIdentifier("vote.take-phone")
        }
        .id(person.id)
    }
}

private struct VoteMovieView: View {
    let tonight: TonightsVote
    let ballot: VoteBallot

    @Environment(\.dynamicTypeSize) private var typeSize
    @AccessibilityFocusState private var isOnTitle: Bool

    var body: some View {
        // Measured around the list: a row doesn't grow when its poster does.
        GeometryReader { page($0.size.height) }
    }

    @ViewBuilder private func page(_ height: CGFloat) -> some View {
        if let index = ballot.index {
            let offered = ballot.movies[index]
            VotePage(tonight: tonight) {
                VStack(spacing: 8) {
                    Text("\(index + 1) of \(ballot.movies.count)")
                        .foregroundStyle(.secondary)
                    AsyncImage(url: offered.movie.largePosterURL) { phase in
                        if let image = phase.image {
                            image.resizable().aspectRatio(contentMode: .fit)
                        } else {
                            Image(systemName: "film")
                                .font(.largeTitle)
                                .foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                                .background(Color(.secondarySystemFill))
                        }
                    }
                    .aspectRatio(2 / 3, contentMode: .fit)
                    .clipShape(.rect(cornerRadius: 12))
                    .frame(height: typeSize.isAccessibilitySize ? 150 : min(300, max(150, height * 0.36)))
                    .accessibilityHidden(true)
                    Text(verbatim: offered.movie.title)
                        .font(.title2.bold())
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityFocused($isOnTitle)
                    if !facts(offered, .narrow).isEmpty {
                        Text(verbatim: facts(offered, .narrow))
                            .foregroundStyle(.secondary)
                            .accessibilityLabel(facts(offered, .wide))
                    }
                }
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            } actions: {
                ForEach(VoteAnswer.allCases, id: \.self) { answer in
                    VoteButton(title: answer.label, isMain: answer == .yes, isOn: ballot.answers[offered.id] == answer) {
                        tonight.answer(answer)
                    }
                    .accessibilityIdentifier("vote.\(answer.rawValue)")
                }
            }
            .toolbar {
                if ballot.previous != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("Previous Movie", systemImage: "arrow.uturn.backward", action: tonight.goBack)
                            .accessibilityIdentifier("vote.previous")
                    }
                }
            }
            .onAppear { isOnTitle = true }
        }
    }

    private func facts(_ offered: OfferedMovie, _ width: Duration.UnitsFormatStyle.UnitWidth) -> String {
        [MovieDetails.runtime(offered.runtimeMinutes, width), offered.genres.first].compactMap { $0 }
            .joined(separator: " · ")
    }
}

private struct VoteWaitingView: View {
    let tonight: TonightsVote

    var body: some View {
        let unfinished = tonight.voters.filter { !$0.isYou && !$0.hasFinished }
        VotePage(tonight: tonight) {
            VoteHeading(
                title: unfinished.isEmpty ? "Saving Your Answers" : "Waiting for \(unfinished.names)",
                detail: "The result shows here once everyone has finished."
            )
            Section {
                ForEach(tonight.voters) { person in
                    let isDone = person.isYou || person.hasFinished
                    LabeledContent {
                        Text(isDone ? "Finished" : "Still answering")
                    } label: {
                        Text(verbatim: person.isYou ? "You" : person.name ?? "Someone with no name yet")
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            VoteNotificationsOffer(tonight: tonight)
        } actions: {
            VoteButton(title: "Change My Answers", action: tonight.goBack)
                .accessibilityIdentifier("vote.change")
        }
    }
}

/// Only for someone who has just answered everything, and until they choose.
private struct VoteNotificationsOffer: View {
    let tonight: TonightsVote

    @Environment(PlanNotifications.self) private var notifications: PlanNotifications?

    var body: some View {
        if let notifications, notifications.shouldOffer, tonight.onePhone == nil {
            NotificationsOfferSection(
                title: "Know when it’s time to vote",
                detail: "Get a notification when someone starts a vote on a shared list, or the result is ready.",
                place: "vote",
                onTurnOn: { Task { await notifications.turnOn() } },
                onNotNow: { notifications.turnOff() }
            )
        }
    }
}

// MARK: - The result

private struct VoteResultView: View {
    let tonight: TonightsVote
    let result: VoteResult

    /// The movie the person tapped. Otherwise the pick, or the best one.
    @State private var tapped: Int?
    /// Only while people cross movies out here.
    @State private var crossing: CrossingOut?

    private var pickedId: Int? { tonight.pick?.movie.tmdbId }

    private var chosen: Int? {
        let ids = result.suitable.map(\.tmdbId)
        return [tapped, pickedId].compactMap { $0 }.first(where: ids.contains) ?? ids.first
    }

    var body: some View {
        if let crossing {
            VoteCrossingOutView(tonight: tonight, crossing: crossing) { self.crossing = $0 } onClose: {
                self.crossing = nil
                // The result shows the pick, if there is one now.
                tapped = nil
            }
        } else {
            page
        }
    }

    private var page: some View {
        VotePage(tonight: tonight) {
            if result.suitable.isEmpty {
                VoteHeading(
                    title: "Nothing Suits Everyone",
                    detail: "Each of these movies got a “Not Tonight”. You can go on with more movies from the list."
                )
                .padding(.top, 60)
            } else {
                VoteHeading(title: "Best for Tonight", detail: "Everyone has answered.")
                Section {
                    ForEach(result.suitable, id: \.tmdbId) { total in
                        if let offered = tonight.movies.first(where: { $0.id == total.tmdbId }) { row(offered, total) }
                    }
                } footer: {
                    let others = result.movies.count - result.suitable.count
                    if others > 0 {
                        Text("\(others) other \(others == 1 ? "movie" : "movies") didn’t suit everyone.")
                    }
                }
            }
            VoteNotificationsOffer(tonight: tonight)
        } actions: {
            if let chosen {
                let isPicked = chosen == pickedId
                VoteButton(title: isPicked ? "Tonight’s Pick" : "Watch This One", isMain: true, isOn: isPicked) {
                    Task { await tonight.choose(chosen) }
                }
                .disabled(isPicked)
                .accessibilityHint(isPicked ? "" : tonight.movies.first { $0.id == chosen }?.movie.title ?? "")
                .accessibilityIdentifier("vote.watch")
            }
            if let new = CrossingOut(people: tonight.voters, movies: tonight.movies, result: result) {
                VoteButton(title: "Cross Them Out") { crossing = new }
                    .accessibilityHint("Take turns on this phone until one movie is left")
                    .accessibilityIdentifier("vote.cross-out")
            }
            VoteButton(title: "Try 8 More", isMain: chosen == nil) { Task { await tonight.addMore() } }
                .accessibilityIdentifier("vote.more")
        }
    }

    private func row(_ offered: OfferedMovie, _ total: VoteResult.Total) -> some View {
        let isChosen = total.tmdbId == chosen
        return Button { tapped = total.tmdbId } label: {
            MovieRow(movie: offered.movie, date: Text(verbatim: total.text)) {
                if let place = offered.place {
                    Text(verbatim: place.text).font(.subheadline).foregroundStyle(.secondary)
                }
                if total.tmdbId == pickedId {
                    // Not a label, which a list would indent and start its line at.
                    Text("\(Image(systemName: "popcorn.fill")) Tonight’s pick")
                        .font(.subheadline)
                        .foregroundStyle(.tint)
                        .accessibilityLabel("Tonight’s pick")
                }
            } control: {
                MovieRowSymbol(
                    name: isChosen ? "checkmark.circle.fill" : "circle", style: .plain,
                    color: isChosen ? .accentColor : .secondary
                )
            }
            .foregroundStyle(Color.primary)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isChosen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("vote.result-\(total.tmdbId)")
    }
}
