import SwiftUI

/// One plan, kept up to date with the list it is from.
struct PlanScreen: View {
    let id: MoviePlan.ID
    let friends: FriendsViewModel

    @State private var isPicking = false
    @State private var isCancelling = false
    @State private var isSettingUpCalendar = false
    @State private var adding: PlanDraft?
    /// The theater whose best seats are open.
    @State private var comparing: TheaterSeatNotes?
    @State private var isShown = false
    @Environment(FirstSteps.self) private var firstSteps: FirstSteps?
    @Environment(BestSeats.self) private var bestSeats: BestSeats?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase

    private var plans: MoviePlans { friends.plans }

    var body: some View {
        Group {
            if friends.planRead == .reading(id) {
                ProgressView()
            } else if let plan = plans.plan(id) {
                PlanContentView(
                    plan: plan, circle: friends.circle(plan.circle.id), namesCircle: friends.isInSeveral,
                    activity: plans.activity[id], problem: plans.problems[id],
                    hasCalendar: firstSteps?.hasCalendar == true,
                    onAnswer: { answer in Task { await plans.answer(id, answer) } },
                    onGoing: { going in Task { await plans.setGoing(going, in: id) } },
                    onPick: { isPicking = true },
                    onCalendar: { isSettingUpCalendar = true },
                    onBestSeats: { comparing = $0 }
                )
                .refreshable {
                    async let seats: Void? = plan.picked == nil ? nil : bestSeats?.load()
                    await plans.load()
                    _ = await seats
                }
                .toolbar {
                    if !plan.isOver {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button("Add Times", systemImage: "plus") { adding = plans.draft(addingTo: plan) }
                                .accessibilityIdentifier("plan.add")
                        }
                    }
                    if plan.canManage { ToolbarItem(placement: .topBarTrailing) { menu(plan) } }
                }
                .alert("Cancel this plan?", isPresented: $isCancelling) {
                    Button("Cancel Plan", role: .destructive) {
                        Task { if await plans.cancel(id) { dismiss() } }
                    }
                    Button("Keep Plan", role: .cancel) {}
                } message: {
                    Text(verbatim: plan.cancelText)
                }
            } else if friends.planRead == .failed(id) {
                failed { await friends.read(plan: id) }
            } else if plans.plans == nil, friends.state != .noCircle {
                // Siri can open a plan before the app has loaded any.
                if friends.state == .failed || plans.loadFailed {
                    failed { await friends.load() }
                } else {
                    ProgressView()
                }
            } else {
                ContentUnavailableView(
                    "This Plan Isn’t Available", systemImage: "calendar",
                    description: Text("It may be over, or it was cancelled.")
                )
            }
        }
        .navigationTitle("Plan")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $isPicking) {
            PickTimeView(id: id, friends: friends)
        }
        .onChange(of: plans.problems[id]) { _, problem in
            if let problem { AccessibilityNotification.Announcement(problem).post() }
        }
        .sheet(item: $adding) { draft in
            NavigationStack { PlanTimesView(draft: draft, friends: friends) }
        }
        .sheet(isPresented: $isSettingUpCalendar) {
            NavigationStack {
                CalendarSubscriptionView(apiClient: friends.apiClient)
                    .toolbar { ToolbarItem(placement: .topBarTrailing) { SheetCloseButton() } }
            }
            .closesWhenNavigating()
        }
        .sheet(item: $comparing) { theater in
            if let bestSeats {
                NavigationStack {
                    TheaterSeatsView(bestSeats: bestSeats, theaterId: theater.id, theaterName: theater.name)
                        .toolbar { ToolbarItem(placement: .topBarTrailing) { SheetCloseButton() } }
                }
                .closesWhenNavigating()
            }
        }
        // Only a picked time shows them.
        .task(id: plans.plan(id)?.pickedTimeId) {
            if plans.plan(id)?.pickedTimeId != nil { await bestSeats?.load() }
        }
        // Not while another tab is in front.
        .onChange(of: isShown ? plans.plan(id) : nil, initial: true) { _, plan in
            if plan != nil { plans.looked(at: id) }
        }
        // Also when the app comes back with the plan still open.
        .onChange(of: isShown && scenePhase == .active, initial: true) { _, isLooking in
            if isLooking { plans.onOpened(id) }
        }
        .onAppear {
            isShown = true
            plans.appeared(id)
        }
        .onDisappear {
            isShown = false
            plans.disappeared(id)
            plans.forgetProblem(id)
        }
    }

    private func failed(retry: @escaping () async -> Void) -> some View {
        ContentUnavailableView {
            Label("Couldn’t Load This Plan", systemImage: "calendar")
        } actions: {
            Button("Retry") { Task { await retry() } }
        }
    }

    private func menu(_ plan: MoviePlan) -> some View {
        Menu("More", systemImage: "ellipsis") {
            if plan.pickedTimeId != nil, plan.canPick {
                Button("Change the Time", systemImage: "calendar") { isPicking = true }
            }
            Button("Cancel Plan", systemImage: "trash", role: .destructive) { isCancelling = true }
        }
        .disabled(plans.activity[id] != nil)
        .accessibilityIdentifier("plan.more")
    }
}

