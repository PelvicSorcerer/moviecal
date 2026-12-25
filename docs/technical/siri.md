# Siri

How the iOS app opens its actions to Siri, and the pattern new actions copy. The rule for when a feature needs this is in `AGENTS.md` (Siri support). Checked against Apple's documentation, the guidance inside Xcode 27.3, and test builds on 2026-12-24. What has been tried on an iPhone is under [Tried on an iPhone](#tried-on-an-iphone).

## Two kinds of Siri

| | Who has it | How it finds an action |
| --- | --- | --- |
| Set phrases (App Shortcuts) | iOS 18 and later | The phrases in `MoviecalShortcuts`. Siri asks for the movie. |
| Siri AI | iOS 27.3 and later on an Apple Intelligence iPhone | A normal sentence naming MovieCal, or any sentence while MovieCal is open. |

During [Apple's preview](https://developer.apple.com/documentation/appintents/siri-ai-developer-preview), Siri AI runs an app's own actions only in builds from Xcode or internal TestFlight. In App Store and external TestFlight builds, it uses only actions that fit one of Apple's built-in categories ("schemas").

## The pattern

1. **Put the work in a plain Swift service** such as `SiriWatchlistService`, tested in `MoviecalTests` without a simulator. The intent only calls it. Errors are `SiriError`, whose wording is fixed.
2. **For iOS 18, write an ordinary `AppIntent`** and, if it deserves a set phrase, an `AppShortcut`.
3. **For Siri AI, make it a tool.** Which way depends on the parameters:
   - *They're plain values, or things Siri can find* (see below): leave the intent as it is and add a gated extension. Never put `@available` on an intent that already works on older iPhones. This form comes from the guidance inside Xcode 27.3; Apple's website shows only `@AppIntent(.tool)`. A test build with an iOS 18 target accepted it.

     ```swift
     @available(iOS 27.3, *)
     extension SomeIntent: ToolIntent {}
     ```
   - *Otherwise:* write a separate `@available(iOS 27.3, *) @AppIntent(.tool)` intent over the same service, as `AddMovieByTitleIntent` does.
4. **Write the title, description and every parameter description for someone who has never seen the app.** Siri picks and fills the action from that text alone.
5. **Say what happened, and return the result** (`ReturnsValue`), so Siri can use it in a next step.
6. Set `authenticationPolicy` to `.requiresLocalDeviceAuthentication` for anything that reads or changes a person's lists. Confirm before deleting or affecting other people, not before adding.
7. **Build, then run Apple's Siri Integration Advisor** and fix what applies:

   ```sh
   DEVELOPER_DIR=/Applications/Xcode_27.3.app/Contents/Developer \
     xcrun sirimetadataanalyzer path/to/Moviecal.app
   ```

### What Siri AI can find

Apple recommends Spotlight (`IndexedEntity`) or, for a small set, a query that returns everything (`EnumerableEntityQuery`). Its website also mentions `DynamicOptionsProvider` for a parameter's choices.

The guidance inside Xcode 27.3 (`siri-app-integration`, tool intents) says that for a tool Siri AI **doesn't call a text search** (`EntityStringQuery`). Apple's website says only that Siri runs "the entity's query". We follow the Xcode guidance, but haven't tested it. So:

- Movies already on a list, and the lists themselves, can be found once they are made available that way.
- Any other movie can't: TMDb's catalog is too big to index. `AddMovieByTitleIntent` therefore takes the title as text and searches in the app. It adds a movie without asking only when exactly one result has that title, and that year if one was said. Otherwise Siri asks which one: the action throws `needsDisambiguationError` with up to five movies, and the system runs it again with the answer in the `movie` parameter. Don't use `requestChoice` for this: Xcode's guidance keeps it for a small fixed set of options, and it failed on an iPhone.
- The title is a required parameter, so Siri always gets one. The cost is that someone signed out may be asked for a title before being told to sign in.

### Pictures

- **After an action, return the thing it acted on.** `MovieEntity` has a [card](https://developer.apple.com/documentation/appintents/presenting-an-entity-as-a-card-snippet) (`MovieCard`), which Siri AI can show for a returned movie. Actions without Siri AI return the same view with `ShowsSnippetView`; Apple says Siri AI "might not display" that one.
- **In a list of choices, Siri uses the `displayRepresentation`,** including its image. Siri decides whether to show it.
- **Get pictures onto the device first.** Siri keeps a still copy of a card, so `AsyncImage` doesn't work there. `MoviePosterStore` saves small posters and waits at most two seconds. A missing poster never stops an action.

### Every set phrase needs a matching tool

Apple says that any tool in the app makes **all** of its set phrases unavailable to Siri, though they stay in Spotlight, the Shortcuts app and on the Action button. `AddMovieByTitleIntent` covers the three "Add a movie…" phrases, asking for the title if it's missing. The tool is marked as starting at iOS 27.3 in the built app, so older versions should keep the phrases. We infer that the phrases also keep working wherever Siri AI can't run tools: App Store builds during the preview, iPhones without Apple Intelligence, and regions without it. Apple doesn't say so, and none of this is tested.

## Which route adding a movie uses

| | Tool (in the app now) | Apple's `.video.addToWatchList` category |
| --- | --- | --- |
| App Store builds | No, during the preview | Yes |
| Set phrases in Siri | Turned off | Kept |
| Finds a movie by title | The app searches | Through our text search: the build accepts it for this route, but whether Siri calls it is untested |
| Builds with an iOS 18 target | Yes | Yes, without the category's playback part and without warnings |
| Advisor | 4 notes: `MovieEntity` properties have no descriptions, which need an iOS 27.3 target | No findings |
| Cost | One small intent | Five more types, mostly empty (cast, genres, trailers) |
| Main doubt | None in Apple's documentation | Apple describes it as the watchlist "in the TV app", so Siri may send the request there |

Apple doesn't allow both on one action. The tool is in the app because Apple documents exactly this use and later actions have no matching category. The category version is ready to try on the branch `agent/MOV-573-video-category-trial`, which swaps it in for the tool. **If it works on an iPhone, switch to it:** it's the only one that would reach the App Store.

## Tried on an iPhone

The checks compile the iOS 27.3 code but never run it, because the hosted Mac is older than 27.3. Record results here:

- [x] Tool: one sentence naming MovieCal and the movie adds it. "Add The Debut from 2000 to my MovieCal watchlist" worked on 1.0 (3), 2026-12-24.
- [x] Tool: `requestChoice`. "Add The Debut to my MovieCal watchlist", which fits two movies, ended in Siri's "Sorry, there's something wrong" on 1.0 (3). Adding the year, which skips the question, fixed it, so the tool now throws `needsDisambiguationError` instead.
- [ ] Tool: when several movies fit, Siri AI asks which one, with posters, and adds the answer. It never picks one itself, even when a single result fits loosely.
- [ ] Both: the card with the poster appears after an add.
- [ ] Category: the same sentence reaches MovieCal and not the TV app, with MovieCal closed and open.
- [ ] The set phrases still work on iOS 18 to 27.2, and on a 27.3 iPhone without Apple Intelligence. Apple doesn't say what happens on the second.
