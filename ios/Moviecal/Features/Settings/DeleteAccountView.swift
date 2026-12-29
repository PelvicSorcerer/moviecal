import AuthenticationServices
import SwiftUI

/// The Delete Account page in Settings: what goes, who gets each shared list,
/// and the button. Deleting an account is never offered to Siri (`AGENTS.md`).
struct DeleteAccountView: View {
    @Environment(\.authorizationController) private var authorizationController
    @State private var viewModel: DeleteAccountViewModel
    private let apiClient: APIClient

    init(apiClient: APIClient, authStore: AuthStore) {
        self.apiClient = apiClient
        _viewModel = State(initialValue: DeleteAccountViewModel(apiClient: apiClient, authStore: authStore))
    }

    var body: some View {
        DeleteAccountContentView(
            state: viewModel.state,
            isDeleting: viewModel.isDeleting,
            problem: viewModel.problem,
            canDeleteWithoutApple: viewModel.canDeleteWithoutApple,
            onRetry: { await viewModel.load() },
            onDelete: { withoutApple in
                await viewModel.delete(withoutApple: withoutApple, approveWithApple: approveWithApple)
                if let problem = viewModel.problem {
                    AccessibilityNotification.Announcement(problem.message).post()
                }
            },
            listScreen: { list in
                WatchlistDetailScreen(summary: list.summary, apiClient: apiClient, onListChanged: {})
            }
        )
        // Runs again on the way back from a list.
        .task { await viewModel.load() }
    }

    /// Asks for nothing but the approval: no name and no email address.
    private func approveWithApple() async throws -> String {
        let result = try await authorizationController.performRequest(ASAuthorizationAppleIDProvider().createRequest())
        guard
            case .appleID(let credential) = result,
            let code = credential.authorizationCode.flatMap({ String(data: $0, encoding: .utf8) })
        else { throw ASAuthorizationError(.invalidResponse) }
        return code
    }
}

/// The page's content, separate so each state can be snapshot-tested.
struct DeleteAccountContentView<ListScreen: View>: View {
    let state: DeleteAccountViewModel.LoadState
    var isDeleting = false
    var problem: DeleteAccountViewModel.Problem?
    var canDeleteWithoutApple = false
    var onRetry: () async -> Void = {}
    var onDelete: (_ withoutApple: Bool) async -> Void = { _ in }
    @ViewBuilder let listScreen: (OwnedSharedList) -> ListScreen

    @State private var isConfirming = false
    @State private var isConfirmingWithoutApple = false

    var body: some View {
        Form {
            switch state {
            case .loading:
                HStack {
                    ProgressView()
                    Text("Loading your account…")
                        .foregroundStyle(.secondary)
                }
            case .failed:
                Label(
                    "Unable to load what deleting your account would do. Try again.",
                    systemImage: "exclamationmark.triangle"
                )
                .foregroundStyle(.red)
                Button("Retry") { Task { await onRetry() } }
                    .accessibilityIdentifier("deleteAccount.retry")
            case .loaded(let account):
                accountSection(account)
                if !account.ownedSharedLists.isEmpty { listsSection(account.ownedSharedLists) }
                deleteSection(account)
                if canDeleteWithoutApple && account.usesApple { withoutAppleSection }
            }
        }
        .disabled(isDeleting)
        .overlay {
            if isDeleting {
                ProgressView("Deleting…")
                    .padding(24)
                    .background(.regularMaterial, in: .rect(cornerRadius: 16))
            }
        }
        .navigationTitle("Delete Account")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(isDeleting)
        .interactiveDismissDisabled(isDeleting)
    }

    private func accountSection(_ account: AccountDeletionPreview) -> some View {
        Section {
            if let email = account.email {
                LabeledContent("Email", value: email)
            }
            Label("Your account and sign-in", systemImage: "person.crop.circle")
            Label("Your personal watchlist", systemImage: "bookmark")
            Label("Your watched movies", systemImage: "eye")
            Label("Your place in every friends circle, and your name there", systemImage: "person.2")
            Label("Your calendar link, so calendars that use it stop updating", systemImage: "calendar")
        } header: {
            Text("What Is Deleted")
        } footer: {
            Text(
                "This happens right away and can’t be undone. Movies you added to other people’s lists "
                    + "stay on those lists."
            )
        }
    }

    private func listsSection(_ lists: [OwnedSharedList]) -> some View {
        Section {
            ForEach(lists) { list in
                NavigationLink {
                    listScreen(list)
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: list.name)
                            .font(.headline)
                        if let owner = list.nextOwnerEmail {
                            Text(verbatim: "\(owner) becomes the owner")
                        } else {
                            Text("Nobody else is on this list, so it is deleted")
                        }
                    }
                }
                .accessibilityIdentifier("deleteAccount.list.\(list.id)")
            }
        } header: {
            Text("Shared Lists You Own")
        } footer: {
            if lists.contains(where: { $0.nextOwnerEmail != nil }) {
                Text(
                    "A new owner will be able to see the email addresses of everyone on the list. If you "
                        + "don’t want to pass a list on, delete it before you delete your account: tap it, "
                        + "then choose Delete List from the More menu."
                )
            }
        }
    }

    private func deleteSection(_ account: AccountDeletionPreview) -> some View {
        Section {
            Button("Delete Account", role: .destructive) { isConfirming = true }
                .accessibilityIdentifier("deleteAccount.delete")
                .alert("Permanently Delete Your Account?", isPresented: $isConfirming) {
                    Button("Delete Account", role: .destructive) { Task { await onDelete(false) } }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text(confirmation(account))
                }
        } footer: {
            VStack(alignment: .leading, spacing: 8) {
                if let problem {
                    Text(problem.message)
                        .foregroundStyle(.red)
                        .accessibilityIdentifier("deleteAccount.problem")
                }
                if account.usesApple {
                    Text("Apple will ask you to approve this, so that MovieCal’s access to your Apple Account ends too.")
                }
            }
        }
    }

    private var withoutAppleSection: some View {
        Section {
            Button("Delete Without Apple", role: .destructive) { isConfirmingWithoutApple = true }
                .accessibilityIdentifier("deleteAccount.deleteWithoutApple")
                .alert("Permanently Delete Your Account?", isPresented: $isConfirmingWithoutApple) {
                    Button("Delete Account", role: .destructive) { Task { await onDelete(true) } }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("This can’t be undone.")
                }
        } footer: {
            Text(
                "Use this if you can’t approve with Apple on this device. Afterwards you’ll see how to remove "
                    + "MovieCal from your Apple Account yourself."
            )
        }
    }

    private func confirmation(_ account: AccountDeletionPreview) -> String {
        account.ownedSharedLists.contains { $0.nextOwnerEmail != nil }
            ? "Your shared lists pass to the new owners named on this page. This can’t be undone."
            : "This can’t be undone."
    }
}
