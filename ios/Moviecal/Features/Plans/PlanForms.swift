import SwiftUI

/// A time that isn't in the showtimes: a date, a time and a theater.
struct TypeTimeView: View {
    @State var date: Date
    let onAdd: (_ theater: String, _ date: Date) -> Void

    @State private var theater = ""
    @Environment(\.dismiss) private var dismiss

    private var trimmed: String { theater.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        Form {
            Section {
                DatePicker("Date", selection: $date, in: Date.now..., displayedComponents: .date)
                DatePicker("Time", selection: $date, in: Date.now..., displayedComponents: .hourAndMinute)
                TextField("Theater", text: $theater)
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .submitLabel(.done)
                    .accessibilityIdentifier("type-time.theater")
            } footer: {
                if trimmed.count > PlanDraft.theaterNameLimit {
                    Text("Use \(PlanDraft.theaterNameLimit) characters or fewer for the theater.").foregroundStyle(.red)
                } else {
                    Text("Your friends see this as you type it.")
                }
            }
        }
        .navigationTitle("Type In a Time")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Add") {
                    onAdd(theater, date)
                    dismiss()
                }
                .disabled(trimmed.isEmpty || trimmed.count > PlanDraft.theaterNameLimit)
                .accessibilityIdentifier("type-time.add")
            }
        }
    }
}

/// Everyone else in the circle, with those who want to see the movie chosen to
/// start with.
struct WhoToAskView: View {
    let draft: PlanDraft
    /// Only for someone in several.
    var circleName: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Form {
            section("Want to see it", draft.people.filter { draft.wanting.contains($0.id) })
            section("Also in \(circleName ?? "your circle")", draft.people.filter { !draft.wanting.contains($0.id) })
            Section {} footer: {
                Text("Nobody is signed up by being asked. Each friend answers for themselves.")
            }
        }
        .navigationTitle("Who to Ask")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
        }
    }

    @ViewBuilder private func section(_ title: String, _ people: [MovieFriend]) -> some View {
        if !people.isEmpty {
            Section(title) {
                ForEach(people, id: \.id) { person in
                    Toggle(isOn: Binding(
                        get: { draft.asked.contains(person.id) }, set: { draft.setAsked(person, $0) }
                    )) { Text(verbatim: person.name) }
                }
            }
        }
    }
}

/// After asking or picking: a message for the group chat, which can be skipped.
struct TellFriendsView: View {
    static let groupChatText = "Tell your group chat too, so nobody misses it."

    let title: String
    let text: String
    let message: String
    let onDone: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label(title, systemImage: "checkmark.circle")
        } description: {
            Text(text)
        } actions: {
            ShareLink(item: message) {
                Label("Send a Message", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity)
            }
            .controlSize(.large)
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
            .accessibilityIdentifier("plan.share")
            Button("Not Now", action: onDone)
                .frame(minHeight: 44)
                .accessibilityIdentifier("plan.done")
        }
        .toolbar {
            ToolbarItem(placement: .confirmationAction) { Button("Done", action: onDone) }
        }
    }
}
