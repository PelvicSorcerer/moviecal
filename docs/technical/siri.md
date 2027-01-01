# Siri

How the iOS app opens its actions to Siri, and the pattern new actions copy. The rule for when a feature needs this is in `AGENTS.md` (Siri support). Checked against Apple's documentation, the guidance inside Xcode 27.3, and test builds on 2026-12-24 and 2026-12-25. What has been tried on an iPhone is under [Tried on an iPhone](#tried-on-an-iphone).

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
4. **Write the title, description and every parameter description for someone who has never seen the app.** Siri picks and fills the action from that text, and uses the description's search keywords to find it. Use the words people say. See [Getting Siri to pick the action](#getting-siri-to-pick-the-action).
5. **Say what happened, and show it** with a `SnippetIntent` (see [Pictures](#pictures)). Siri AI didn't draw our card for an entity returned with `ReturnsValue`.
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
- Any other movie can't: TMDb's catalog is too big to index. `AddMovieByTitleIntent` therefore takes the title as text and searches in the app. It adds a movie without asking only when exactly one result has that title, and that year if one was said. Otherwise it adds nothing and answers with its own list of up to four movies, even for one loose match. Movies already on the watchlist are marked "On your watchlist" before any tap, and Siri says so too, also when a single match is already there. Tapping another one adds it. If the person answers in words, Siri should run the action again with the exact title and year. Two other ways were tried: `needsDisambiguationError` works, but Siri draws that list itself, without posters; `requestChoice` probably caused an error on an iPhone, and Xcode's guidance keeps it for a small fixed set of options.
- The title is a required parameter, so Siri always gets one. The cost is that someone signed out may be asked for a title before being told to sign in.

### Getting Siri to pick the action

Nothing guarantees it. The guidance inside Xcode 27.3 (`siri-evaluations`) calls Siri nondeterministic: the same sentence can fail once and work the next time. It says to try at least three times before changing the app. What we do to improve the odds:

- **The add action's title and description use the sentence people say**, "add … to MovieCal", and say that a title may be unreleased or little known.
- **Adding a movie in the app is donated to Siri** (`SiriAddDonations`). [Apple says](https://developer.apple.com/documentation/appintents/bringing-custom-actions-and-content-to-siri) donations help Siri tell actions apart. Only adds to the person's own list count, because that is what the action does. Removing the movie before the app closes takes its donation back, and signing out clears them all.

Neither is proven to help here.

### Pictures

- **Siri AI showed pictures only in views the app draws.** Its own rows used neither the picture nor the subtitle from `displayRepresentation`, and it didn't use an entity's `CardSnippet`. This was one iPhone on 27.3. Apple's documentation says otherwise, so try again after an iOS update.
- **Return a `SnippetIntent`** (`ShowsSnippetIntent`), as `ShowMoviesIntent` does. Its buttons run an intent, and the system draws it again after a tap. Its text was readable, while a plain view (`ShowsSnippetView`) came out nearly white on white.
- **Keep it under 400 points tall.** That's the limit in [Apple's snippet guidelines](https://developer.apple.com/design/human-interface-guidelines/snippets), so the list holds four short rows.
- **Older Siri needs `ShowsSnippetView`,** because `SnippetIntent` starts at iOS 26. Give that view its own background.
- **Give `DisplayRepresentation.Image` data or a file.** Apple documents its `url` for files on the device, not web addresses.
- **Get pictures onto the device first.** Siri keeps a still copy of a card, so `AsyncImage` doesn't work there. `MoviePosterStore` saves small posters and waits at most two seconds. A missing poster never stops an action.

### Every set phrase needs a matching tool

Apple says that any tool in the app makes **all** of its set phrases unavailable to Siri, though they stay in Spotlight, the Shortcuts app and on the Action button. `AddMovieByTitleIntent` covers the three "Add a movie…" phrases, asking for the title if it's missing. The other actions pair up in [What each action does](#what-each-action-does). The tool is marked as starting at iOS 27.3 in the built app, so older versions should keep the phrases. In App Store and external TestFlight builds, [Apple says](https://developer.apple.com/documentation/appintents/siri-ai-developer-preview) the system ignores tools during the preview and Siri works with the app as it would without them, so the phrases should work there too. We infer the same for iPhones without Apple Intelligence and regions without it: Apple says only that the preview isn't available there. None of this is tested.

## What each action does

| Action | Set phrases and Shortcuts | Siri AI tool |
| --- | --- | --- |
| Add a movie | `AddMovieToWatchlistIntent` | `AddMovieByTitleIntent` |
| Remove a movie | `RemoveMovieFromWatchlistIntent` | `RemoveMovieByTitleIntent` |
| Move a movie to the top or bottom of a list | `MoveMovieInListIntent` (Shortcuts only, no set phrase) | `MoveMovieByTitleIntent` |
| Mark a movie watched | `MarkMovieWatchedIntent` | `MarkMovieWatchedByTitleIntent` |
| Find showtimes | `FindShowtimesIntent` | `FindShowtimesByTitleIntent` |
| Create a list | `CreateWatchlistIntent` | The same intent, with a gated `ToolIntent` extension |
| Open a movie's page | `OpenMovieIntent` | `OpenMovieByTitleIntent` |
| What comes out next on a list | `WhatComesOutNextIntent` | The same intent, with a gated `ToolIntent` extension |
| What's on a list | `WhatsOnListIntent` (Shortcuts only, no set phrase) | The same intent, likewise |
| Open a list | `OpenListIntent` | The same intent, likewise |
| Help Me Order, for a list | `HelpMeOrderIntent` (Shortcuts only, no set phrase) | The same intent, likewise |
| Add the movie on screen | None | `AddThisMovieIntent` |
| Search in the app | None | `SearchMoviesIntent`, through `.system.searchInApp` instead of a tool |
| When a movie comes out | `MovieReleaseDateIntent` (Shortcuts only, no set phrase) | The same intent, likewise |
| What friends want to see | `WhatFriendsWantToSeeIntent` | The same intent, likewise |
| Who wants to see a movie | `WhoWantsToSeeMovieIntent` | The same intent, likewise |
| Open Friends | `OpenFriendsIntent` (Shortcuts only, no set phrase) | The same intent, likewise |
| When friends are seeing a movie | `WhenAreWeSeeingMovieIntent` (Shortcuts only, no set phrase) | The same intent, likewise |
| Mark a time in a movie plan | `MarkPlanTimeIntent` (Shortcuts only, no set phrase) | The same intent, likewise |
| Say not this time to a plan | `SayNotThisTimeIntent` (Shortcuts only, no set phrase) | The same intent, likewise |
| Open a movie plan | `OpenMoviePlanIntent` (Shortcuts only, no set phrase) | The same intent, likewise |
| Pick a movie for tonight | `PickForTonightIntent` (Shortcuts only, no set phrase) | The same intent, likewise |
| What was picked for tonight | `WhatDidWePickIntent` (Shortcuts only, no set phrase) | The same intent, likewise |
| What my best seats are at a theater | `BestSeatsIntent` (Shortcuts only, no set phrase) | The same intent, likewise |

Apple allows an app ten App Shortcuts, and all ten are now in use. A new action with a set phrase has to take the place of one of them.

- **Adding a movie** from its Shortcuts tile or a set phrase asks for the title as text (`requestValue` on a `String`), then searches. The tile gives a movie question nowhere to type, only its suggestions, and there is nothing useful to suggest: the movies on the lists are already added. A title that clearly fits one movie adds it. Otherwise the person picks from the matches (`requestDisambiguation`), even if there is only one. A shortcut with a movie or a title already filled in skips the first question. The title has to be in the action's `parameterSummary`: tried on iOS 27.0, Shortcuts ended the action with no question and no error while it was left out.
- **Removing a movie** looks only at the person's own watchlist, and nothing is removed before a clear yes. Both actions ask with `requestConfirmation`, naming the movie and its year, even in a saved shortcut. Saying no or walking away makes it throw, so the request to remove is never sent. When no title clearly fits, the tool shows a list where the first tap only picks a movie and a second tap on the same row removes it. They are two different intents, so a double tap can't do both. A movie that is gone by the time the person says yes gets a plain answer, not an error. It uses a tool and not Apple's `.video.removeFromWatchList` category, for the same reasons as [adding](#which-route-adding-a-movie-uses).
- **Adding to or removing from a shared list** happens only when the person names it, and always asks first, naming the list, because other people see the change. The tools take the list's name as text (`listName`), not a `WatchlistEntity`: Siri could leave out a list it can't find, and the movie would go to the person's own watchlist. As text, the app sees the name, and one that fits nothing gets "I couldn't find a MovieCal list with that name". A name that fits several lists is asked about with `needsDisambiguationError`. Lists with exactly the same name can't be told apart in words, so nothing changes. In Shortcuts the list is a `WatchlistEntity`, whose `EditableWatchlistQuery` offers only lists the person can change. It throws when a saved shortcut's list is gone, so the shortcut can't carry on without one. A tap on a card carries its list's ID, so an older card can't change another list.
- **Moving a movie** (`SiriOrderService`) changes one order, one movie at a time: the list's own, or the person's own order of a shared list when they say "my order" (`OrderToMove`). It goes to the top, or below the last placed movie. It finds the movie and the list the way removing does, with the same card of choices and two taps, among the movies left to watch. A watched one gets a plain answer.
  - The two orders never change each other. Without "my order", a shared list's own order is meant. A list that isn't shared has only one, so "my order" means that one there.
  - In the person's own order of a shared list it never asks, not even for the first move, because only they see it.
  - Otherwise it asks first on a shared list, because the move is for everyone, and on any list nobody has arranged, because the move starts its order. On their own arranged list it moves at once. A movie already in that place gets an answer and no question.
  - After a yes the list is read again. If its order was cleared in the meantime, nothing moves, because nobody agreed to start a new one.
  - Whether the person may do this comes from the server's `canChange` for that order, not from `canEdit`. When a shared list's owner keeps the list order to themselves, anyone else hears that only the owner can change it, and nothing moves. Their own order works as before.
  - **Not opened to Siri:** any other place in the order, taking a movie out of it, and clearing it, and the owner's choice of who can change the list order, which affects other people and is rarely changed. Everyone's order can't be moved by hand at all.
- **Marking watched** looks only at movies on the person's lists. A mark belongs to the movie, so it shows on every list; a list name only narrows the search. Only the tool takes one. The tile and set phrases ask for the title as text, as adding does, so a loose match is never marked without asking.
- **Showtimes** follow the server's `theaterStatus`, and `showtimesDates` when that is `unknown`: movies without showtimes, such as ones that have left theaters or are only streaming, are never looked up, and don't count when two share a title. `nearHome` doesn't matter here: a movie asked for by name is looked up, and the answer says when nothing was found near the ZIP code. Search results don't carry either field, so the service reads the details of every result, not only the first 10, and remembers the answer for the day. Reading details uses no showtimes lookup, but each can be a TMDb request, so it reads a few at a time. If TMDb refuses one, the answer says to wait a minute, never that nothing is in theaters. The tile and set phrases ask for the title as text, as adding does. It starts from the home ZIP code, read from the server each time, or else the last one searched in the app. Another ZIP code can be given and is used just that once. The current location is left out: asking for it would need its own permission step, and saying a ZIP code works. The home ZIP code is set only in the app's Settings. The card keeps the source's credit, which its terms ask for. Redrawing the card or showing choices makes no request, because one source has a small weekly limit. When a limit is used up, the answer says so in the app's words, never that there are no showtimes. It needs an unlocked phone because the theaters give away roughly where the person lives.
- **Creating a list** isn't safe to repeat. When the outcome is unknown, the answer says to check the app first.
- **Opening a movie** looks on the person's lists first. One movie there with exactly that title opens, even if others share the title. Otherwise it searches too, and offers what it finds if no title clearly fits. Run from Shortcuts without a title, the action offers the movies on the lists (`suggestedEntities()`), since the Shortcuts tile has nowhere to type one. Both intents look in the background and finish with `OpenMoviePageIntent` (`opensIntent`), as does a tap on the card, so the app comes up only once there is a page to show. That intent moves the app through `AppNavigator`, which any later action that opens a screen should extend. Someone signed out gets the sign-in screen. A sheet the person is only reading closes; one they are typing in stays, with the page waiting behind it.
- **Questions about lists and dates** (`SiriAnswerService`) change nothing, so they never ask which movie was meant: when several fit, the answer gives each one's date. Lists are `WatchlistEntity`, which Siri AI finds in Spotlight. Every answer reads the list from the server again, so one the person has lost is never read out. Without a list, the answer is about the person's own. As in the app, movies already watched are left out. Siri says at most three titles from a list, and the card shows eight. What's on a list goes by the order the app opens it in: the list's own, else the person's own on a shared list. Otherwise it names the latest added. Only placed movies are said to be first.
  - On a shared list the answer says which order it read. It can also be asked for the list order, "my order" or "everyone's order" (`OrderToRead`), and says plainly when there is none. It never says who has made an order.
  - Release dates stay plain `yyyy-MM-dd` text and are compared with the phone's own day, so a time zone can't shift them.
- **Opening a list** takes an optional list, so someone signed out gets the sign-in screen rather than a question. Without one it shows all lists. A list the app knows opens at once and reloads itself, and its screen says so if the person has lost it.
- **Help Me Order** opens the app on its first step for the list named, or for the person's own: a round of up to five suggested movies without a place or, when every movie has one, a check of up to five pairs. The answer fits both, because only the app knows which it will be. On a shared list that step asks whom the order is for, unless the person can change only their own. The movies are picked and the questions answered in the app, never by voice, so the action changes nothing itself. It goes through `AppNavigator.listToOrder`, which the list's screen takes once the list has loaded and any other sheet has closed.
- **Placing a movie that was just added** isn't offered by voice, on purpose. A movie added with Siri or Shortcuts goes last and the answer stays short. Moving it to the top, or the app, can place it.
- **Questions about friends** (`SiriFriendsService`) say other people's names, so they always need an unlocked phone. The names, of circles too, are never logged, saved, donated or put into Spotlight.
  - Both read the movies in common and then all the person's circles from the server each time. An answer is dropped if another account signed in while it was being read.
  - Someone in several circles hears which circle each friend is in: "In Friday Crew, Sam and Ben want to see Dune: Part Three. In Family, Jo does." The card has a line for each circle, and fewer movies when that takes more room. Someone in one circle hears no circle's name. Alone means alone in all of them.
  - "What do my friends want to see" matches the Friends tab, so in each circle it leaves out movies the server calls `alreadyKnown`: everyone named is on a shared list with it that the person counts too. Out loud, it names at most three circles for a movie and counts the rest.
  - "Who wants to see …" looks on the lists that count in each circle, which are the person's own watchlist and the shared lists they chose for that circle in Lists to Compare, and names everyone. A movie that isn't there gets the same answer whether or not a friend has it. If it counts in one circle and not in another, the answer says only that it isn't on a list they compare with the other. One they have watched says so, because the server no longer compares it.
  - Several movies that fit a title each get an answer, up to four, so nothing is asked.
  - The words speak of wanting to see a movie, never of going.
  - **Not opened to Siri:** starting or joining a circle, inviting, renaming, removing someone, leaving, and choosing which lists count. They change things for other people or what those people see about the person, and an invite link is a secret: it never goes to Siri, a donation or a log. Friends and circles don't go into Spotlight either.
- **Movie plans** (`SiriPlanService`) say other people's names, so every action needs an unlocked phone. Plans are read from the server each time, nothing searches for showtimes, and names, of circles too, are never logged, saved or donated.
  - "When are we seeing …" gives the picked time, the theater and who is going, or how many friends have answered, in the app's words. Several plans that fit a title each get an answer. Without a title, it says the next picked one.
  - Marking a time always asks first, naming the movie, day, time and theater, because friends see it. The words never sound like a promise: a time "works for you", and nobody is "going" until a time is picked. Siri's own words are guided only by the action's description.
  - A day, time, theater and movie are each optional and only narrow the search. If several times are left, `needsDisambiguationError` asks which one, as text, because Siri AI draws that list itself. If none is left, it lists the times there are and changes nothing.
  - The server replaces the whole answer, so after a yes the plan is read again and the mark is added to what is there. Not This Time takes the marks off, says how many first, and stops if they changed in the meantime.
  - Two plans for one movie in two circles are told apart by the circle's name: in the answer to "When are we seeing …", in the list of times or plans to choose from, and in the question before anything changes. A movie with one plan is said without a circle. Not This Time asks "Which plan?" and gets the answer back as the title, such as "Dune: Part Three (2026) with Family", so that name works as a title in every plan action.
  - The same time in two plans for one movie in one circle, or in two circles whose names sound the same, can't be told apart in words, so nothing changes.
  - The app gets the plan as Siri left it (`MoviePlans.received`), so a later tap there can't undo the mark.
  - The card, or the question when there is no card, keeps the showtimes source's credit.
  - **Not opened to Siri:** starting a plan, adding times, picking or changing the time, joining or dropping out of a picked time, and cancelling. They need the whole plan in view, or change it for everyone. The calendar link never goes to Siri. Plans don't go into Spotlight.
- **Tonight's vote** (`SiriVoteService`) is for shared lists. Both actions only read, and need an unlocked phone.
  - "Pick a movie for tonight" opens the vote's screen through `AppNavigator.openVote(on:)`, which shows "Who's watching?" when none is open. With several shared lists that have someone else on them, `needsDisambiguationError` asks which one. With none, it says so.
  - The place, home or a theater, is optional (`PlaceToWatch`). It only chooses "At home" or "At a theater" beforehand on that page, through `TonightsVote.placeAsked`. The person still confirms the ZIP code and starts the vote. If a vote for the other place is already open, that one opens, and Siri says which kind it is. Siri never says a ZIP code or takes one here.
  - "What did we pick" gives tonight's pick, else the best match once everyone has finished, else how many people still have to answer. Without a list it covers every shared list with something for tonight, up to three, so nothing is asked. A vote on this phone counts too: `TonightsVotes` knows it, the server doesn't.
  - Someone who wasn't asked to the vote hears that, and no result.
  - In a vote for a theater (MOV-779), a movie is never the best match once its last showing has started, also on one phone. When every movie has run out, Siri says so.
  - The pick and the best match come with "to watch at home" or "to see at a theater", and at a theater with the next showing and its theater. A pick with no showing left is no longer suggested: Siri says that it has no more showings tonight. A pick doesn't say where it is for, so Siri goes by the vote it came from, and leaves the place out once that vote has ended. Someone who wasn't asked hears the place without a showing. The card keeps the showtimes source's credit.
  - The list is a `WatchlistEntity`. `VoteListOptions` offers only lists that can vote in Shortcuts. My Watchlist gets an answer that says why not.
  - **Not opened to Siri:** starting a vote, because it notifies people. Voting, because answers are private and saying one aloud gives it away. Choosing the movie, trying more and starting over. Siri never says an answer, how many people gave one, who voted or who is still to answer.
- **Best seats** (`SiriSeatService`) only reads the person's own notes, from the server each time, and looks up no showtimes. It needs an unlocked phone, because the theaters give away roughly where the person lives. Theaters and notes are never logged, saved by us, donated or put into Spotlight. A theater picked in a saved shortcut stays in that shortcut.
  - With an auditorium's number it says that one's rows and the best one. Without one, it says how many auditoriums have notes at the theater and shows them on the card. Up to five come with what their seats look like, layouts first. More stand in order of number, without it, up to twelve.
  - The theater is text, so one without notes gets an answer that says so and names up to three that have them. Part of a name is enough, and "Rogers Town" finds "Rogers Towne". If several fit, `needsDisambiguationError` asks which, even when only one has the number asked for. Two theaters with the same name can't be told apart in words, so the answer points to the app.
  - `SeatTheaterOptions` offers only theaters with notes in Shortcuts.
  - **Not opened to Siri:** adding, changing and deleting, because a layout is easier to type in the app.
- **Searching** uses Apple's `.system.searchInApp` category, which Siri handles without a tool. It needs iOS 27.0.
- **"Add this"** is its own tool with a movie parameter, because `AddMovieByTitleIntent` takes text. Movie rows, the movie page, the About page in Help Me Order and rows of lists carry their entity (`showsToSiri`, iOS 18.4). Siri gets only an ID and looks it up through the entity's `defaultQuery`, so `SiriLibrary` remembers the movies shown.
- **Spotlight** holds the person's lists and the movies on them, by title, year, overview and list name only. A movie opens its page and a list opens itself, through the two `OpenIntent`s Apple asks for.
  - `SiriLibrary` keeps it matching the server: when the app opens, after a change to the lists, and when a list turns out to be lost. Until the app next opens, a list lost elsewhere can still show up, but opening it says it's unavailable.
  - It empties at sign-out, account deletion and before another account's lists go in. If it can't be sure what the index holds, it empties it first.
  - The simulator's search screen (iOS 27.0) shows no app's entries, not even a plain test item, though the index holds them. Tapping a result needs an iPhone.
  - The index is locked while the phone is. iOS can ask for lost entries from 27.0 on; before that, a daily refresh puts them back.

## Which route adding a movie uses

| | Tool (in the app now) | Apple's `.video.addToWatchList` category |
| --- | --- | --- |
| App Store builds | No, during the preview | Yes |
| Set phrases in Siri | Turned off where Siri AI can run tools: builds from Xcode or internal TestFlight | Kept |
| Finds a movie by title | The app searches | Through our text search. Siri added the first of three exact matches without asking |
| Builds with an iOS 18 target | Yes | Yes, without the category's playback part and without warnings |
| Advisor | No findings | No findings |
| Cost | One small intent | Five more types, mostly empty (cast, genres, trailers) |
| Main doubt | None in Apple's documentation | It can add the wrong movie. Without naming MovieCal, the request may also go to the TV app (untested) |

Apple doesn't allow both on one action. The tool is in the app because Apple documents exactly this use and later actions have no matching category. The category version is ready to try on the branch `agent/MOV-573-video-category-trial`, which swaps it in for the tool. It worked on an iPhone and is the only one that would reach the App Store, but it added a movie without asking when three had the same title, so **we keep the tool**. Before an App Store release, look again at whether the category can be made to ask.

## Tried on an iPhone

The checks compile the iOS 27.3 code but never run it, because the hosted Mac is older than 27.3. Record results here:

- [x] Tool: one sentence naming MovieCal and the movie adds it. "Add The Debut from 2000 to my MovieCal watchlist" worked on 1.0 (3), 2026-12-24.
- [x] Tool: `requestChoice`. "Add The Debut to my MovieCal watchlist", which fits two movies, ended in Siri's "Sorry, there's something wrong" on 1.0 (3). Adding the year, which skips the question, worked, so `requestChoice` is the likely cause.
- [x] Tool: `needsDisambiguationError`. Siri AI asked which movie on 1.0 (5) and (6), and tapping one on (6) added it, 2026-12-25. Its list had no posters.
- [x] Tool: a `SnippetIntent` with posters and buttons, returned as the result. It showed, and tapping a row redrew it, on 1.0 (7), 2026-12-25. The same list in `requestConfirmation` also showed, with an extra Add button.
- [x] Category: "Add Halloween to my MovieCal watchlist" reached MovieCal on 1.0 (7) and showed a poster, but added the 1978 movie without asking.
- [x] Tool: "Add dune to moviecal" showed four movies with posters on 1.0 (8), 2026-12-25. Tapping one that was already on the watchlist only turned its plus into a check mark, which looked as if nothing had happened, so such movies are now marked from the start.
- [x] Tool: "add Ray Gunn to moviecal" on 1.0 (8), 2026-12-25, ended in Siri's "no matching service or tool", and no search for it reached the server, so Siri probably never ran the tool. About ten minutes later it worked with the same build.
- [ ] Tool: with the title and description that say "add … to MovieCal", sentences naming only an unreleased movie work more often. Try each at least three times.
- [ ] Tool: the finished version. Tapping a poster adds the movie, saying "the 2018 one" adds that one, and Siri never picks one itself, even for a single loose match. Only the action's description tells Siri to wait, so watch for an add nobody asked for.
- [ ] Tool: two adds in one conversation add two different movies.
- [ ] Tool: the card after an add has a poster and readable text, in light and dark mode.
- [ ] The set phrases still work on iOS 18 to 27.2, and on a 27.3 iPhone without Apple Intelligence. Apple doesn't say what happens on the second.
- [ ] Mark watched, showtimes and create a list: each works by voice with Siri AI, and by set phrase on an iPhone without it.
- [ ] Showtimes: with a home ZIP code they are for there, and "near 38103" gives theaters in Memphis without changing it.
- [ ] Mark watched and showtimes: a title two movies share shows a list, and a tap marks the movie or shows its times in place of the list.
- [x] Remove a movie, from its Shortcuts tile on an iOS 27.0 simulator, 2026-12-26: a shared title asked which one, the question named the movie and year, Cancel sent no request to remove, and Remove took the movie off.
- [ ] Remove a movie: "Remove Dune: Part Three from my MovieCal watchlist" asks first, with the year and a Remove button. Yes removes it. No, and walking away, change nothing.
- [ ] Remove a movie: a title two movies share, or only part of a title, shows a list. One tap turns that row red, and only a second tap removes it.
- [x] Shared lists, from the Shortcuts editor on an iOS 27.0 simulator with a pretend server, 2026-12-26: adding and removing named the list and asked first, and Cancel on the removal sent no request to remove. A shortcut whose list was gone said so and changed nothing.
- [ ] Shared lists: "Add Dune: Part Three to our family list in MovieCal" names the list and asks first. Yes adds it, no changes nothing, and asking again says it's already there. Removing works the same way.
- [ ] Shared lists: a name that fits two lists brings up a question, and an unknown name changes nothing, not even the personal watchlist.
- [ ] Move a movie: "Move Dune: Part Three to the top of my MovieCal watchlist" makes it first, and the app shows it. "To the bottom" puts it below the last placed movie. On a shared list, and on one nobody arranged, it asks first, and no changes nothing.
- [ ] Move a movie: a title two movies share shows a list. One tap picks a movie, and only a second tap moves it.
- [ ] My order: "Move Dune: Part Three to the top of my order on" and a shared list's name moves it without asking, and the list order in the app stays the same. Without "my order" it asks first, for everyone. Siri doesn't take "my list" for "my order".
- [ ] A shared list whose owner chose "Only me" under Who Can Change the List Order: someone else asking to move a movie there hears that only the owner can change the order, and nothing moves. "To the top of my order" still works.
- [ ] "What's first in my order on" and "What's first in everyone's order on", with a shared list's name, each say which order it is, or that there is none yet.
- [ ] Help Me Order: "Help me order my MovieCal watchlist" opens the app on the grid of posters with up to five picked, or on "Still the right way round?" when every movie has a place, with the app closed, in the background and open on another tab. With the phone locked, it asks to unlock first.
- [ ] "What's on my MovieCal watchlist?" names the first movies of an arranged list in order.
- [ ] The link in the showtimes card's credit opens.
- [ ] Open a movie: "Show Dune: Part Three in MovieCal" opens its page with the app closed, in the background and open on another tab. Apple doesn't say whether a tool may end with `opensIntent`, or whether a tap on a card may bring up the app, so check both.
- [ ] The three questions: "What comes out next on MovieCal?", "What's on my MovieCal watchlist?" and "When does Dune: Part Three come out on MovieCal?" each get a short answer with the app closed, and a card with readable text in light and dark mode. The card is a plain view with its own background, not a `SnippetIntent`.
- [ ] A shared list is found by its name: "What comes out next on my Horror list in MovieCal?"
- [ ] "Open my Horror list in MovieCal" and "Search MovieCal for Dune" land on the right screen, with the app closed and open. Signed out, they show the sign-in screen.
- [ ] "Add this to my watchlist" on a movie's page, and "add the second one" in search results, add the right movie.
- [ ] A listed movie and a shared list turn up in the Home Screen search and open. After signing out, neither does.
- [ ] Friends: "What do my friends want to see in MovieCal?" and "Who wants to see Dune: Part Three in MovieCal?" give the names the app shows, by voice and from Shortcuts. With the phone locked, both ask to unlock first. "Open Friends in MovieCal" opens the tab.
- [ ] Plans: "When are we seeing Dune: Part Three in MovieCal?" gives the app's day, time and theater. "I'm in for Friday at 7 for Dune in MovieCal" asks first, reads 7 as 7 PM, and never says you're going. No changes nothing.
- [ ] Plans: a day with several times brings up a list, and tapping one leads to the question. "Not this time for Dune in MovieCal" asks first.
- [ ] Friends: asking who wants to see a movie that isn't on your watchlist or a list you compare says only that it isn't there. For one that is only on a shared list you compare, the names match the app's.
- [ ] Several circles: "What do my friends want to see in MovieCal?" and "Who wants to see Dune: Part Three in MovieCal?" name the circles and friends on the Friends tab and the movie's page. An account in one circle hears no circle's name.
- [ ] Several circles: with a plan for one movie in each of two circles, "When are we seeing Dune: Part Three in MovieCal?" answers for each with its circle. "Not this time for Dune: Part Three in MovieCal" asks which plan, and only the one picked changes.
- [ ] Tonight's vote: "Pick a movie for tonight in MovieCal" opens the vote, or "Who's watching?", with the app closed and open. With several shared lists it asks which one first. Nobody gets a notification from it.
- [ ] Tonight's vote: "Pick a movie to see at a theater tonight in MovieCal" opens the page with "At a theater" chosen and the home ZIP code in sight, and starts nothing. While a vote for home is open, that one opens and Siri says it is for home.
- [ ] Tonight's vote: "What did we pick in MovieCal?" names the pick. While someone still has to answer, it says only how many.
- [x] Best seats, from the Shortcuts editor on an iOS 27.0 simulator with a pretend server, 2027-01-01: without a theater it asked which, an auditorium's number gave its rows, and only theaters with notes were offered. Shortcuts showed about 340 points of a card with twelve auditoriums, and the rest scrolled.
- [ ] Best seats: "What are my best seats at Rogers Towne in MovieCal?" shows the auditoriums there, and "in auditorium 11" gives its rows and the best one. A theater without notes gets an answer that says so. With the phone locked, it asks to unlock first.
