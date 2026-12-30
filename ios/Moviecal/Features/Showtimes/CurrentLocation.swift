import CoreLocation

/// Reads where the device is, once, asking for permission if needed. Make a new
/// one for each reading, and only after the person tapped a button for it.
@MainActor
final class CurrentLocation: NSObject, CLLocationManagerDelegate {
    enum Problem: Error {
        case refused, restricted, slow, failed

        var message: String {
            switch self {
            case .refused:
                "MovieCal can’t use your location. You can allow it in the Settings app, under "
                    + "Privacy & Security, Location Services. Or enter a ZIP code."
            case .restricted:
                "This device doesn’t allow apps to use its location, for example because of Screen Time. "
                    + "Enter a ZIP code instead."
            case .slow: "Finding your location is taking too long. Try again, or enter a ZIP code."
            case .failed: "We couldn’t find your location. Try again, or enter a ZIP code."
            }
        }
    }

    private let manager: CLLocationManager
    /// Counts from when the location is asked for, not while iOS shows its question.
    private let patience: Duration
    private var answer: CheckedContinuation<CLLocationCoordinate2D, any Error>?
    private var isReading = false

    init(manager: CLLocationManager = CLLocationManager(), patience: Duration = .seconds(15)) {
        self.manager = manager
        self.patience = patience
    }

    func read() async throws -> CLLocationCoordinate2D {
        try await withCheckedThrowingContinuation { continuation in
            answer = continuation
            manager.desiredAccuracy = kCLLocationAccuracyKilometer
            // iOS then reports the permission, now and after each change.
            manager.delegate = self
        }
    }

    private func permissionChanged() {
        guard answer != nil else { return }
        switch manager.authorizationStatus {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
        case .denied:
            finish(.failure(Problem.refused))
        case .restricted:
            finish(.failure(Problem.restricted))
        default:
            guard !isReading else { return }
            isReading = true
            manager.requestLocation()
            Task { [weak self, patience] in
                try? await Task.sleep(for: patience)
                self?.finish(.failure(Problem.slow))
            }
        }
    }

    private func finish(_ result: Result<CLLocationCoordinate2D, any Error>) {
        manager.stopUpdatingLocation()
        answer?.resume(with: result)
        answer = nil
    }

    // MARK: - CLLocationManagerDelegate, called on the main thread, where the manager was made

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        MainActor.assumeIsolated { permissionChanged() }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let place = locations.last?.coordinate else { return }
        MainActor.assumeIsolated { finish(.success(place)) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {
        let isRefused = (error as? CLError)?.code == .denied
        MainActor.assumeIsolated { finish(.failure(isRefused ? Problem.refused : Problem.failed)) }
    }
}
