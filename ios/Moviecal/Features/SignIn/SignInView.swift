import AuthenticationServices
import SwiftUI

/// The signed-out entry point. A plain SwiftUI `Form` with no custom
/// navigation chrome, per the app-shell's HIG-aligned navigation contract.
struct SignInView: View {
    @State private var viewModel: SignInViewModel
    private let appleSignIn: AppleSignInViewModel

    init(authStore: AuthStore, appleSignIn: AppleSignInViewModel) {
        _viewModel = State(initialValue: SignInViewModel(authStore: authStore))
        self.appleSignIn = appleSignIn
    }

    var body: some View {
        NavigationStack {
            Form {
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
                    SecureField("Password", text: $viewModel.password)
                        .textContentType(.password)
                        .accessibilityIdentifier("signIn.password")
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
            }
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
