import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { PageHeader, TextLink } from '../ui';

export const metadata: Metadata = {
  title: 'Privacy policy',
  description: 'What moviecal stores, who else handles it, and how to get a copy or delete your account.',
};

// Every statement on this page describes what the code and the production setup
// do today. If you change what is stored, sent to another company or kept in the
// browser, change this page and the date in the same pull request.
const LAST_UPDATED = 'January 1, 2027';
const CONTACT_EMAIL = 'privacy@pelvicsorcerer.com';
const GOOGLE_POLICY_URL = 'https://developers.google.com/terms/api-services-user-data-policy';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function List({ children }: { children: ReactNode }) {
  return <ul className="flex list-disc flex-col gap-2 pl-5">{children}</ul>;
}

export default function PrivacyPage() {
  const contact = <TextLink href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</TextLink>;

  return (
    <div className="flex max-w-2xl flex-col gap-6 text-base text-ink">
      <PageHeader title="Privacy policy" description={`Last updated ${LAST_UPDATED}`} />

      <p>
        moviecal is a small personal project for keeping movie lists and seeing release dates in your
        calendar. This page says what it keeps about you, who else handles it, and what you can ask for.
      </p>
      <p>
        There are no ads, no analytics and no tracking cookies. We do not sell your information or share
        it for advertising, and we do not use it to train AI models.
      </p>

      <Section title="What we keep">
        <List>
          <li>Your email address, to sign you in and to send account emails.</li>
          <li>
            Your password, if you choose one. It is kept only in a scrambled form that cannot be read
            back.
          </li>
          <li>
            Your lists, the movies on them, which movies you have marked as watched, and which lists you
            share or have joined.
          </li>
          <li>
            For each friends circle you are in: its name, the name you typed for your friends to see, when you
            joined, who else is in it and which of your shared lists you chose to compare in it.
          </li>
          <li>
            If you are in a movie plan with friends: the movie, who started it and who was asked, the
            theaters and times offered, which times you marked or that you said not this time, the time
            picked and whether you are going.
          </li>
          <li>
            On a shared list: the name you chose for the others on it to see, and the movie picked for
            tonight, when and by whom.
          </li>
          <li>
            If you are asked to a vote on a shared list: who was asked, the movies offered, your answers and
            when you finished. If it is for a theater: also the ZIP code and day it was started with and
            the showtimes found near there. We also keep how many times you had theaters looked up for a
            vote on the latest day, to limit it, but not where.
          </li>
          <li>
            If you save a home ZIP code: that ZIP code, with your account. Only you can see it. Friends
            and people on your shared lists cannot. We use it to work out which movies play near you, for
            you alone. You can change or remove it at any time, and deleting your account deletes it. What
            we find out about the theaters in an area is kept without anyone’s name or ZIP code. Because
            a new home ZIP code makes us look up the theaters near it, we also keep how many times yours
            did so on the latest day, to limit it.
          </li>
          <li>
            If you save notes about the best seats in a theater: the theater, the auditorium, what its
            seats look like and the rows you like. Only you can see them. Friends and people on your
            shared lists cannot. You can change or remove them at any time, and deleting your account
            deletes them.
          </li>
          <li>Your private calendar link, and the invite links for lists you share and for your circles.</li>
          <li>
            If you turn on notifications in the iPhone app: an address Apple gives the app for reaching it
            on that phone, when you turned them on and when the app last confirmed it. We delete it when
            you turn notifications off in the app, sign out on that phone or delete your account, or when
            Apple tells us the phone can no longer be reached.
          </li>
          <li>Records of when your account was created and when you signed in.</li>
        </List>
        <p>
          If you start creating an account and do not finish, we may still have the email address you
          typed or, with Google or Apple, the details they sent us. You can ask us to delete them.
        </p>
        <p>
          We do not keep your location. If you choose to look up showtimes where you are, your browser or
          the app sends us your approximate location once. We use it to find the nearest ZIP code and do
          not save it, log it or pass it on to the showtimes services, which get only the ZIP code or the
          area around it.
        </p>
      </Section>

      <Section title="Sign in with Google and Apple">
        <p>
          If you sign in with Google, Google gives us your name, your email address, the address of your
          profile picture and an ID for your Google account. moviecal asks for nothing else. It cannot
          read your Gmail, calendar, contacts or files.
        </p>
        <p>
          If you sign in with Apple, Apple gives us an ID for your Apple account, your email address (or
          a private relay address if you choose to hide yours) and, sometimes, your name.
        </p>
        <p>
          We use these details only to create your account and sign you in. We do not show the
          name or picture they send us anywhere; friends see only the name you type yourself. If you create your account with Google or Apple, the email address they send
          becomes your moviecal email address: we send account emails to it, and the owner of a shared
          list you join can see it. Connecting Google or Apple to an account you already have does not
          change its email address.
        </p>
        <p>
          Our use of information from Google follows the{' '}
          <TextLink href={GOOGLE_POLICY_URL}>Google API Services User Data Policy</TextLink>, including
          its Limited Use requirements. It is passed only to the services that run moviecal, listed
          below, except that the owner of a shared list you join can see your email address.
        </p>
      </Section>

      <Section title="Shared lists">
        <List>
          <li>Everyone on a shared list can see its name and its movies.</li>
          <li>The owner of the list can also see each member’s email address. Other members cannot.</li>
          <li>
            If you choose a name for a shared list, everyone on it can see that name. It is used
            only on that list, and deleted when you leave it.
          </li>
          <li>
            We do not show others what you have marked as watched. Choosing what to vote on leaves out movies
            that anyone voting has watched, though, so the others may be able to tell that you have watched one.
          </li>
          <li>
            Anyone who has an invite link can sign in, see the list’s name and join it, so share it
            carefully.
          </li>
        </List>
      </Section>

      <Section title="Voting on what to watch tonight">
        <List>
          <li>
            Everyone on the shared list can see that a vote is on, who was asked and who has finished. Only
            the people voting see its movies. You need a name on the list to start or answer one.
          </li>
          <li>
            Nobody else sees your answers. Once everyone has finished, the people voting see only how many
            said yes, fine or no to each movie. When only two of you vote, or when someone leaves, that can
            be enough to work out what a person said.
          </li>
          <li>
            If you start a vote for a theater, everyone asked to it sees the ZIP code you chose, with the
            theaters and times near it. The others on the list see only that it is for a theater. We never
            take your home ZIP code for this without you confirming it. The ZIP code is kept with the vote
            and deleted with it. If people vote by passing one phone around, we use it to look up
            showtimes and do not save it.
          </li>
          <li>
            A vote is over after 12 hours. Ending it deletes it with its answers. Otherwise we keep the last
            vote on a list, shown to nobody, until the next one replaces it or the list is deleted. If you
            leave the list, are removed or delete your account, your answers are deleted.
          </li>
          <li>If you vote by passing one phone around, the answers stay on that phone and are never sent to us.</li>
          <li>
            The movie anyone picks for tonight, and who picked it, is shown to everyone on the list for 12
            hours. After that we keep the last pick, shown to nobody, until the next one replaces it or the
            list is deleted. If you leave the list or delete your account, nothing records that you picked it.
          </li>
        </List>
      </Section>

      <Section title="Friends circles">
        <List>
          <li>
            Everyone in a circle can see its name, the name you typed for it, when you joined and who is in
            charge, which is whoever has been in it longest.
          </li>
          <li>
            You can be in several circles. We do not tell friends in one that you are in another, and each
            compares only its own people’s movies.
          </li>
          <li>
            We compare your lists with your friends’ to find movies you both want to see. We take a movie
            as one you want to see if it is on your My Watchlist, or on a shared list you chose to
            compare in that circle, and you have not marked it as watched. Friends in it who want to see
            the same movie see your name on it. When you mark it as watched, or it is no longer on a list
            you compare, your name stops showing on it.
          </li>
          <li>
            A shared list is compared only if you turn it on, separately for each circle. Then every
            movie on it is one you want to see, whoever added it, until you mark it as watched. Only you
            choose this for yourself, and we do not tell the list’s other members. Leaving that circle or the list ends it.
          </li>
          <li>
            Being in a circle does not show friends your email address, your other movies, what you have
            marked as watched, the names of your lists or which list a movie is on. If you and a friend
            are on the same shared list and both compare it, they may be able to tell that you do.
          </li>
          <li>
            Anyone who has the circle’s invite link can sign in, see the circle’s name and the names of
            the people in it, and join, so share it carefully. A link works for up to seven days.
          </li>
          <li>
            If you leave, are removed or delete your account, your name is deleted from the circle and
            your friends stop seeing it. A circle is deleted when the last person goes.
          </li>
        </List>
      </Section>

      <Section title="Movie plans">
        <List>
          <li>
            Only the people asked to a plan, and the person who started it, can see it. If that person
            leaves the circle, whoever is in charge of the circle can see it too.
          </li>
          <li>
            They see everything in it: the movie, the times, which ones each person marked, who said not
            this time and who is going.
          </li>
          <li>
            If you leave the circle, are removed or delete your account, your answers are deleted from
            every plan. Times you added stay, with nothing recording that you added them.
          </li>
          <li>
            A plan stops being listed the day after its time but is kept until it is cancelled or its
            circle is deleted. Cancelling deletes it for everyone.
          </li>
          <li>
            People in a plan who turned on notifications are told when it is started, when a time is
            picked or changed and when it is cancelled, and whoever runs it when everyone has answered.
            A notification can show your name, the movie and the time on their lock screen, but not the
            theater or who else is going.
          </li>
          <li>
            People in a vote on a shared list who turned on notifications are told when it starts, when
            movies are added and when the result is ready. A notification can show the list’s name and
            the name of whoever started, and say that it is for a theater, but never which one, the ZIP
            code, an answer, a movie or the result.
          </li>
        </List>
      </Section>

      <Section title="Your calendar link">
        <p>
          Your calendar link is private but needs no password. Anyone who has it can read the movies in
          your calendar: their titles, release dates and descriptions, and the names of the lists they are
          on. This includes movies on shared lists. If you are going to the time picked in a movie plan
          with friends, they can also read the movie, theater, time and any format and ticket link, but
          not who is going. The calendar app you add it to, such as Apple Calendar
          or Google Calendar, receives the same information. If the link gets out, reset it on the{' '}
          <TextLink href="/settings/calendar">Calendar page</TextLink> and the old one stops working.
        </p>
      </Section>

      <Section title="Cookies and your browser">
        <List>
          <li>Two cookies keep you signed in. They last up to 30 days from when they are last renewed.</li>
          <li>
            A few short-lived cookies, lasting a day at most, carry you through signing in, creating an
            account, resetting a password or confirming with Apple that you want to delete your account.
          </li>
          <li>
            If you look up showtimes, your ZIP code is saved in your browser, or in the app until you sign
            out, so you do not have to type it again. We do not save it with your account unless you
            choose to save it as your home ZIP code.
          </li>
          <li>
            Your browser, or the app on your phone, remembers for each account whether you are done with
            the welcome for new people and the calendar tip on the Watchlists page, so that they do not
            come back. Deleting your account there clears it.
          </li>
          <li>
            For each friends circle you are in, your browser, or the app on your phone, remembers which
            of the movies you have in common you have already seen listed, so that it can mark new ones,
            and whether you have answered the question about which lists to compare. It keeps no names. What
            it keeps for a circle is cleared when you leave that circle there, and all of it when you
            delete your account there.
          </li>
          <li>
            It also remembers which movie plans you have opened, with a short code for how each looked, so
            that it can mark new and changed ones. It keeps no names, movies or answers for this. A plan
            is forgotten there once it is over or cancelled, and all of them when you delete your account
            there.
          </li>
        </List>
      </Section>

      <Section title="Other services we use">
        <List>
          <li>
            <strong>Supabase</strong> stores accounts and lists and handles signing in. Our database is in
            the United States.
          </li>
          <li>
            <strong>Vercel</strong> hosts the website. Like any web host it logs technical details of each
            visit, such as your IP address, browser and the page address, which can include words you
            searched for or a ZIP code.
          </li>
          <li>
            <strong>Resend</strong> delivers our account emails, so it handles your email address and
            those messages.
          </li>
          <li>
            <strong>TMDb</strong> (The Movie Database) provides movie information. We send it your search
            words, the titles you import, which movies you open and which movies a vote on a shared list
            could offer, without your name or email or which list it is. Your
            browser loads posters and photos of the cast straight from TMDb, so it sees your IP address.
          </li>
          <li>
            <strong>API Cinéma</strong> provides showtimes, and <strong>AMC</strong> may provide them for
            AMC theaters. When you look up showtimes we send the movie, the date and your ZIP code or the
            area around it, without your name or email. For a vote for a theater we send API Cinéma the
            date and the first digits of the ZIP code or a point in the middle of its area, and sometimes
            the movies that could be offered, and we send AMC the date and the ZIP code. Neither is told
            who is voting. We also ask API Cinéma twice a week or so, and
            when someone saves a new home ZIP code, what is playing in the areas around people’s home ZIP
            codes, without anyone looking it up. Those
            requests have only the first two or three digits of ZIP codes and the date, and nothing that
            says who they are for.
          </li>
          <li>
            <strong>Apple</strong> and <strong>Google</strong>, if you use them to sign in.
          </li>
          <li>
            <strong>Apple</strong> also delivers notifications in the iPhone app. If a friend in a movie
            plan with you has turned them on, Apple receives the text of what they are told, which can
            have your name as you typed it for your friends, the movie and the time picked. For a vote on
            a shared list it can have the list’s name and the name you chose there.
          </li>
        </List>
        <p>
          Links to IMDb, Letterboxd, YouTube, theaters and ticket sellers take you to other websites,
          which have their own privacy policies. We may also disclose information if the law requires it.
        </p>
      </Section>

      <Section title="How long we keep it">
        <p>
          We keep your account and lists until you delete your account. A movie or list you
          remove is deleted from our database right away. The services above may keep copies in their logs
          or backups for a limited time.
        </p>
      </Section>

      <Section title="Getting a copy or deleting your account">
        <p>
          You can delete your account yourself on the{' '}
          <TextLink href="/settings/account">Account page</TextLink> of this website, or in the iPhone app
          under Settings, then Delete Account, if your version has it. It is deleted right away and cannot
          be brought back.
        </p>
        <p>
          If you cannot sign in, or want a copy of your information or a correction, email {contact} from
          your account’s email address.
        </p>
        <p>
          Deleting your account also deletes your own list and any shared list you own that nobody else
          has joined. A shared list that others have joined is not deleted. It passes to the member who
          joined first. They become its owner and can then see the other members’ email addresses. If you
          do not want a list passed on, delete the list before your account.
        </p>
        <p>
          Movies you added to lists other people own stay there, with nothing recording that you added
          them.
        </p>
        <p>
          If you use Sign in with Apple, Apple asks you to confirm once more. What Apple sends back is
          used only to end moviecal’s access to your Apple account, and we do not keep it. You can also
          delete your account without that step, and then remove moviecal in your Apple account settings
          yourself. We keep nothing that gives us access to your Google account, but Google may still list
          moviecal until you remove it there.
        </p>
        <p>
          Removing moviecal in your Google or Apple account settings does not delete your moviecal
          account or sign you out of the website. The iPhone app signs you out if you used Apple to sign
          in to it.
        </p>
      </Section>

      <Section title="Changes and questions">
        <p>
          If this policy changes, we will update this page and the date at the top. Questions go to{' '}
          {contact}.
        </p>
      </Section>
    </div>
  );
}
