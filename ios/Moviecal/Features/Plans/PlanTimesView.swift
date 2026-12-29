import SwiftUI

/// What the movie page opens: a plan being made, or the one already running.
enum PlanSheet: Identifiable {
    case make(PlanDraft)
    case see(MoviePlan.ID)

    var id: String {
        switch self {
        case .make(let draft): draft.id
        case .see(let id): id
        }
    }
}

struct PlanSheetView: View {
    let sheet: PlanSheet
    let friends: FriendsViewModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            switch sheet {
            case .make(let draft):
                PlanTimesView(draft: draft, friends: friends)
            case .see(let id):
                PlanScreen(id: id, friends: friends)
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
                    }
                    .closesWhenNavigating()
            }
        }
    }
}

/// Choosing times and asking. Closing it keeps the choices until they are asked about.
struct PlanTimesView: View {
    let draft: PlanDraft
    let friends: FriendsViewModel

    private enum Sheet: Int, Identifiable {
        case typeTime, people
        var id: Int { rawValue }
    }

    @State private var sheet: Sheet?
    @Environment(\.dismiss) private var dismiss

    private var circle: FriendCircle? { friends.circle(draft.circleId) }

    var body: some View {
        Group {
            if let plan = draft.plan, draft.existing == nil {
                TellFriendsView(
                    title: "You asked \(plan.friends.map(\.name).inWords)",
                    text: "\(MoviePlan.notifiesText) \(TellFriendsView.groupChatText) The plan is on the Friends tab.",
                    message: draft.message
                ) { dismiss() }
            } else {
                PlanTimesContentView(
                    draft: draft, circle: circle, namesCircle: friends.isInSeveral, onTypeTime: { sheet = .typeTime },
                    onPeople: { sheet = .people }
                )
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close") { dismiss() }.disabled(draft.isAsking)
                    }
                }
            }
        }
        .navigationTitle(draft.existing == nil ? "Plan a Time" : "Add Times")
        .navigationBarTitleDisplayMode(.inline)
        .interactiveDismissDisabled(draft.isAsking)
        .makesWayForInvite(hasUnsavedWork: draft.plan == nil && (draft.isAsking || sheet != nil || !draft.chosen.isEmpty))
        .sheet(item: $sheet) { sheet in
            NavigationStack {
                switch sheet {
                case .typeTime: TypeTimeView(date: draft.suggestedTime) { draft.add(theater: $0, at: $1) }
                case .people: WhoToAskView(draft: draft, circleName: friends.isInSeveral ? circle?.name : nil)
                }
            }
        }
        .task(id: draft.showtimes?.search) {
            guard let showtimes = draft.showtimes, showtimes.search != nil, showtimes.state == .loading else { return }
            await showtimes.load()
            if !Task.isCancelled { AccessibilityNotification.Announcement(showtimes.statusText).post() }
        }
        .onChange(of: draft.errorMessage) { _, message in
            if let message { AccessibilityNotification.Announcement(message).post() }
        }
        .onChange(of: draft.plan == nil) {
            if draft.existing == nil { AccessibilityNotification.ScreenChanged().post() } else { dismiss() }
        }
    }
}

