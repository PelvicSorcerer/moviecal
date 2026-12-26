import SwiftUI

/// The sheet where a shared list's owner makes, shares and turns off its
/// invite link. Closing it drops the link for good.
struct InviteLinkView: View {
    @State private var viewModel: InviteLinkViewModel
    @State private var isConfirmingTurnOff = false
    @Environment(\.dismiss) private var dismiss
    /// Called when the server says this person can't invite to the list.
    private let onUnavailable: () async -> Void

    init(viewModel: InviteLinkViewModel, onUnavailable: @escaping () async -> Void) {
        _viewModel = State(initialValue: viewModel)
        self.onUnavailable = onUnavailable
    }

    var body: some View {
        NavigationStack {
            InviteLinkContentView(
                viewModel: viewModel,
                onCreate: { Task { await viewModel.create() } },
                onTurnOff: { isConfirmingTurnOff = true }
            )
            .navigationTitle("Invite People")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .accessibilityIdentifier("invite-done")
                }
            }
            .alert("Turn Off the Invite Link?", isPresented: $isConfirmingTurnOff) {
                Button("Turn Off", role: .destructive) {
                    Task { await viewModel.turnOff() }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("The link stops working right away. People who already joined stay on the list.")
            }
        }
        // A stray swipe would lose a link that can't be shown again.
        .interactiveDismissDisabled(viewModel.link != nil || viewModel.activity != nil)
        .onChange(of: viewModel.notice) { _, notice in
            if let notice { AccessibilityNotification.Announcement(notice.message).post() }
        }
        .onChange(of: viewModel.errorMessage) { _, message in
            if let message { AccessibilityNotification.Announcement(message).post() }
        }
        .onChange(of: viewModel.isUnavailable) { _, isUnavailable in
            guard isUnavailable else { return }
            AccessibilityNotification.ScreenChanged().post()
            Task { await onUnavailable() }
        }
    }
}

/// The sheet's content, apart from it so each state can be snapshot-tested.
/// The link itself is never drawn: only copying or sharing gives it out.
struct InviteLinkContentView: View {
    let viewModel: InviteLinkViewModel
    let onCreate: () -> Void
    let onTurnOff: () -> Void

    static let copiedMessage = "Link copied."

    var body: some View {
        if viewModel.isUnavailable {
            ContentUnavailableView(
                "Can’t Invite People",
                systemImage: "lock",
                description: Text("This list was removed or you no longer own it.")
            )
        } else {
            Form {
                if let message = viewModel.notice?.message {
                    Label(message, systemImage: "checkmark.circle")
                        .accessibilityIdentifier("invite-notice")
                }
                if let message = viewModel.errorMessage {
                    Label(message, systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.red)
                        .accessibilityIdentifier("invite-error")
                }
                if let link = viewModel.link {
                    newLinkSection(link)
                }
                manageSection
            }
            .disabled(viewModel.activity != nil)
        }
    }

    private func newLinkSection(_ link: URL) -> some View {
        Section {
            // The preview is given here so that the share sheet doesn't open
            // the invite page to make one.
            ShareLink(item: link, preview: SharePreview("Invitation to \(viewModel.listName)")) {
                Label("Share Link", systemImage: "square.and.arrow.up")
            }
            .accessibilityLabel("Share invite link")
            .accessibilityIdentifier("invite-share")
            Button {
                viewModel.copyLink()
                AccessibilityNotification.Announcement(Self.copiedMessage).post()
            } label: {
                Label("Copy Link", systemImage: "doc.on.doc")
            }
            .accessibilityLabel("Copy invite link")
            .accessibilityIdentifier("invite-copy")
            if viewModel.didCopyLink {
                Text(Self.copiedMessage)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        } header: {
            Text("Your New Invite Link")
        } footer: {
            Text("Share or copy it now. It won’t be shown again after you close this screen. It works for seven days.")
        }
    }

    private var manageSection: some View {
        Section {
            Button(action: onCreate) {
                progressLabel(
                    viewModel.link == nil ? "Create Invite Link" : "Create a New Invite Link",
                    working: "Creating…",
                    while: .creating
                )
            }
            .accessibilityIdentifier("invite-create")
            if viewModel.notice != .turnedOff {
                Button(role: .destructive, action: onTurnOff) {
                    progressLabel("Turn Off Invite Link", working: "Turning Off…", while: .turningOff)
                }
                .accessibilityIdentifier("invite-turn-off")
            }
        } header: {
            Text(viewModel.listName)
        } footer: {
            VStack(alignment: .leading, spacing: 8) {
                Text("Anyone who has the link can join this list, so send it only to people you want here.")
                Text(
                    "A link works for seven days and is shown only once, when you create it. "
                        + "Creating a new link turns the old one off."
                )
            }
        }
    }

    @ViewBuilder
    private func progressLabel(
        _ title: String,
        working: String,
        while activity: InviteLinkViewModel.Activity
    ) -> some View {
        if viewModel.activity == activity {
            HStack {
                ProgressView()
                Text(working)
            }
        } else {
            Text(title)
        }
    }
}
