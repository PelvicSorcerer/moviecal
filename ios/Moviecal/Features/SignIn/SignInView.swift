import AuthenticationServices
import SwiftUI

/// The signed-out entry point. A plain SwiftUI `Form` with no custom
/// navigation chrome, per the app-shell's HIG-aligned navigation contract.
struct SignInView: View {
    @State private var viewModel: SignInViewModel
    @State private var isPasswordShown: Bool
    @State private var openPage: SitePage?
    private let authStore: AuthStore
    private let appleSignIn: AppleSignInViewModel
    private let links: SiteLinks

    init(
        authStore: AuthStore,
        appleSignIn: AppleSignInViewModel,
        links: SiteLinks,
        viewModel: SignInViewModel? = nil,
        isPasswordShown: Bool = false
    ) {
        _viewModel = State(initialValue: viewModel ?? SignInViewModel(authStore: authStore))
        _isPasswordShown = State(initialValue: isPasswordShown)
        self.authStore = authStore
        self.appleSignIn = appleSignIn
        self.links = links
    }

    var body: some View {
        NavigationStack {
            Form {
                if let deletedAccount = authStore.deletedAccount {
                    DeletedAccountSection(notice: deletedAccount) { openPage = .removeFromAppleAccount }
                }

                Section {
                    AppleSignInButton(viewModel: appleSignIn)
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                } header: {
                    Text("Sign in to keep your watchlist and release calendar on all your devices.")
                        .font(.subheadline)
                        .textCase(nil)
                        .padding(.bottom, 8)
                } footer: {
                    if appleSignIn.question == nil, let errorMessage = appleSignIn.errorMessage {
                        Text(errorMessage)
                            .foregroundStyle(.red)
                    }
                }

                Section {
                    TextField("Email", text: $viewModel.email)
                        .textContentType(.username)
                        .keyboardType(.emailAddress)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .accessibilityIdentifier("signIn.email")
                    PasswordField(text: $viewModel.password, isShown: $isPasswordShown)
                }

                if let errorMessage = viewModel.errorMessage {
                    Section {
                        Text(errorMessage)
                            .foregroundStyle(.red)
                    }
                }

                Section {
                    Button {
                        Task { await viewModel.signIn() }
                    } label: {
                        if viewModel.isSubmitting {
                            ProgressView()
                        } else {
                            Text("Sign In")
                        }
                    }
                    .disabled(!viewModel.canSubmit || appleSignIn.isWorking)
                    .accessibilityIdentifier("signIn.submit")
                }

                Section {
                    Button("Create Account") { openPage = links.createAccount }
                        .accessibilityIdentifier("signIn.createAccount")
                    Button("Forgot Password?") { openPage = links.forgotPassword }
                        .accessibilityIdentifier("signIn.forgotPassword")
                }

                Section {
                    Button("Privacy Policy") { openPage = links.privacy }
                        .accessibilityIdentifier("signIn.privacy")
                }
            }
            .sitePageSheet($openPage)
            .navigationTitle("Moviecal")
            .sheet(isPresented: isAskingAboutAccount) {
                NewAppleAccountView(viewModel: appleSignIn)
            }
        }
    }

    private var isAskingAboutAccount: Binding<Bool> {
        Binding(
            get: { appleSignIn.question != nil },
            set: { if !$0 { appleSignIn.cancel() } }
        )
    }
}

/// Tells the person that their account is gone, and what is left to do.
private struct DeletedAccountSection: View {
    static let message = "Your account was deleted."

    let notice: DeletedAccountNotice
    let onShowSteps: () -> Void

    var body: some View {
        Section {
            Label(Self.message, systemImage: "checkmark.circle")
                .accessibilityIdentifier("signIn.accountDeleted")
                .onAppear { AccessibilityNotification.Announcement(Self.message).post() }
            if notice.appleAccessRemains {
                Button("Remove MovieCal from Your Apple Account", action: onShowSteps)
                    .accessibilityIdentifier("signIn.removeFromAppleAccount")
            }
        } footer: {
            if notice.appleAccessRemains {
                Text("MovieCal may still be listed in your Apple Account. Apple’s steps show how to remove it.")
            }
        }
    }
}

/// The password field and the button that shows what was typed. Hidden and
/// shown are two different system fields with the same content type, so
/// password autofill works in both.
private struct PasswordField: View {
    @Binding var text: String
    @Binding var isShown: Bool
    @FocusState private var isFocused: Bool

    var body: some View {
        HStack {
            Group {
                if isShown {
                    TextField("Password", text: $text)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                } else {
                    SecureField("Password", text: $text)
                }
            }
            .textContentType(.password)
            .focused($isFocused)
            .accessibilityIdentifier("signIn.password")

            Button {
                let wasTyping = isFocused
                isShown.toggle()
                // Swapping fields drops the keyboard, so give it back once the
                // new field exists.
                if wasTyping {
                    Task { isFocused = true }
                }
            } label: {
                Image(systemName: isShown ? "eye.slash" : "eye")
            }
            // Without this a tap anywhere in the row presses the button.
            .buttonStyle(.borderless)
            .accessibilityLabel(isShown ? "Hide password" : "Show password")
            .accessibilityIdentifier("signIn.showPassword")
        }
    }
}

/// Apple's own button, so its logo, title, translation and VoiceOver label are
/// always correct. Black on light backgrounds and white on dark ones.
private struct AppleSignInButton: View {
    let viewModel: AppleSignInViewModel
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        SignInWithAppleButton(.continue) { request in
            viewModel.prepare(request)
        } onCompletion: { result in
            Task { await viewModel.finish(result) }
        }
        .signInWithAppleButtonStyle(colorScheme == .dark ? .white : .black)
        // The button keeps the style it was made with, so remake it.
        .id(colorScheme)
        .frame(height: 50)
        .clipShape(Capsule())
        .opacity(viewModel.isWorking ? 0.5 : 1)
        .overlay {
            if viewModel.isWorking { ProgressView() }
        }
        .disabled(viewModel.isWorking)
        .accessibilityIdentifier("signIn.apple")
    }
}
