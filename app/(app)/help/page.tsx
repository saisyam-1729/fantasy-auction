import Link from 'next/link'
import { Card, PageHeader } from '@/components/ui'

export const metadata = { title: 'How it works' }

const SECTIONS: { id: string; title: string; body: React.ReactNode }[] = [
  {
    id: 'start',
    title: 'Getting started',
    body: (
      <ol className="list-decimal space-y-1 pl-5">
        <li>
          Open <Link href="/events" className="text-sky-300 underline">Events</Link> and choose a tournament (IPL, ILT20 or SMAT).
        </li>
        <li>Create a room, or join one with the Room ID and key (or an invite link) from a friend.</li>
        <li>When 3 to 10 people are in, the host starts. Then play the draft or the auction.</li>
        <li>After matches are played, your team climbs the <Link href="/leaderboard" className="text-sky-300 underline">Leaderboard</Link>.</li>
      </ol>
    ),
  },
  {
    id: 'draft',
    title: 'Draft',
    body: (
      <ul className="list-disc space-y-1 pl-5">
        <li>No money. Everyone sees one shared pool of players and takes turns picking.</li>
        <li>The host spins a wheel to set the order. Picks then snake: 1, 2, 3 … then back 3, 2, 1 … until each team has its picks.</li>
        <li>Tap ☆ next to a player to add them to your private wishlist, and order it under “My list”.</li>
        <li>If the host set a pick timer and yours runs out, the top available player on your wishlist is picked for you (else the player with the most points).</li>
        <li>🎨 My team gives your team a name, emoji and colour.</li>
      </ul>
    ),
  },
  {
    id: 'auction',
    title: 'Auction',
    body: (
      <ul className="list-disc space-y-1 pl-5">
        <li>Everyone has a purse. One player at a time goes on the block and you bid against each other.</li>
        <li>Bids rise in steps that grow with the price. When the timer ends the highest bidder wins the player (the host sells, or it happens automatically if the room uses auto-sell).</li>
        <li>You must keep enough money to fill your minimum squad, so a bid that would leave other slots unaffordable is blocked.</li>
        <li>The host can pause, and a short “going once, going twice” call plays if you turn sound on.</li>
      </ul>
    ),
  },
  {
    id: 'points',
    title: 'Fantasy points and the leaderboard',
    body: (
      <ul className="list-disc space-y-1 pl-5">
        <li>Every night at about 2:00 am (India time) each player’s performance points are updated from Statz, and your team’s score is the sum of its players.</li>
        <li>Only points scored after a player joined your team count: after the draft, or from the moment the lot was sold.</li>
        <li>The board shows ▲/▼ places moved and points gained since the previous update. Ties share a rank, and the top three get medals.</li>
        <li>Home shows a “Your day” recap with a button to share it as a picture.</li>
      </ul>
    ),
  },
  {
    id: 'captains',
    title: 'Captains',
    body: (
      <ul className="list-disc space-y-1 pl-5">
        <li>If the host switches them on, pick a Captain (2× points) and a Vice-captain (1.5×) from your own players.</li>
        <li>A new choice counts from the second nightly update after you save it, so you can’t switch to someone who already scored.</li>
      </ul>
    ),
  },
  {
    id: 'waivers',
    title: 'Waivers (free agency)',
    body: (
      <ul className="list-disc space-y-1 pl-5">
        <li>After a draft, if the host switches waivers on, you can swap a player for an undrafted one.</li>
        <li>Keep up to 3 ranked claims. They run once a week, on Monday’s nightly update. The lowest-ranked team goes first and each team gets at most one swap.</li>
        <li>The player you drop keeps the points they earned for you; the new player counts only from the swap.</li>
      </ul>
    ),
  },
  {
    id: 'app',
    title: 'Install the app and get notified',
    body: (
      <ul className="list-disc space-y-1 pl-5">
        <li>On Android or desktop Chrome, use the Install button on Home. On iPhone, open the site in Safari, tap Share, then “Add to Home Screen”.</li>
        <li>On Home, switch on notifications for “it’s your pick”, the daily recap and waiver results. On iPhone this works only once the app is added to the Home Screen.</li>
      </ul>
    ),
  },
]

/** A plain-language guide to every part of the app. */
export default function HelpPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="How it works" subtitle="Drafts, auctions, points and the leaderboard in a few minutes." />
      <nav className="mb-4 flex flex-wrap gap-2 text-xs" aria-label="Sections">
        {SECTIONS.map((s) => (
          <a key={s.id} href={`#${s.id}`} className="rounded-full bg-white/10 px-3 py-1 text-slate-200 hover:bg-white/20">
            {s.title}
          </a>
        ))}
      </nav>
      <div className="space-y-4">
        {SECTIONS.map((s) => (
          <Card key={s.id} as="section" className="scroll-mt-20">
            <h2 id={s.id} className="mb-2 text-lg font-bold text-white">
              {s.title}
            </h2>
            <div className="text-sm text-slate-200">{s.body}</div>
          </Card>
        ))}
      </div>
    </div>
  )
}