/// The plan's times and answers, or the picked time and who is going. Apart from
/// the loading so it can be snapshot-tested.
struct PlanContentView: View {
    let plan: MoviePlan
    let circle: FriendCircle?
    /// Whether to say which circle it is with.
    var namesCircle = false
    var activity: MoviePlans.Activity?
    var problem: String?
    var hasCalendar = false
    var onAnswer: (PlanAnswer) -> Void = { _ in }
    var onGoing: (Bool) -> Void = { _ in }
    var onPick: () -> Void = {}
    var onCalendar: () -> Void = {}
    var onBestSeats: (TheaterSeatNotes) -> Void = { _ in }

    @Environment(BestSeats.self) private var bestSeats: BestSeats?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        List {
            if let problem, typeSize.isAccessibilitySize { Section { PlanProblem(text: problem) } }
            if let picked = plan.picked { set(picked) } else { answers }
            if !plan.credits.isEmpty {
                Section { ShowtimesCredits(credits: plan.credits) }
                    .font(.subheadline)
            }
            // At the largest sizes a bar would cover most of the screen.
            if hasActions, typeSize.isAccessibilitySize { Section { actions } }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if hasActions || problem != nil, !typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 10) {
                    // Here it's in sight however far down the list is.
                    if let problem { PlanProblem(text: problem) }
                    if hasActions { actions }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(EdgeInsets(top: 10, leading: 20, bottom: 12, trailing: 20))
                .background(.bar)
            }
        }
    }

    @ViewBuilder private var circleName: some View {
        if namesCircle {
            let name = circle?.name ?? plan.circle.name
            Label { Text(verbatim: name) } icon: { Image(systemName: "person.2") }
                .accessibilityLabel("With \(name)")
                .accessibilityIdentifier("plan.circle")
        }
    }

    // MARK: - Before a time is picked

    @ViewBuilder private var answers: some View {
        Section {
            MovieRow(movie: plan.movie) {} control: {}
            circleName
            ForEach(plan.answerSentences, id: \.self) { Text(verbatim: $0) }
        }
        if plan.canAnswer {
            Section {} footer: {
                VStack(alignment: .leading, spacing: 4) {
                    Text(plan.you?.answer == .notThisTime
                        ? "You said not this time. Tap a time if you change your mind." : "Tap every time you’re in for.")
                        .font(.headline)
                        .foregroundStyle(Color.primary)
                    Text("It’s not a promise. You can change your mind later, even after a time is picked.")
                }
            }
        }
        PlanDays(times: plan.times) { time in
            let isMarked = plan.isMarked(time)
            PlanTimeButton(
                plan: plan, time: time, circle: circle, symbol: isMarked ? "checkmark.circle.fill" : "circle",
                color: .planGreen, isOn: isMarked, isShown: plan.canAnswer
            ) { onAnswer(plan.answer(tapping: time)) }
                .disabled(!plan.canMark(time) || activity == .changing)
        }
    }

    // MARK: - After

    @ViewBuilder private func set(_ time: MoviePlan.Time) -> some View {
        let isGoing = plan.you?.going == true
        Section {
            Label(plan.goingText, systemImage: isGoing ? "checkmark.circle.fill" : "calendar")
                .font(.headline)
                .foregroundStyle(isGoing ? Color.planGreen : .secondary)
            MovieRow(movie: plan.movie) {} control: {}
            circleName
            VStack(alignment: .leading, spacing: 2) {
                Text(TheaterClock.text(time.startsAt, "EEEE, MMMM d"))
                Text(TheaterClock.text(time.startsAt, "h:mm a"))
                Group {
                    Text(verbatim: time.place)
                    if let auditorium = Auditorium.name(time.auditorium) { Text("Auditorium \(auditorium)") }
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
            }
            .font(.title3.weight(.semibold))
            .accessibilityElement(children: .combine)
            if !time.isPast { seats(time) }
            if isGoing, !time.isPast, let link = time.ticketsLink {
                Link(destination: link) { Text("Get Tickets").font(.headline).frame(maxWidth: .infinity) }
                    .controlSize(.large)
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.capsule)
                    .accessibilityHint("Opens in your browser")
                    .accessibilityIdentifier("plan.tickets")
            }
        }
        // Without an answer, they could have notes for this theater.
        if let bestSeats, !bestSeats.isLoaded, bestSeats.loadError != nil, !time.isPast {
            BestSeatsLoadRows(bestSeats: bestSeats)
        }
        if isGoing, !time.isPast { calendar }
        Section("Who’s going") {
            ForEach(plan.goingFirst) { person in
                let layout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
                layout {
                    FriendInitials(people: circle.initials(of: [(person.id, person.name)]))
                    Text(verbatim: person.shownName).frame(maxWidth: .infinity, alignment: .leading)
                    Text(person.goingText).font(.subheadline).foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    /// The person's own, on a page that is otherwise shared.
    @ViewBuilder private func seats(_ time: MoviePlan.Time) -> some View {
        switch bestSeats?.forPlan(time) {
        case .rows(let note):
            VStack(alignment: .leading, spacing: 2) {
                Text(note.rowsText).font(.headline)
                Text("Your best seats. Only you can see this.").font(.subheadline).foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("plan.seats")
        case .choices(let theater):
            Button { onBestSeats(theater) } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Best Seats").font(.headline)
                    Text("We don’t know the auditorium. See your rows in each one. Only you can see them.")
                        .font(.subheadline)
                        .foregroundStyle(Color.secondary)
                }
                .multilineTextAlignment(.leading)
            }
            .accessibilityIdentifier("plan.best-seats")
        case nil:
            EmptyView()
        }
    }

    private var calendar: some View {
        Section {
            if hasCalendar {
                Label("In your MovieCal calendar", systemImage: "calendar")
            } else {
                Button("Set Up Your MovieCal Calendar", systemImage: "calendar.badge.plus", action: onCalendar)
                    .accessibilityIdentifier("plan.calendar")
            }
        } footer: {
            Text(hasCalendar
                ? "Calendar apps can take hours to show a new time."
                : "This time is in it while you’re going. Calendar apps can take hours to show a new time.")
        }
    }

    // MARK: - Actions

    private var canPickFirst: Bool { plan.pickedTimeId == nil && plan.canPick }
    private var hasActions: Bool { plan.canAnswer || canPickFirst || plan.canJoin || plan.canDropOut }

    private var actions: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) { buttons.lineLimit(1) }
            VStack(spacing: 10) { buttons }
        }
        .font(.headline)
        .controlSize(.large)
        .buttonBorderShape(.capsule)
        // A bordered button has no color of its own.
        .tint(Color.accentColor)
    }

    @ViewBuilder private var buttons: some View {
        if plan.canAnswer {
            let isOn = plan.you?.answer == .notThisTime
            Button { onAnswer(PlanAnswer(notThisTime: !isOn)) } label: {
                HStack {
                    if isOn { Image(systemName: "checkmark").accessibilityHidden(true) }
                    Text("Not This Time")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .accessibilityAddTraits(isOn ? .isSelected : [])
            .accessibilityIdentifier("plan.not-this-time")
            .disabled(activity == .changing)
        }
        if canPickFirst {
            Button(action: onPick) { Text("Pick the Time").frame(maxWidth: .infinity) }
                .buttonStyle(.borderedProminent)
                .accessibilityIdentifier("plan.pick")
                .disabled(activity != nil)
        }
        if plan.canDropOut {
            Button { onGoing(false) } label: { Text("I Can’t Make It").frame(maxWidth: .infinity) }
                .buttonStyle(.bordered)
                .accessibilityIdentifier("plan.drop-out")
                .disabled(activity != nil)
        }
        if plan.canJoin {
            Button { onGoing(true) } label: { Text("I’m Going").frame(maxWidth: .infinity) }
                .buttonStyle(.bordered)
                .accessibilityIdentifier("plan.join")
                .disabled(activity != nil)
        }
    }
}

private extension Color {
    /// Dark enough to read as text on white.
    static let planGreen = Color(uiColor: UIColor {
        $0.userInterfaceStyle == .dark ? .systemGreen : UIColor(red: 0.12, green: 0.48, blue: 0.21, alpha: 1)
    })
}

struct PlanProblem: View {
    let text: String

    var body: some View {
        Label(text, systemImage: "exclamationmark.triangle")
            .foregroundStyle(.red)
            .accessibilityIdentifier("plan.problem")
    }
}

/// A section for each day.
struct PlanDays<Row: View>: View {
    let times: [MoviePlan.Time]
    @ViewBuilder let row: (MoviePlan.Time) -> Row

    var body: some View {
        let days = times.map(\.day).reduce(into: [String]()) { if $0.last != $1 { $0.append($1) } }
        ForEach(days, id: \.self) { day in
            Section(TheaterClock.text(day, "EEEE, MMMM d")) {
                ForEach(times.filter { $0.day == day }, content: row)
            }
        }
    }
}

/// A time with its theater, who marked it, and a circle to tap.
struct PlanTimeButton: View {
    let plan: MoviePlan
    let time: MoviePlan.Time
    let circle: FriendCircle?
    let symbol: String
    let color: Color
    let isOn: Bool
    /// Whether there is a circle at all.
    var isShown = true
    let action: () -> Void

    var body: some View {
        let marked = plan.marked(time)
        let names = marked.map(\.shownName).inWords
        let when = TheaterClock.text(time.startsAt, "h:mm a")
        Button(action: action) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(time.isPast ? "\(when) · Started" : when).font(.headline)
                    Text(verbatim: time.place).font(.subheadline).foregroundStyle(.secondary)
                    if !marked.isEmpty {
                        FriendNames(
                            names: names, people: circle.initials(of: marked.map { ($0.id, $0.name) }), size: .small
                        )
                        .padding(.top, 5)
                    }
                }
                .foregroundStyle(Color.primary)
                .frame(maxWidth: .infinity, alignment: .leading)
                if isShown {
                    Image(systemName: symbol)
                        .font(.title)
                        .fontWeight(isOn ? .regular : .light)
                        .foregroundStyle(isOn ? color : .secondary)
                }
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([when, time.isPast ? "started" : nil, time.place].compactMap { $0 }.joined(separator: ", "))
        .accessibilityValue(marked.isEmpty ? "Nobody has marked it" : "Marked by \(names)")
        .accessibilityAddTraits(isShown ? isOn ? [.isButton, .isSelected] : .isButton : [])
        .accessibilityIdentifier("plan.time-\(time.id)")
    }
}
