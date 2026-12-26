import SwiftUI

/// The "Join a List" sheet, opened from the Watchlists tab.
struct JoinListView: View {
    let viewModel: JoinListViewModel
    /// Called after the sheet is told to close, to bring up the sign-in screen.
    let onSignIn: () async -> Void

    var body: some View {
        NavigationStack {
            JoinListContentView(viewModel: viewModel, onSignIn: {
                viewModel.waitForSignIn()
                Task { await onSignIn() }
            })
            .navigationTitle("Join a List")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { viewModel.isPresented = false }
                        .disabled(viewModel.isJoining)
                }
            }
        }
        .interactiveDismissDisabled(viewModel.isJoining)
        .onChange(of: viewModel.errorMessage) { _, message in
            if let message { AccessibilityNotification.Announcement(message).post() }
        }
        .onChange(of: viewModel.step) { _, step in
            if step != .checking { AccessibilityNotification.ScreenChanged().post() }
        }
    }
}

/// The sheet's content, apart from it so each step can be snapshot-tested.
struct JoinListContentView: View {
    @Bindable var viewModel: JoinListViewModel
    let onSignIn: () -> Void

    var body: some View {
        switch viewModel.step {
        case .paste, .checking:
            paste
        case .invited(let preview):
            invited(preview)
        case .unavailable:
            ContentUnavailableView {
                Label("This Invite Isn’t Available", systemImage: "link")
            } description: {
                Text("The link may have expired or been replaced. Ask the person who sent it for a new one.")
            } actions: {
                Button("Use Another Link") { viewModel.pasteAnother() }
            }
        case .needsSignIn:
            ContentUnavailableView {
                Label("Sign In to Continue", systemImage: "person.crop.circle")
            } description: {
                Text("You’ve been signed out. Sign in again and your invite will be waiting.")
            } actions: {
                Button("Sign In", action: onSignIn)
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("join-sign-in")
            }
        }
    }

    private var paste: some View {
        Form {
            Section {
                TextField("Invite link", text: $viewModel.text)
                    .keyboardType(.URL)
                    .textContentType(.URL)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .submitLabel(.continue)
                    .onSubmit { check() }
                    .privacySensitive()
                    .accessibilityIdentifier("join-link-field")
            } footer: {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Paste the invite link you were sent. You’ll see the list’s name before you join.")
                    errorLabel
                }
            }
            Section {
                Button(action: check) {
                    progressLabel("Continue", working: "Checking…", isWorking: viewModel.step == .checking)
                }
                .disabled(viewModel.text.isEmpty)
                .accessibilityIdentifier("join-continue")
            }
        }
        .disabled(viewModel.step == .checking)
    }

    private func invited(_ preview: InvitePreview) -> some View {
        Form {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text(preview.watchlist.name)
                        .font(.title2.bold())
                    Text(preview.alreadyJoined
                        ? "You already have access to this list."
                        : "Join to see the movies on this list and add your own.")
                        .foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
            } header: {
                Text(preview.alreadyJoined ? "Shared list" : "You’re invited")
            } footer: {
                VStack(alignment: .leading, spacing: 8) {
                    if preview.addsToCalendar {
                        Text("Its movies will also be added to your release calendar.")
                    }
                    errorLabel
                }
            }
            Section {
                Button {
                    Task { await viewModel.join() }
                } label: {
                    if preview.alreadyJoined {
                        progressLabel("Open List", working: "Opening…", isWorking: viewModel.isJoining)
                    } else {
                        progressLabel("Join \(preview.watchlist.name)", working: "Joining…", isWorking: viewModel.isJoining)
                    }
                }
                .accessibilityIdentifier("join-accept")
            }
        }
        .disabled(viewModel.isJoining)
    }

    @ViewBuilder private var errorLabel: some View {
        if let message = viewModel.errorMessage {
            Label(message, systemImage: "exclamationmark.circle")
                .foregroundStyle(.red)
                .accessibilityIdentifier("join-error")
        }
    }

    @ViewBuilder
    private func progressLabel(_ title: String, working: String, isWorking: Bool) -> some View {
        if isWorking {
            HStack {
                ProgressView()
                Text(working)
            }
        } else {
            Text(title)
        }
    }

    private func check() {
        Task { await viewModel.check() }
    }
}
