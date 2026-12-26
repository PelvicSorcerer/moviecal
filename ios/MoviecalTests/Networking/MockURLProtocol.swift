import Foundation

/// `URLProtocol` mock transport for `APIClient` tests. Register a handler,
/// then build a `URLSession` configured with this protocol class so no real
/// network traffic occurs.
final class MockURLProtocol: URLProtocol {
    struct Unhandled: Error {}

    /// Lets a test check what the network cache would save.
    static var cacheStoragePolicy = URLCache.StoragePolicy.notAllowed

    static var requestHandler: ((URLRequest) throws -> (HTTPURLResponse, Data))?

    static func makeSession(cache: URLCache? = nil) -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        if let cache { configuration.urlCache = cache }
        configuration.protocolClasses = [MockURLProtocol.self]
        return URLSession(configuration: configuration)
    }

    override class func canInit(with request: URLRequest) -> Bool {
        true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        guard let handler = MockURLProtocol.requestHandler else {
            client?.urlProtocol(self, didFailWithError: Unhandled())
            return
        }

        do {
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: Self.cacheStoragePolicy)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}
