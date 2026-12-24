import SwiftUI

/// Shown when no moviecal account uses this Apple Account yet. Apple asks apps
/// to say that they are about to create an account, and to offer to link an
/// existing one, so that people do not end up with two.
struct NewAppleAccountView: View {
    let viewModel: AppleSignInViewModel

    var body: some View {
        NavigationStack {
            Group {
                if viewModel.question == .connectOnly {
                    connectForm
                } else {
                    NewAppleAccountQuestionView(
                        isWorking: viewModel.isWorking,
                        errorMessage: viewModel.errorMessage,
                        onCreate: { await viewModel.createAccount() },
                        connectForm: { connectForm }
                    )
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { viewModel.cancel() }
                        .disabled(viewModel.isWorking)
                        .accessibilityIdentifier("appleAccount.cancel")
                }
            }
        }
        .interactiveDismissDisabled(viewModel.isWorking)
    }

    private var connectForm: some View {
        ConnectAppleAccountView(
            isWorking: viewModel.isWorking,
            errorMessage: viewModel.errorMessage,
            onConnect: { await viewModel.connect(email: $0, password: $1) }
        )
        .onAppear { viewModel.clearError() }
    }
}

struct NewAppleAccountQuestionView<ConnectForm: View>: View {
    let isWorking: Bool
    let errorMessage: String?
    let onCreate: () async -> Void
    @ViewBuilder let connectForm: () -> ConnectForm

    var body: some View {
        Form {
            Section {
                Button("Create My Account") {
                    Task { await onCreate() }
                }
                .disabled(isWorking)
                .accessibilityIdentifier("appleAccount.create")
            } header: {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Is this your first time here?")
                        .font(.title2.bold())
                        .foregroundStyle(.primary)
                        .accessibilityAddTraits(.isHeader)
                    Text("No MovieCal account uses this Apple Account yet.")
                        .font(.subheadline)
                }
                .textCase(nil)
                .padding(.bottom, 8)
            }

            Section {
                NavigationLink("Connect My Existing Account", destination: connectForm)
                    .disabled(isWorking)
                    .accessibilityIdentifier("appleAccount.connect")
            } header: {
                Text("Already have an account?")
            } footer: {
                Text("Connect Apple to it, so your lists stay in one place.")
            }

            if let errorMessage {
                Section { Text(errorMessage).foregroundStyle(.red) }
            }
        }
    }
}

struct ConnectAppleAccountView: View {
    let isWorking: Bool
    let errorMessage: String?
    let onConnect: (_ email: String, _ password: String) async -> Void

    @State private var email = ""
    @State private var password = ""

    var body: some View {
        Form {
            Section {
                TextField("Email", text: $email)
                    .textContentType(.username)
                    .keyboardType(.emailAddress)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .accessibilityIdentifier("connectApple.email")
                SecureField("Password", text: $password)
                    .textContentType(.password)
                    .accessibilityIdentifier("connectApple.password")
            } header: {
                Text("Sign in to your MovieCal account once. After that, Apple signs you in to it.")
                    .textCase(nil)
            } footer: {
                Text("No password? Continue with Apple on the MovieCal website to connect it there.")
            }

            if let errorMessage {
                Section { Text(errorMessage).foregroundStyle(.red) }
            }

            Section {
                Button {
                    Task { await onConnect(email, password) }
                } label: {
                    if isWorking {
                        ProgressView()
                    } else {
                        Text("Connect Apple")
                    }
                }
                .disabled(isWorking || email.isEmpty || password.isEmpty)
                .accessibilityIdentifier("connectApple.submit")
            }
        }
        .navigationTitle("Connect Account")
        .navigationBarTitleDisplayMode(.inline)
    }
}
