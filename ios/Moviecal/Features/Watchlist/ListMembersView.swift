import SwiftUI

/// The sheet where a shared list's owner sees who is on it and removes people.
struct ListMembersView: View {
    @State private var viewModel: ListMembersViewModel
    @State private var memberToRemove: WatchlistMember?
    @State private var isConfirmingRemoval = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    /// Called when the server says this person can't manage the list.
    private let onUnavailable: () async -> Void

    init(viewModel: ListMembersViewModel, onUnavailable: @escaping () async -> Void) {
        _viewModel = State(initialValue: viewModel)
        self.onUnavailable = onUnavailable
    }

    var body: some View {
        NavigationStack {
            ListMembersContentView(
                state: viewModel.state,
                listName: viewModel.listName,
                removingId: viewModel.removingId,
                notice: viewModel.notice,
                errorMessage: viewModel.errorMessage,
                onRetry: { await viewModel.load() },
                onRemove: { member in
                    memberToRemove = member
                    isConfirmingRemoval = true
                }
            )
            .navigationTitle("Members")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .accessibilityIdentifier("members-done")
                }
            }
            .alert(
                "Remove \(memberToRemove?.email ?? "This Member")?",
                isPresented: $isConfirmingRemoval,
                presenting: memberToRemove
            ) { member in
                Button("Remove Access", role: .destructive) {
                    Task { await viewModel.remove(member) }
                }
                Button("Cancel", role: .cancel) {}
            } message: { _ in
                Text("They lose access right away and can rejoin only with an invite link.")
            }
        }
        // A stray swipe would hide whether the removal worked.
        .interactiveDismissDisabled(viewModel.removingId != nil)
        // Also catches changes made elsewhere while the app was in the background.
        .task(id: scenePhase) {
            if scenePhase == .active { await viewModel.load() }
        }
        .onChange(of: viewModel.notice) { _, notice in
            if let notice { AccessibilityNotification.Announcement(notice).post() }
        }
        .onChange(of: viewModel.errorMessage) { _, message in
            if let message { AccessibilityNotification.Announcement(message).post() }
        }
        .onChange(of: viewModel.state) { _, state in
            guard state == .unavailable else { return }
            isConfirmingRemoval = false
            AccessibilityNotification.ScreenChanged().post()
            Task { await onUnavailable() }
        }
    }
}

/// The sheet's content, apart from it so each state can be snapshot-tested.
struct ListMembersContentView: View {
    let state: ListMembersViewModel.LoadState
    let listName: String
    var removingId: String?
    var notice: String?
    var errorMessage: String?
    var timeZone = TimeZone.current
    let onRetry: () async -> Void
    let onRemove: (WatchlistMember) -> Void

    var body: some View {
        switch state {
        case .loading:
            ProgressView()
        case .loaded(let members):
            list(members)
        case .failed(let message):
            ContentUnavailableView {
                Label("Couldn’t Load Members", systemImage: "exclamationmark.triangle")
            } description: {
                Text(message)
            } actions: {
                Button("Retry") {
                    Task { await onRetry() }
                }
            }
        case .unavailable:
            ContentUnavailableView(
                "Can’t Show Members",
                systemImage: "lock",
                description: Text("This list was removed or you no longer own it.")
            )
        }
    }

    private func list(_ members: [WatchlistMember]) -> some View {
        List {
            if let notice {
                Label(notice, systemImage: "checkmark.circle")
                    .accessibilityIdentifier("members-notice")
            }
            if let errorMessage {
                Label(errorMessage, systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.red)
                    .accessibilityIdentifier("members-error")
            }
            Section {
                ForEach(members) { row($0) }
            } header: {
                Text(listName)
            } footer: {
                Text("People who can see and change this list.")
            }
        }
        .refreshable { await onRetry() }
    }

    private func row(_ member: WatchlistMember) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            VStack(alignment: .leading, spacing: 4) {
                Text(member.email ?? "Member")
                    .font(.headline)
                // Only the owner sees this screen, so the owner is "You".
                Text(member.isOwner ? "Owner · You" : member.joinedText(in: timeZone))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
            if removingId == member.id {
                HStack {
                    ProgressView()
                    Text("Removing…")
                }
                .frame(minHeight: 44)
            } else if !member.isOwner {
                Button(role: .destructive) {
                    onRemove(member)
                } label: {
                    Text("Remove Access")
                        .frame(minHeight: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(.borderless)
                .disabled(removingId != nil)
                .accessibilityLabel("Remove access for \(member.email ?? "this member")")
                .accessibilityIdentifier("remove-member-\(member.id)")
            }
        }
    }
}
