import SwiftUI

/// "Plans" on the Friends tab: each plan and how many friends have answered.
struct PlansSection: View {
    let plans: [MoviePlan]
    var loadFailed = false
    var onOpen: (MoviePlan.ID) -> Void = { _ in }
    var onRetry: () async -> Void = {}

    var body: some View {
        if loadFailed || !plans.isEmpty {
            Section {
                if loadFailed {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Couldn’t load your plans.")
                        Button("Retry") { Task { await onRetry() } }
                            .buttonStyle(.borderless)
                            .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                            .accessibilityIdentifier("friends.plans-retry")
                    }
                }
                ForEach(plans) { plan in
                    Button { onOpen(plan.id) } label: { row(plan) }
                        .accessibilityIdentifier("friends.plan-\(plan.movie.tmdbId)")
                }
            } header: {
                Text("Plans")
                    .font(.title3.bold())
                    .foregroundStyle(Color.primary)
                    .textCase(nil)
            }
        }
    }

    private func row(_ plan: MoviePlan) -> some View {
        HStack(spacing: 14) {
            Image(systemName: "calendar")
                .font(.title2)
                .foregroundStyle(Color.accentColor)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: plan.movie.title).font(.headline)
                Text(plan.answeredText).font(.subheadline).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            RowChevron()
        }
        .foregroundStyle(Color.primary)
        .accessibilityElement(children: .combine)
    }
}

/// One plan, kept up to date with the list it is from.
struct PlanScreen: View {
    let id: MoviePlan.ID
    let friends: FriendsViewModel

    var body: some View {
        Group {
            if let plan = friends.plans.plans?.first(where: { $0.id == id }) {
                PlanContentView(plan: plan, circle: friends.circle)
                    .refreshable { await friends.plans.load() }
            } else {
                ContentUnavailableView(
                    "This Plan Isn’t Available", systemImage: "calendar",
                    description: Text("It may be over, or it was cancelled.")
                )
            }
        }
        .navigationTitle("Plan")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// The plan's times and answers, apart from the loading so it can be snapshot-tested.
struct PlanContentView: View {
    let plan: MoviePlan
    let circle: FriendCircle?

    var body: some View {
        List {
            Section {
                MovieRow(movie: plan.movie) {} control: {}
                ForEach(plan.answerSentences, id: \.self) { Text(verbatim: $0) }
            }
            ForEach(days, id: \.self) { day in
                Section(TheaterClock.text(day, "EEEE, MMMM d")) {
                    ForEach(plan.times.filter { $0.day == day }) { row($0) }
                }
            }
            if !plan.credits.isEmpty {
                Section { ShowtimesCredits(credits: plan.credits) }
                    .font(.subheadline)
            }
        }
    }

    private var days: [String] {
        plan.times.map(\.day).reduce(into: []) { if $0.last != $1 { $0.append($1) } }
    }

    private func row(_ time: MoviePlan.Time) -> some View {
        let marked = plan.people.filter { time.markedBy.contains($0.id) }
        let names = marked.map { $0.isYou ? "You" : $0.name }
        return VStack(alignment: .leading, spacing: 2) {
            Text(TheaterClock.text(time.startsAt, "h:mm a")).font(.headline)
            Text(verbatim: time.place).font(.subheadline).foregroundStyle(.secondary)
            if !marked.isEmpty {
                FriendNames(
                    names: names.inWords, people: circle.initials(of: marked.map { ($0.id, $0.name) }), size: .small
                )
                .padding(.top, 5)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