/// The picker's content, apart from the loading so it can be snapshot-tested.
struct PlanTimesContentView: View {
    let draft: PlanDraft
    let circle: FriendCircle?
    /// Whether to say which circle it is with.
    var namesCircle = false
    var onTypeTime: () -> Void = {}
    var onPeople: () -> Void = {}

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Form {
            Section {
                VStack(spacing: 2) {
                    Text(verbatim: draft.movie.title).font(.headline)
                    if namesCircle, let circle {
                        Text(verbatim: "With \(circle.name)").accessibilityIdentifier("plan.circle")
                    }
                    if draft.showtimes != nil {
                        Text("Tap the times worth asking about.").foregroundStyle(.secondary)
                    }
                }
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
            if let showtimes = draft.showtimes {
                if showtimes.isEditingZip {
                    ShowtimesZipSection(viewModel: showtimes)
                } else {
                    days(showtimes)
                    ShowtimesResults(viewModel: showtimes) { theater(at: $0, on: showtimes.date) }
                }
            }
            Section {
                if let text = draft.noShowtimesText { Text(text) }
                Button("Type In a Time", action: onTypeTime)
                    .accessibilityIdentifier("plan.type-time")
                if let showtimes = draft.showtimes, !showtimes.isEditingZip {
                    Button("Change ZIP (\(showtimes.search?.zip ?? ""))") { showtimes.editZip() }
                        .accessibilityLabel("Change ZIP code")
                        .accessibilityValue(Text(showtimes.search?.zip ?? "").speechSpellsOutCharacters())
                }
            }
            if !draft.chosen.isEmpty {
                Section(draft.existing == nil ? "Times you’ll ask about" : "Times you’ll add") {
                    ForEach(draft.chosen) { chosen($0) }
                }
            }
            // At the largest sizes a bar would cover most of the screen.
            if typeSize.isAccessibilitySize { Section { asking } }
        }
        .disabled(draft.isAsking)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !typeSize.isAccessibilitySize {
                asking
                    .padding(EdgeInsets(top: 10, leading: 20, bottom: 12, trailing: 20))
                    .background(.bar)
            }
        }
    }

    // MARK: - Days and theaters

    private func days(_ showtimes: ShowtimesViewModel) -> some View {
        Section {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(draft.days, id: \.self) { day in
                        PlanDayButton(day: day, isShown: day == showtimes.date, count: draft.count(on: day)) {
                            showtimes.changeDate(day)
                        }
                    }
                }
            }
            // Clear of the row's rounded corners, which would cut the first day off.
            .contentMargins(4, for: .scrollContent)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())
        }
    }

    private func theater(at theater: TheaterShowtimes, on day: String) -> some View {
        TheaterTimes(theater: theater) { showing in
            let time = draft.time(for: showing, at: theater)
            let isChosen = draft.isChosen(time)
            let text = showing.timeText(on: day)
            let problem = draft.isOffered(time) ? "In the plan"
                : showing.soldOut ? "Sold out" : draft.isPast(showing.startsAt) ? "Started" : nil
            Button { draft.toggle(time) } label: {
                ShowtimeChip(time: [text, problem].compactMap { $0 }.joined(separator: " · "), format: showing.format)
                    .fontWeight(isChosen ? .semibold : nil)
                    .foregroundStyle(isChosen ? Color.white : problem == nil ? .primary : .secondary)
                    .background(isChosen ? Color.accentColor : Color(.secondarySystemFill), in: .rect(cornerRadius: 8))
            }
            .disabled(problem != nil && !isChosen)
            .accessibilityLabel([text, showing.format, problem].compactMap { $0 }.joined(separator: ", "))
            .accessibilityAddTraits(isChosen ? .isSelected : [])
        } footer: {}
    }

    private func chosen(_ time: NewPlanTime) -> some View {
        let when = TheaterClock.text(time.startsAt, "EEE, MMM d, h:mm a")
        return HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(when)
                Text(verbatim: time.place).font(.subheadline).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            Button { draft.remove(time) } label: {
                Image(systemName: "minus.circle.fill")
                    .font(.title3)
                    .foregroundStyle(.red)
                    .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Remove \(when), \(time.place)")
        }
    }

    // MARK: - Asking

    private var asking: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let message = draft.errorMessage {
                Label(message, systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.red)
                    .accessibilityIdentifier("plan.error")
            }
            if draft.existing == nil { people }
            Button { Task { await draft.ask() } } label: {
                Text(draft.isAsking ? "Sending…" : draft.askTitle).frame(maxWidth: .infinity)
            }
            .font(.headline)
            .controlSize(.large)
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
            .disabled(!draft.canAsk)
            .accessibilityIdentifier("plan.ask")
        }
    }

    private var people: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 10))
        return layout {
            FriendInitials(people: circle.initials(of: draft.askedPeople.map { ($0.id, $0.name) }))
            Text(verbatim: draft.askingText).frame(maxWidth: .infinity, alignment: .leading)
            Button("Change", action: onPeople)
                .buttonStyle(.borderless)
                .frame(minWidth: 44, minHeight: 44)
                .accessibilityLabel("Change who to ask")
                .accessibilityIdentifier("plan.people")
        }
        .font(.subheadline)
    }
}

private struct PlanDayButton: View {
    let day: String
    let isShown: Bool
    let count: Int
    let action: () -> Void

    @ScaledMetric(relativeTo: .title3) private var width = 58

    var body: some View {
        Button(action: action) {
            VStack(spacing: 0) {
                Text(TheaterClock.text(day, "EEE")).font(.footnote.weight(.semibold))
                Text(TheaterClock.text(day, "d")).font(.title3.weight(.semibold))
                Circle().frame(width: 6, height: 6).opacity(count > 0 ? 1 : 0)
            }
            .padding(.vertical, 6)
            .frame(width: width)
            .foregroundStyle(isShown ? Color(.systemBackground) : .primary)
            .background(isShown ? Color.primary : Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 16))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(TheaterClock.text(day, "EEEE, MMMM d"))
        .accessibilityValue(count == 0 ? "" : count == 1 ? "1 time chosen" : "\(count) times chosen")
        .accessibilityAddTraits(isShown ? .isSelected : [])
    }
}
