import Foundation
import UIKit

/// Small posters for Siri, saved in the caches directory. Siri draws a card or a
/// list of choices in advance and won't wait for the network, so a poster has to
/// be on the device before Siri is given the movie.
struct MoviePosterStore: Sendable {
    private static let limit = 100

    let directory: URL
    /// The longest an action waits. Without posters Siri shows the title and year.
    var patience: Duration = .seconds(2)
    var fetch: @Sendable (URL) async throws -> Data = { url in
        let (data, response) = try await URLSession.shared.data(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return data
    }

    static let caches = MoviePosterStore(directory: URL.cachesDirectory.appending(path: "siri-posters"))

    func data(for url: URL?) -> Data? {
        url.flatMap { try? Data(contentsOf: file(for: $0)) }
    }

    /// Saves the posters that aren't here yet. It never fails, and it gives up
    /// after `patience`.
    func load(_ urls: [URL?]) async {
        let missing = Set(urls.compactMap { $0 }).filter { data(for: $0) == nil }
        guard !missing.isEmpty else { return }

        await withTaskGroup(of: Bool.self) { group in
            for url in missing {
                group.addTask {
                    await save(url)
                    return false
                }
            }
            group.addTask {
                try? await Task.sleep(for: patience)
                return true
            }
            var left = missing.count
            for await timedOut in group {
                left -= 1
                if timedOut || left == 0 { break }
            }
            group.cancelAll()
        }
        removeOldest()
    }

    private func save(_ url: URL) async {
        guard let data = try? await fetch(url), !Task.isCancelled, UIImage(data: data) != nil else { return }
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? data.write(to: file(for: url), options: .atomic)
    }

    private func file(for url: URL) -> URL {
        directory.appending(path: url.lastPathComponent)
    }

    private func removeOldest() {
        let files = (try? FileManager.default.contentsOfDirectory(
            at: directory, includingPropertiesForKeys: [.contentModificationDateKey]
        )) ?? []
        guard files.count > Self.limit else { return }
        let dated = files.map { file in
            (file, (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast)
        }
        for (file, _) in dated.sorted(by: { $0.1 > $1.1 }).dropFirst(Self.limit) {
            try? FileManager.default.removeItem(at: file)
        }
    }
}
