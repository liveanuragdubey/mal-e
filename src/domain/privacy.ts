// The one list behind the consent screen and the privacy page: PRD section 7, "Data and privacy".
// Keep it in step with the PRD table, row for row. People read these words, so the PRD's decision
// code in the last row ("D16") is left out; the 2 months follow the owner's open decision D16.

export type PrivacyRow = { what: string; where: string; who: string; kept: string };

export const PRIVACY_ROWS: readonly PrivacyRow[] = [
  {
    what: 'Google name, email, profile picture (or an email, if the fallback is on)',
    where: 'Firebase Authentication',
    who: "The person; the owner in the Firebase console; the name is shown on the person's posts and comments",
    kept: 'Until the account is deleted, which removes this record too',
  },
  {
    what: 'City, and coordinates rounded to about 1 km',
    where: "The person's profile in Firestore",
    who: 'Only the person',
    kept: 'Until changed or deleted',
  },
  {
    what: 'Plants, spaces, care log, light observations',
    where: "Firestore, under the person's id",
    who: 'Only the person',
    kept: 'Until deleted',
  },
  {
    what: 'Photos of plants, problems, spaces; the floor plan',
    where: 'Firestore, shrunk to under 300 KB each',
    who: 'Only the person',
    kept: 'Until deleted',
  },
  {
    what: 'A photo sent to Photo help',
    where: "Sent to the server function and on to Google's Gemini API when live; stored only if the person saves the result",
    who: 'The person; Google processes it under the Gemini API terms and, on the free tier, may use it to improve its products',
    kept: 'The function keeps nothing',
  },
  {
    what: 'Counts only: how many plants a person has, plans and has lost, and the last day they opened the app',
    where: 'Firestore',
    who: 'The person and the owner',
    kept: 'Until the account is deleted',
  },
  {
    what: 'Plant requests (with an optional photo) and mistake reports',
    where: 'Firestore',
    who: 'The person and the owner, who sees the request photo',
    kept: "Until the owner clears it, once the request is answered or the report closed; a request's photo goes with it. Deleting the account removes them too",
  },
  {
    what: 'Posts, comments, likes, post photos',
    where: 'Firestore',
    who: 'Every member',
    kept: 'Until the author deletes them',
  },
  {
    what: 'Seller name, area and contact number; listings',
    where: 'Firestore',
    who: 'Every member',
    kept: 'Until the seller removes them',
  },
  {
    what: 'Enquiries and referral taps',
    where: 'Firestore',
    who: 'The buyer, the seller, the referring author',
    kept: "12 months. The owner clears older ones for every member. Deleting the account removes the taps the person made and the enquiries they sent or received, and takes their name off enquiries they referred",
  },
  {
    what: 'Invite codes, the admin list, daily photo counts',
    where: 'Firestore',
    who: 'The owner; counts are visible to members',
    kept: "Counts: 60 days. The owner clears older ones for every member. A person's counts go with their account; the count for the day they delete it goes at the owner's next cleanup.",
  },
  {
    what:
      'Usage counts: which screens get used and what gets added, counted by Google Analytics with a random id kept on this phone. No name, e-mail or photo. A search that finds nothing is sent, so missing plants can be added. On from the start; turn it off any time in Settings.',
    where: 'Google Analytics, through the Firebase project',
    who: 'The owner, as counts and trends; never tied to an account, name or e-mail',
    kept:
      "Event detail 2 months (Google's default), report totals after that. Switching off stops it at once and clears the cookie on that phone. Nothing in Google Analytics is linked to an account, so Delete has nothing there to remove.",
  },
];
