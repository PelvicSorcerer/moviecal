import SwiftUI

/// Picking the time, or changing it, for the person who manages the plan. Ends
/// with a message for the group chat.
struct PickTimeView: View {
    let id: MoviePlan.ID
    let friends: FriendsViewModel

    @State private var chosen: MoviePlan.Time.ID?
    @State private var isConfirming = false
    /// Set once the time is picked.
    @State private var done: MoviePlan?
    /// Who hears about it.
    @State private var notified: String?
    @Environment(\.dismiss) private var dismiss

    private var plans: MoviePlans { friends.plans }
    private var isBusy: Bool { plans.activity[id] != nil }

    var body: some View {
        NavigationStack {
            Group {
                if let done {
                    TellFriendsView(
                        title: "The time is set",
                        text: [notified, TellFriendsView.groupChatText].compactMap { $0 }.joined(separator: " "),
                        message: done.pickedMessage
                    ) { dismiss() }
                } else if let plan = plans.plan(id) {
                    PickTimeContentView(
                        plan: plan, circle: friends.circle(plan.circle.id), chosen: $chosen, isBusy: isBusy,
                        problem: plans.problems[id]
                    ) {
                        // Someone going now would lose their place, so ask first.
                        if plan.pickedTimeId == nil { Task { await pick() } } else { isConfirming = true }
                    }
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Close") { dismiss() }.disabled(isBusy)
                        }
                    }
                    .alert("Change the time?", isPresented: $isConfirming) {
                        Button("Change the Time") { Task { await pick() } }
                        Button("Keep This Time", role: .cancel) {}
                    } message: {
                        if let time = plan.times.first(where: { $0.id == chosen }) {
                            Text(verbatim: "\(time.whenText). \(plan.pickText(time))")
                        }
                    }
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
        }
        .interactiveDismissDisabled(isBusy)
        .makesWayForInvite(hasUnsavedWork: done == nil && (isBusy || chosen != nil))
        .onChange(of: plans.plan(id) == nil) { _, isGone in
            if isGone { dismiss() }
        }
    }

    private var title: String {
        if done != nil { return "Plan" }
        return plans.plan(id)?.pickedTimeId == nil ? "Pick the Time" : "Change the Time"
    }

    private func pick() async {
        let notified = plans.plan(id)?.notifiedText
        guard let chosen, await plans.pick(chosen, in: id) else { return }
        self.notified = notified
        done = plans.plan(id)
        AccessibilityNotification.ScreenChanged().post()
    }
}

/// The times to pick from, apart from the sending so it can be snapshot-tested.
struct PickTimeContentView: View {
    let plan: MoviePlan
    let circle: FriendCircle?
    @Binding var chosen: MoviePlan.Time.ID?
    var isBusy = false
    var problem: String?
    let onPick: () -> Void

    @Environment(\.dynamicTypeSize) private var typeSize

    private var time: MoviePlan.Time? { plan.times.first { $0.id == chosen && plan.isPickable($0) } }

    var body: some View {
        List {
            PlanDays(times: plan.times.filter(plan.isPickable)) { time in
                let isChosen = time.id == chosen
                PlanTimeButton(
                    plan: plan, time: time, circle: circle, symbol: isChosen ? "largecircle.fill.circle" : "circle",
                    color: .accentColor, isOn: isChosen
                ) { chosen = time.id }
            }
            if typeSize.isAccessibilitySize { Section { picking } }
        }
        .disabled(isBusy)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !typeSize.isAccessibilitySize {
                picking
                    .padding(EdgeInsets(top: 10, leading: 20, bottom: 12, trailing: 20))
                    .background(.bar)
            }
        }
    }

    private var picking: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let problem { PlanProblem(text: problem) }
            Text(verbatim: time.map(plan.pickText) ?? "Choose a time to see who would be going.")
                .font(.subheadline)
                .fixedSize(horizontal: false, vertical: true)
            Button(action: onPick) {
                Text(isBusy ? "Saving…" : plan.pickedTimeId == nil ? "Pick This Time" : "Change to This Time")
                    .frame(maxWidth: .infinity)
            }
            .font(.headline)
            .controlSize(.large)
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
            .disabled(time == nil || isBusy)
            .accessibilityIdentifier("plan.pick-confirm")
        }
    }
}
