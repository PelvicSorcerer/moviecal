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
