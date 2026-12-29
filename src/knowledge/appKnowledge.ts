// Static knowledge base for the "Ask Vault" in-app assistant.
//
// This is the GROUND TRUTH the model uses to answer "how does the app work" / "how do I…"
// questions WITHOUT guessing. The assistant runs as a remote API with no access to this repo at
// runtime, so anything the user might ask about app behaviour has to be written here. Keep it in
// sync when features change — a stale or incomplete doc is the main failure mode for a grounded
// assistant (an undocumented action gets the out-of-scope reply instead of a real answer).
//
// Plain prose (not JSON) so the model reads it cheaply.

import { APP_VERSION } from '../utils';

/** Where to send the user for anything outside the assistant's scope. */
export const CONTACT = 'tribhuvankomarla@gmail.com';

/** The fixed line the model must use for out-of-scope / ungroundable questions. */
export const OUT_OF_SCOPE_REPLY =
  `I can only help with SpendVault and the finances you've added in the app. ` +
  `For anything else, reach the creator at ${CONTACT}.`;

export const APP_KNOWLEDGE = `
SpendVault (${APP_VERSION}) is a private, offline-first personal finance tracker. All data lives
locally on the user's device (browser localStorage); nothing is on a server. Currency is Indian
Rupees (₹). The app is also packaged for Android/iOS via Capacitor.

# Navigation
- The Dashboard's spend ring has no legend — tap a slice and the centre names that category with its
  amount and its share of the month.
- Bottom nav (4 icons): Home (Dashboard), Wallet (Accounts), Receipts (Transactions), Profile (Settings).
- The Dashboard shows this month's total spend and a spend-by-category ring, plus two plaques that
  open Cards (dues, statements, rewards) and Wealth (portfolio, assets, retirement). Anything deeper
  about spending — month-on-month change, trends, per-day averages, budgets, spend by account — is
  in Smart Insights.
- Top bar: "Ask Vault" (this assistant) and the Hub (grid) button.
- The Hub opens: Group Splits, Lending & Borrowing, Bills, and Smart Insights — the features with no
  tab and no plaque of their own. Rewards and Wealth are NOT in the Hub: Wealth is a Dashboard plaque
  and Rewards is a category inside Cards (also a Dashboard plaque).
- App updates (Android app installed from an APK): once a day the app checks for a newer version and,
  if there is one, offers it with a short list of what's new. Update downloads it and opens Android's
  installer; the first time, Android asks you to allow "Install unknown apps" for SpendVault. Your data
  stays as it is. "Later" asks again the next day. To check on demand: Settings → App About → "Check
  for updates". Versions installed from Google Play are updated by Play instead.
- Feature tours: the first time you open Cards or Wealth from its Dashboard plaque, the first time you
  open a Hub feature, and at first launch, a one-time guided tour runs using temporary sample data,
  which is then cleared. Tours can't currently be replayed.

# Accounts
- Each account-type group is a swipeable row of account cards: swipe left/right to move between that
  group's accounts, with the next card peeking in at the edge. The dots under a row show which card
  you're on (and "2 / 6"); tap a dot to jump straight to that card. A group with one account shows
  its single card at full width.
- Tap any account-type heading to collapse or expand that group; the Archived section at the bottom
  starts collapsed and opens the same way.
- Scrolled more than about one screen down, an ↑ button appears at the bottom right, above the nav
  bar; tap it to jump back to the top. Same button and same rule as the Transactions ledger.
- Cashback tracking is per card and off until you tick "Enable Cashback / Rewards?" in the account's
  add/edit form, where you also set the Reward Type (rupee statement credit or a custom points unit),
  the default rate, "Round off cashback?" (also per custom level), and "Apply Statement Credits To" —
  whether the issuer credits in the same cycle or the next.
- Tick "Enable NCMC Travel Wallet?" while adding or editing a debit card (an opening travel-wallet
  balance is then required) to get the second travel balance, the NCMC Travel Recharge category and
  the "PAYMENTS BALANCE" split on that card.
- On an NCMC card the transaction form adds a "Section" toggle — 💳 Payments or 🚇 Travel — choosing
  which of the card's two balances the entry moves; a recharge auto-posts the matching leg.
- Linking a debit card to its bank: in the debit card's add/edit form, pick the account in "Linked
  Bank Account" (or "None (standalone card)" for a prepaid, forex or wallet card that holds its own
  money). A linked card has NO balance of its own — the Opening Balance field disappears. To log a
  spend made with the card, pick the CARD as the transaction's Account (its picker row reads "debit
  card · from <bank>"); the app saves it against the bank, so the bank balance drops, and the ledger
  row reads "<bank> · via <card>". Pick the bank itself for UPI/NEFT/net-banking spends. The card's
  cashback rates still apply to spends logged via it, and its delayed cashback is credited into the
  bank. The Transactions account filter for the card shows every spend made via it.
- On Accounts, a linked card shows only "VIA CARD · <month>" (net spent through the card this month)
  on the left and "LINKED TO <bank>" on the right, not the bank's balance; its CARD button sits in a
  shaded row of its own at the bottom, the same layout as a standalone card like TIDE (whose CARD
  button shares the TRAVEL WALLET row when it has one). The bank's own card lists its linked "DEBIT CARD(S)"
  ("None linked" if there are none) beside a "+ CARD" button. Up to two card names are shown; more
  are summarised as "+ N more". Tapping a card name there scrolls to that debit card's own tile
  (opening the Debit Cards group if it was collapsed) and briefly outlines it.
- Two shortcuts open the Add Account form already set to Debit Card, linked to that bank and named
  "<bank> Debit" (editable): saving a NEW bank account asks "Add a debit card for <bank>?" (Add card /
  Not now), and the "+ CARD" button on any bank account's tile does the same at any time — use it for
  a bank added earlier, an add-on or replacement card, or after choosing "Not now".
- Linking an existing card that already has its own transactions or balance asks first ("Link to
  <bank>?"): its rupee transactions move to the bank, marked via the card, and the card's own balance
  is dropped. If the same spends were also logged on the bank, delete those duplicates by hand. NCMC
  travel-wallet entries and card points stay on the card. Unlinking (choose "None") brings back the
  card's own balance field; past spends stay on the bank.
An account is any place money sits or is owed. Built-in types:
- bank_account, cash, debit_card, e_wallet — normal balances (a credit adds, a debit subtracts). A
  debit_card linked to a bank account has no balance of its own; see "Linking a debit card" above.
- gift_card — shown as "Gift Card" in the picker and grouped under "Gift Cards". A brand voucher
  (Croma, Myntra, Amazon…): the account's name is the brand, and its starting "Card Value" is the
  opening balance. It works like an e-wallet: log a spend with the gift card as the account and its
  balance goes down; a refund onto it goes up. Saving a NEW gift card asks "Log the purchase of
  <card>?". "Log purchase" opens Transactions with a Transfer of the Card Value into the card already
  filled in (Amount Received = the Card Value): pick the Account you paid from, change Amount to
  what you actually paid (₹480 for a ₹500 card), choose a Cashback Mode if you paid by card, and
  save. The saved transfer then stands in for the opening balance (the card's opening balance
  becomes 0, so the ₹500 isn't counted twice), and the discount feeds the Gift Card Discount on
  later spends. "Not now", or cancelling that form, keeps the Card Value as the opening balance and
  logs nothing. To spend part of a bill from a voucher and the rest
  elsewhere, use the split ("Paid from") on the expense: gift cards are offered there like
  e-wallets and bank accounts. It counts in Wealth → Assets, in its own "Gift Cards" section (and
  filter pill). SpendVault CANNOT fetch a gift card's
  live balance from the brand: no brand offers that to other apps. The card's "Check balance" button
  copies its number and opens the brand's balance page (the link saved on the card, or a web search
  for "<brand> gift card balance check" if none was saved). The card's CARD button opens a sheet with
  its balance, number and PIN, each copyable, for use at the till; a number with letters in it (an
  Amazon-style claim code) is labelled "Code" there, an all-digit one "Card number". If the brand shows a different figure,
  edit the card and type the real figure as its Current Balance; the difference is recorded as a
  balance adjustment. Gift cards can't fund a loan or take a repayment in Debts, and aren't offered
  for credit card payments, investments or cashback deposits.
- credit_card — a debit (spend) INCREASES the outstanding balance; a credit (payment) reduces it.
  Credit cards have an optional credit limit field (displayed on the account card as "Card Limit").
  A credit card that earns points (Jupiter's Jewels) shows its points balance on that same line, at the
  right ("Jewels: 2078"), so every credit card tile is the same height.
- stocks / mutual_funds — investments; track invested value and units/shares and current value.
  These are the internal keys; in the Account Type picker the user SEES "Stocks" and "Mutual Funds",
  and the Accounts tab groups them under "Stocks & Investments" and "Mutual Funds". Always answer
  using those visible labels, not the internal keys. The mutual_funds type was previously labelled
  "SIPs" — it covers any mutual-fund holding, bought via SIP or lumpsum. If a user still calls it a
  "SIP account", they mean a Mutual Funds account.
- commodity — gold or silver, valued at a ₹/gram price (AI-estimated or a manual override).
- epf — Employee Provident Fund; tracks running EPF balance, monthly employer/employee credit breakdown,
  monthly accrued interest for current FY (credited on March 31st), and 1-year projections. Requires a
  "Current Employer" name field. Contribution Basis has three options:
  (1) "From my payslip" — type the monthly "Provident Fund" deduction shown on your payslip (e.g.
  ₹1,800 or ₹2,360). Easiest, and exact whatever rule your employer uses: the app reverses the 12% to
  get the PF wage, adds the same 12% from the employer, and sends 8.33% of up to ₹25,000 (max ₹2,083)
  to pension. (2) Statutory Wage Ceiling — 12% of basic capped at ₹25,000 (₹3,000/month for anyone
  earning ₹25,000+ basic). (3) Actual Basic + DA — 12% of the full basic.
  The ₹25,000 ceiling took effect on 17 September 2026 (it was ₹15,000 before, with a ₹1,250 pension
  cap). Months before September 2026 are still worked out on ₹15,000, and September 2026 blends the
  two by days (1–16 on the old ceiling, 17–30 on the new one).
  "Basic + DA": Basic is the fixed core of your salary on the payslip. DA (Dearness Allowance) is an
  inflation allowance paid mainly by government and PSU employers — private-sector payslips usually
  have none, so for most people the figure is just Basic. HRA and special allowance do not count.
  Under the field, a line shows what the app will credit each month ("you ₹X · employer ₹Y to EPF +
  ₹Z to pension"), so it can be checked against the passbook.
  "Pension (EPS) share of this balance": if the Current Balance you enter includes the Pension column
  of your EPFO passbook, enter that column's total here. It earns no interest, so interest is worked
  out on the rest, and the balance then grows by the pension credit too. Leave it empty if the balance
  is only your Employee + Employer share.
  Changing your salary: edit the EPF account (Accounts → pencil) and change the PF deduction or the
  basic salary. There is no separate salary-history screen — the projection is anchored to a balance and a
  month rather than replayed from your joining date, so saving re-anchors it to the current month and
  every month from then on uses the new figure. The "Current Balance" field in that editor is
  pre-filled with the balance as projected TODAY, so re-anchoring keeps everything accrued so far;
  overwrite it only if your EPFO passbook says something different.
- rewards — a reward wallet (CRED coins, super.money, Cheq Chips). Give it a REWARD UNIT NAME and a
  POINTS-TO-₹1 RATE and the wallet is counted in that unit: the balance field is typed in it (500
  Chips, not ₹500), the Accounts card and the split picker show "500 Chips", and every rupee figure
  the wallet touches — a redemption, a cashback deposit, the Wealth total — is converted at the rate
  (10 Chips = ₹1, so 500 Chips is worth ₹50). Leave the unit blank and it is a plain rupee wallet.
  Unlike a card, a rewards wallet has ONE balance: it is not a points ledger sitting beside a rupee
  one, it is the same balance read in a different unit.
- offset — an Offset Ledger: a bookkeeping account for spending that never touched one of the user's
  own accounts, e.g. a share of a bill a friend paid, or a contribution funded by money someone owed
  them. Entries come in pairs (the spend as a debit, the money that funded it as a credit), so a
  settled ledger nets to zero and the spend still lands in the month's category totals. Shown in the
  Accounts tab under "Offset Ledgers" and LISTED under Wealth → Assets → Other, always at the bottom
  of that group, but NOT counted in the Assets total: its balance is a bookkeeping residue rather
  than money, and a pair still missing its other half would otherwise move the total by an amount no
  real balance ever changed by. The row is marked "Not in total", and a footnote under the list says
  how many offset ledgers were excluded. It is the ONLY kind of account excluded from that total.
Add or remove custom account types in Settings → Account Types (a type that's in use can't be deleted).
"offset" was a custom type in older versions and is built-in now; existing Offset Ledger accounts are
migrated automatically on upgrade, so it no longer appears in the custom list.
Actions (each account is a card on the Accounts tab):
- Add: Accounts tab → "+" → fill the form → save. For a stock/fund you can search its symbol while adding.
- Edit or archive: use the pencil (edit) and trash (archive) icon buttons on the account's card — there
  is no swipe gesture for accounts.
- Archiving is a soft-delete: the account is hidden from lists, pickers and balance/portfolio totals,
  but KEPT so old transactions still show its name (with a "deleted" badge) instead of "Unknown".
- Restore an archived account: Accounts tab → the "Archived" section at the bottom of the list → Restore.
- Permanent delete: an account NOTHING uses is deleted for good instead of archived — no transactions
  filed under it, and none naming it as a reward source, the wallet a reward or instant cashback went
  into, a source that paid part of a purchase, or the card a debit went through; no cashback statement,
  Upcoming Bill or linked card using it; no SMS waiting to be confirmed for it. The trash button then
  asks "Delete Permanently?" and names what goes with it (its opening balance, balance edits, saved
  card details); this can't be undone, except by restoring a backup. Archived accounts that nothing uses
  show a Delete button next to Restore in the Archived section, for the same thing. An account with any
  history is always archived, never deleted.
- View statement (credit cards): the "Statement" button on the card opens it here; tapping the card's
  cycle in Cards → Statements opens the same statement as a full screen in
  that tree. Either way a cycle picker switches between past and current billing cycles, and
  long-pressing a spend moves it to the neighbouring statement — see "Credit cards & billing cycles".
- View saved card details: the "Card" button flips the card to reveal number/expiry/CVV; tap a field to
  copy it. A Share button on that view copies the full details (card name, cardholder, number, expiry,
  CVV) to the clipboard AND opens the OS share sheet, so they can be sent to any app.
- Screenshots: on Android, the card details view, the bank Details sheet and the card scanner can't
  be screenshotted or screen-recorded, and show blank in the recent-apps switcher, so the numbers
  don't end up in the photo gallery. Use the copy or Share buttons instead.
- Save or change card details: in the account's add/edit form, the "Card Details (Optional)" block —
  "+" to start, pencil to edit, ✓ to save, trash to remove. It holds cardholder name, card number,
  expiry, CVV, network (Visa/Mastercard/RuPay/Amex/Diners) and issuing bank. Typing moves on by
  itself: the 16th digit of the number (15th for Amex) jumps to the expiry, a full MM/YY jumps to the
  CVV, and the keyboard's Next key steps from the name onward. The bank is a search
  field, and if left blank it is inferred from the card's name, or for a debit card linked to a bank
  account, from that bank; when the bank is inferred the field opens already filled in with it, and
  searching replaces it. The issuing bank only decides which bank logo is printed on the card
  picture; nothing else depends on it. Banks with a logo: HDFC, Axis, ICICI, SBI, CSB, Federal,
  IDFC FIRST, IndusInd, Tide, Kotak Mahindra, American Express, Bank of Baroda, RBL, Yes Bank,
  AU Small Finance, HSBC, Standard Chartered, PNB, Canara, Union Bank of India, Bank of India,
  Indian Bank and IDBI. The search also finds a bank by its common or older name — e.g. "Amex",
  "StanChart", "BOBCARD", or a bank merged into another (Vijaya/Dena → Bank of Baroda, OBC/United →
  PNB, Syndicate → Canara, Andhra/Corporation → Union Bank, Allahabad → Indian Bank). If your bank
  isn't in the list (e.g. Saraswat), type its name and pick "Use '<name>'" — the card then shows the
  bank's name in letters where the logo would go.
  Stored on-device, encrypted with a key locked inside this phone (name, number, expiry and CVV),
  and behind the app PIN if one is set — without a PIN, anyone who can open the app can see them.
  Backups include the name, number and expiry but never the CVV — after restoring a backup (or
  moving to a new phone) CVVs are blank and must be re-typed.
- Tap to add a card (Android phones with NFC only): in that same block, the NFC button next to "+"
  (or next to ✓ while editing) shows "Hold your card flat against the back of your phone". Tapping a
  contactless credit/debit card fills in the card NUMBER, EXPIRY and NETWORK, then jumps to the CVV
  box. It can never fill the CVV (it isn't on the card's chip), and usually not the cardholder name
  (most cards hide it) or the issuing bank — type those yourself. The card is read on the phone;
  nothing is sent anywhere. If NFC is off the panel says to turn it on in the phone's settings; if
  the card is moved away too soon or isn't a payment card, it says so and keeps listening, so just
  tap again. A few cards (seen on some Mastercard credit cards) refuse to be read by phones even
  though they still work at shop terminals; the panel then says to enter that card's details by
  hand — nothing in the app or phone settings changes that. Cancel stops it. Not available on iPhone (Apple doesn't allow apps to read payment
  cards) or on phones without NFC — the button doesn't appear there.
- Scan to add a card (Android): the scan button (a frame with a line through it) next to the NFC
  button opens the camera with a card-shaped frame. Fit the side with the card number inside it
  (on many newer cards that's the back); it fills the NUMBER, EXPIRY and NETWORK and jumps to the
  CVV box, like tap-to-add. "Flash" at the top right helps in dim light or with raised (embossed)
  digits; ✕ or Back cancels. The first use asks for camera permission; if it was denied, allow it
  in the phone's Settings → Apps → SpendVault → Permissions. Text is read on the phone; no photo is
  kept and nothing is sent anywhere. Works on any Android phone with a camera, including cards that
  refuse NFC reads.
- Gift card details: a gift card's add/edit form has a "Gift Card Details" block with the card
  number (or voucher/claim code), PIN, "Valid till" date and an optional balance-check page link.
  The camera button beside the block's title ("Scan voucher") takes a photo, or picks a screenshot of
  an e-voucher email or a voucher app. The phone reads it (Android) and fills the number, PIN and
  expiry, plus the brand as the account name and the value as Card Value, but each of those two only
  if it is still empty (or still holds what an earlier scan put there): a name or value you typed
  yourself is never overwritten. When a voucher shows both a voucher ID and a claim/voucher code
  (Amazon-style), the code goes in Card Number. Card Value is what is LEFT on the card ("₹3,398 of
  ₹4,500 remaining" fills 3,398), not its face value. If the number is cut off in a screenshot
  (ends in "…"), it is left empty with a note to paste the full number. An expiry shown as a
  countdown ("Expires in 93 days") is counted from the day the screenshot was taken (from its file
  name or date), or today if that isn't known, with a note to check it; a date already past (often
  the purchase date) is never used as the expiry. If a Gemini key is saved, the first scan asks once
  whether to also send the photo to Gemini for a second look ("Use Gemini" / "Phone only"; change it
  later in Settings → AI Features → Gift Card Scan Check). While Gemini reads, a "Checking the scan
  with Gemini…" line with a Skip link shows and Save Account waits ("Reading…"); Skip keeps the phone's
  reading. Fields Gemini filled in are tagged "added" and fields it changed "corrected" (on Account
  Name and Card Value too); always check them against the card. In a browser (no phone reader) a
  photo can only be read with a Gemini key and the gift card Gemini check allowed ("Don't send"
  declines); without them the form says why and the details are typed in. Valid Till clears with
  the ✕ beside it. The photo is never kept. The scanned value only fills Card Value when adding a
  card, never when editing (that field is then the current balance). The number and PIN are
  stored encrypted on the phone. Unlike a CVV, they ARE included in backups, so a restored gift card
  can still be spent. The card tile shows the expiry, turning amber in the last 7 days and red once
  expired. Its "Card" button opens the number and PIN to show or copy at a till. A gift card with
  money left whose last day is within 7 days gets its OWN alert at the top of the screen, separate
  from the bills alert ("Croma expires in 5 days · ₹250 left to spend", or "2 gift cards expire
  within 7 days"). Tapping it opens Accounts at that card; ✕ hides it until tomorrow. Gift cards
  are not bills, so they never appear in Upcoming Bills or in the bills alert.
- Bank details: a bank account's add/edit form has a "Bank Details (Optional)" block, closed until
  its "+" is tapped (× then discards the draft; on an account with saved details it opens with them
  showing, and its bin removes them when the account is saved). All fields are optional: ACCOUNT
  NUMBER (9 to 18 digits), IFSC (11 characters, 5th is 0, like HDFC0001234), CUSTOMER ID (the net
  banking login ID), MPIN (4 or 6 digits, masked, 👁️ to show), ACCOUNT HOLDER NAME (blank uses your
  profile name) and OTHER DETAILS (free text: branch, UPI ID, nominee, anything else). A filled field
  must be valid to save. Everything is stored encrypted on the phone. The MPIN is kept like a card's
  CVV: on this phone only and NEVER in a backup, so after restoring a backup it has to be typed again;
  every other bank detail IS in backups. Every bank account's tile has an ACCOUNT NO row: with no
  details it reads "Not added" with a "+ Details" button that opens the account's edit form with the
  Bank Details block already open. Once an account number is saved, it shows "•••• 6789" with
  a "Details" button: it opens every saved detail, each with
  a copy button, the MPIN behind 👁️, and "Share details", which copies and shares ONLY the name,
  account number and IFSC (what someone needs to send you money); the customer ID, MPIN and other
  details are never shared. The saved account number also matches bank SMS to the account (see SMS
  auto-log). Ask Vault and the Gemini features never see account numbers, customer IDs or MPINs.
- No card field is required and a partial card is fine (e.g. number and name but no CVV), but a field
  that IS filled must be valid: a 16-digit number (15 for Amex), a 3-digit CVV (4 for Amex), and an
  expiry with BOTH month and year, month 01–12. Saving is blocked until a filled field is valid.
- Refresh a holding's price: stock/fund/commodity cards have a per-holding Fetch/Refresh button.
Opening balances are stored per month ('YYYY-MM'); editing one applies from that month forward.

# Transactions
- Tap a month's heading in the ledger to collapse or expand that month; the count beside it is the
  month's countable transactions, not every row.
- In any date picker, tap the month-and-year heading to open "Jump to Date" and pick a month and year
  directly instead of stepping back one month at a time. Weeks start on Monday, and Saturday and
  Sunday sit on a faintly shaded strip at the right with dimmer numbers.
- A transaction can't be logged with a future date: the Log Transaction date picker greys out every
  day after today (and the year list stops at this year), and saving a later date shows "Date can't
  be in the future". Bills still to come belong in Bills. Editing a row the app itself dated ahead
  may keep that date, just not move it later.
- SCHEDULED rows: the app dates a few transactions ahead on purpose, chiefly a card's same-cycle
  cashback, which is booked on the statement close date. The ledger lists them under their own date
  with a "Scheduled" tag and dimmed (a month that hasn't started yet is tagged too), and they can be
  opened and edited like any row. They already count where their date says: in the card's unbilled
  amount for that cycle, and in Insights for that month.
- Editing the date of a linked transaction moves every counterpart leg to the same date, and the
  whole group lands at the bottom of that day's list.
Fields: date, description, account, type (credit/debit), amount, category. Optional: tags, a
exclude-from-stats, and links to auto-generated counterpart legs. There is no "recurring" switch in
the editor — a transaction is marked recurring only when logged through a Bill's LOG button.
Actions (Transactions tab):
- Add: tap "+", fill details, save.
- Edit: tap a transaction row (a quick tap) to open its editor.
- Description suggestions: after 2 typed letters the Description field lists up to 5 past
  descriptions containing them, an exact match first (so "Curd" still shows when you've typed
  "Curd"), then ones starting with what you typed, then ones with a word starting with it, then the
  rest, newest first within each; picking one also fills in that past transaction's amount,
  category, account and type (from the latest transaction with that description) where you haven't
  set them yet.
- Scroll to top: scrolled more than about one screen down the ledger, an ↑ button appears at the
  bottom right, above the nav bar; tap it to jump straight back to the top.
- Delete: swipe the row to the RIGHT until the red DELETE appears, then release. Deleting also
  removes any linked counterpart legs.
- Reorder: long-press a row and drag up/down. Reordering works only WITHIN the same date and moves a
  linked transaction together with its counterpart legs as a block. Dragging while a filter or search
  is active reorders only the rows you can see, among the positions those rows already occupy —
  anything the filter is hiding keeps its place in the day, so clearing the filter never reveals a
  day that has been shuffled behind your back.
- Filter/search: use the Filters panel in the Transactions tab to search and filter by type, account,
  category, tag, or month (with removable filter chips and income/spend summaries).
  - Selecting the "Investments" category reveals an extra "Investment Type" filter (Mutual Funds /
    Stocks / Commodity), so you can narrow to just fund purchases or just gold buys. It disappears
    and resets when Investments is deselected, and it only constrains investment rows — filtering by
    type alongside other categories leaves those other categories' transactions untouched.
- Exclude from stats: this control appears in the editor only after you enable Settings → Smart
  Features → Passive Logs, and never on a category that is already out of Spends and Income
  (Transfer, CC Payment, NCMC Travel Recharge, Lending & Borrowing, Refunds, Investments) — there
  is nothing left for it to exclude. You can exclude a transaction fully, or a partial amount; Dashboard and
  Insights then skip that amount. The two boxes (Excluded Amount / Active Share) add up to the FULL
  price of the entry, rewards included. On a reward split the exclusion is stored across every leg —
  a ₹448 purchase paid with ₹86 of rewards can exclude the whole ₹448, which excludes ₹362 on the
  purchase and ₹86 on the reward leg, so the purchase contributes ₹0 to Spends. Exclude a smaller
  figure and the primary account's portion absorbs it first (₹400 excluded = ₹362 + ₹38).
- Gift Card Discount: a spend from an e-wallet or gift card account counts in Spends at what its
  balance actually COST, not its face value. Each wallet keeps a running pool of balance and what was
  paid for it: a Transfer logged with "Custom amount" (pay ₹480 from the bank, ₹500 lands in the
  Myntra wallet) adds ₹500 of balance that cost ₹480 — 4% off; the "Log purchase" prompt after
  adding a gift card opens exactly that transfer. Several loads at different discounts
  blend into one average rate. A Refund credited to the wallet comes back at the discount rate of
  the wallet's most recent spend — the refunded money is the same discounted balance returning, so
  a ₹510 refund of a 4%-off order costs ₹489.60 and keeps its discount when it is spent again (a
  refund before the wallet's first spend counts at full value). Cashback, Income and any other
  credit count at full value (cost = value). When you log a
  spend from that wallet, the editor shows a "Gift Card Discount" box pre-filled with the discount
  ("Balance bought at 4.0% off · Counted in Spends: ₹480") — a ₹300 spend gets ₹12. You can type
  over it; "Recalculate" puts the worked-out figure back. Only the part of a spend the wallet's
  balance covers is discounted. The discount is saved on the transaction when you log it, so a later
  gift card load doesn't change past months. When a wallet pays PART of a purchase through a split
  ("Paid from"), its leg gets the discount automatically. Transfers out of the wallet, Lending &
  Borrowing and other system categories never carry a discount. The ledger row shows a "₹12 GC
  discount" pill, and Insights shows the month's "Gift Card Savings" under Total Spend. Spends
  logged before this feature have no discount saved; opening one in the editor and saving it adds it.
  Changing the amount, date or account works the discount out again unless you typed your own.
- Tag: in the editor, type a #tag. There are two tag types:
  - **Active tags** (shown by default in the tag picker dropdown) — for recurring tags like #food or #worktrip.
  - **Event / One-off tags** (hidden from the dropdown by default, but searchable when typing) — for
    infrequent or one-time events (e.g. a trip or special occasion). When creating a tag in the
    transaction editor, a toggle button switches between "Active" and "Event" target. Both types are
    stored in the same \`tags\` field on the transaction.
  Manage both types in Settings → Tags (two separate sections: "Active Tags" and "Event / One-off Tags");
  you can move a tag between types there (arrow icon), rename, or delete it.
  Renaming a tag to a name that already exists MERGES the two — every transaction carrying the old
  tag is rewritten to the existing one — so a rename is also how you fold a duplicate tag away.
  Deleting a tag removes it from all its transactions.

# Auto-generated (linked) transactions — what creates a child log
Several actions create paired/child transactions, linked together (linkedTransactionIds). Editing or
deleting one keeps the legs in sync / removes them together. By category:
- Transfer: moving money between two accounts. Creates a debit on the source and a credit on the
  destination (descriptions "Transfer to/from <account>"). The two sides are the same figure by
  default; a toggle under the account picker ("Same amount" / "Custom amount") lets the far side
  state its own. Use it when a platform sells balance at a discount (pay ₹180 from the bank for a
  ₹200 gift-card load — the wallet is credited ₹200) or when a rail charges a fee (send ₹200, ₹197
  lands). The difference is not income or a spend: transfers are a system category either way.
  A counterpart is OPTIONAL: set "Debit From / Credit To Account" to "None (Manual Log)" and no second
  row is written — the transfer is recorded on this account alone and reads just "Transfer". Switching
  an existing transfer to "None" deletes the leg it already had.
- CC Payment: paying a credit card from a bank account, an e-wallet or a debit card. Creates a debit
  on the paying account and a credit on the card (reducing its outstanding). Paid with a debit card
  linked to a bank, the money leaves that bank and the row reads "<bank> · via <card>", like any spend
  made with the card; a standalone debit card pays from its own balance (on an NCMC card, always the
  payments balance, never the travel wallet). The card credit is applied to the chosen
  billing cycle (current or previous statement). "None (Manual Log)" works here too and records the
  payment on one side only, named "CC Bill Payment".
  - With a reward split: if reward points are used toward the payment, a THIRD leg debits the rewards
    account for the points used and the bank leg covers the rest — and a fourth leg, and so on, if the
    payment draws on more than one reward source.
  - Which accounts can be used: the "Paid from" picker is grouped under account-type headings and
    offers four kinds, all of them unconditionally.
    (1) Standalone "rewards" wallets, whether counted in rupees (CRED coins) or in their own unit
    (Cheq Chips at 10 = ₹1 — the picker shows "500 Chips" and a Chips field appears beside the ₹ amount).
    (2) E-WALLETS — a Flipkart, Amazon Pay, AJIO or Uber balance and the like. A purchase part-paid
    from stored value is therefore ONE entry with two legs, not two unrelated entries: the wallet's
    leg is an ordinary rupee debit, so that wallet's balance drops by exactly what it paid, and the
    spend is still counted once (loading the wallet was a Transfer, which is excluded from stats).
    (3) Any card carrying its own points ledger (Jupiter's Jewels) — offered whatever account the
    payment itself is charged to, so a card's points can be put toward a purchase made on a different
    card or straight from a bank. The points always come out of that card's OWN points ledger and its
    rupee/credit balance is untouched. Most issuers only let their points offset their own bill; the
    app records what you tell it and does not enforce that rule.
    (4) BANK ACCOUNTS — for the top-up case: a ₹1,095 Myntra order paid ₹1,076 from the Myntra Wallet
    and ₹19 by UPI is logged with the WALLET as the paying account and the bank as the split source
    (the other way round works too). The bank's leg is an ordinary rupee debit, and unlike a wallet
    source the bank's tracked balance is not a ceiling — the paying account's isn't either.
    Credit cards are not offered as a rupee source (a points card is listed for its points only).
    The account already paying the rest — and the bank behind a debit card used to pay — is left out
    of the picker; if the paying account is switched onto a source already chosen, the save is refused
    with "Already paying the rest of this".
    Physical cash is deliberately NOT a source — a cash purchase has no second leg to reconcile.
    There is no "None" entry in the picker: the panel's "×" is how you abandon a split, and it clears
    the amount and the source together. Switching category (or investment type) clears an in-progress
    split.
  - The split panel and "Apply Payment To" cycle picker appear as soon as the category is CC Payment —
    you don't have to pick the paying account first.

"Split Payment" is NOT limited to CC Payments — it appears on ANY ordinary debit (a purchase,
a bill, a recharge). Investments are the only exclusion. It does not require owning a reward account:
the "Other" source below covers one-off rewards.
- On an ordinary purchase the split is a PAIR of entries, not three: the chosen account is debited for
  the part you actually paid, and a second leg debits the reward source for the rest. The Amount field
  always means the FULL price — the panel shows the derived "Primary Account Debit" underneath, and
  reopening the entry shows the full price again, not the reduced figure.
- SEVERAL reward sources on one payment: once a source is picked and given an amount, a "+" appears
  beside the panel's "×" and adds another card. The cards slide sideways (swipe, or tap a pagination
  dot underneath) and each carries its own "Amount" field, its own "Paid from" picker and its own
  unit — so a ₹448 bill can be part-paid with ₹50 of CRED coins AND ₹36 of super.money at once. How
  many is not fixed at two: every eligible reward account can be a card, and a source already used by
  another card drops out of the other pickers, so one account is only ever spent from once per
  payment ("Other" likewise appears once). The "Primary Account Debit" line underneath always shows
  the full price minus every source together, and the save is refused if the sources together exceed
  the price. Each source produces its OWN debit leg, so a two-wallet split lists two redemptions under
  the spend in the ledger, and the "×" removes only the card on screen (the last one closes the panel).
- Points sources get TWO fields side by side: when the source counts in a unit (a card's own points
  wallet, or a rewards wallet in Chips/Miles), the card shows "Amount (₹)" next to a points field
  labelled with the unit (e.g. "Jewels (PTS)"). Type in whichever the issuer's app showed you and the
  other fills in at the account's conversion rate — typing 430 points or ₹86 is the same redemption
  when the rate is 5 Jewels = ₹1. There is no ₹ | PTS toggle any more.
- Overriding the points: if the rupee amount was typed first, editing the points field afterwards
  keeps the rupees and records that exact point count for this redemption instead — for when the
  issuer deducted a different number of points than the standard rate implies. A "Reset (N default)"
  button then appears under the two fields and puts the points back to the standard conversion. The
  overridden count is exactly what leaves the source — a card's points ledger or a Chips/Miles wallet
  alike (₹50 paid with 450 Chips at 10 = ₹1 leaves the wallet 450 Chips lighter, not 500) — while the
  entry itself still reads ₹50, the share of the price it covered. The "Only N available" check on
  save tests that same point count. A rupee-denominated wallet has nothing to convert, so it shows only
  "Amount (₹)". The conversion rate is set per account (Accounts → edit the card → reward
  unit and conversion rate).
- Redeeming more than the wallet holds is refused on save, and the message names what IS available in
  that account's own unit (e.g. "Only 432 Jewels available"). Editing an existing split can always be
  re-saved or lowered — its own already-recorded redemption counts as available.
- "Other" (last option in the "Paid from" picker, under its own "No Account" heading) is for a
  ONE-TIME reward that isn't worth its own
  account — a coupon, a voucher, a scratch-card credit, a referral discount. It behaves like any other
  source: the Amount field is the full price, the primary account is debited for the rest, and the
  reward gets its OWN entry in the ledger, collapsed under the spend like any redemption ("One-time
  reward" where the entry would name an account). What makes it different is that it draws on nothing
  — no reward balance anywhere is deducted, so nothing has to be set up first — and because there is
  no balance behind it the "Only ... available" check doesn't apply; the transaction total is the only
  limit. Use a real rewards account instead when the source is a wallet with a running balance worth
  tracking (CRED coins, super.money, a card's own points).
  Splits logged before one-time rewards got their own entry show a small "₹40 REWARD" pill beside the
  category instead; re-saving such an entry replaces the pill with the ledger entry.
- In the ledger a part-paid purchase leads with WHAT IT COST, not with what this account lent. A
  ₹187 order paid with ₹106 of credit and ₹81 of wallet money shows a bold −₹187 as the row's
  headline, with a small grey ₹106 on the line below it — level with the account name, so the two
  read across as "Jupiter x CSB … ₹106". The remaining ₹81 is the collapsed leg. So all three
  figures are reachable: the price at a glance, the card's share beside the card, and the wallet's
  share on expanding.
  This applies ONLY to a part-paid purchase. A plain purchase shows its single amount as always, and
  a linked pair that is NOT a split (a transfer, a CC payment, an investment) never gets a combined
  figure — its two legs are the same money counted twice and adding them would double it.
  THE HEADLINE FOLLOWS WHAT THE CURRENT VIEW CAN ACCOUNT FOR. Filtering the ledger to one account
  takes the other source's leg out of the list, and out of the day and month totals with it — so on
  a filtered view the same row leads with the −₹106 this account lent and the line below reads
  "of ₹187". The bold figure and the totals beside it therefore always agree. A one-time reward
  logged before redemption legs existed has no leg at all, so it reads that way unfiltered too
  (−₹120 over "of ₹150", with the "₹30 REWARD" pill naming the difference).
  The source's leg is collapsed under the row as a linked
  entry, and THAT TOGGLE NAMES WHAT THE SOURCE ACTUALLY IS. Winnings — a rewards wallet, a card's
  own points ledger, or a one-time coupon — read "Part-paid with rewards" ("Funding + rewards" on a
  CC Payment). An E-WALLET is the user's own money, not a discount, so a Flipkart or Amazon Pay leg
  reads "Part-paid from wallet" ("Funding + wallet"), and a bank account's leg reads "Part-paid from
  bank" ("Funding + bank"). A split drawing on more than one kind at once reads
  "Part-paid from 2 sources", since no collective noun covers a coupon and a stored balance without
  misdescribing one of them. Each leg is named
  "Paid toward: <the spend's description>" (on a CC Payment, "Paid toward: <the card>"). Two sources
  are listed as two separate entries in there, and the toggle counts them ("Part-paid with 2
  rewards", "Part-paid from 2 wallets", "Funding + 2 rewards"). Inside an expanded group the legs are ordered: the primary account's own
  leg first, then the reward redemptions largest-first by rupee value (so a 500-Chip redemption worth
  ₹50 outranks a ₹10 coupon), and any instant-cashback credit last — the legs above it add up to the
  row's total, which cashback is not part of.
  Tapping a redemption opens the spend it belongs to, with the split panel in view and that source's
  card ringed — the amount redeemed is edited there, next to the full price. Deleting it un-splits
  instead: the payment stays and the primary account absorbs that source's portion, while any other
  source keeps funding its own share.
- A redemption is NOT a charge on the card. It never appears on the card's statement, in its
  outstanding balance, or in its billed/unbilled dues — those count only what the credit line actually
  lent. So a ₹448 purchase paid with ₹362 of credit and ₹86 worth of points shows ₹362 on the
  statement, and the points balance drops instead. The redemption is visible in the ledger, as the
  linked entry under the spend.
- Reward points are always tracked in the account's own unit — a card's points wallet and a rewards
  wallet that names a unit alike — while the ledger, spending totals and Insights charts count the
  RUPEE value of what the points paid for. So a ₹448 purchase split with 430
  Jewels still shows as ₹448 of spending, and the Jewels balance drops by 430.
- Investments: logging an investment purchase. Credits the investment account with the
  holdings/units/grams and debits the paying bank account for the cost (+ charges). Legacy categories
  ("Mutual Funds", "Stocks", "Commodity", "SIP") are consolidated under "Investments".
  - Picking "Investments" reveals an "Investment Type" sub-picker — Mutual Funds, Stocks or Commodity
    — which drives the rest of the form. Each type has its own fields and its own valid accounts:
    - Mutual Funds: Allotted Amount + Stamp Duty/Charges + Units Allotted; pairs with a Mutual Funds account.
    - Stocks: Invested Amount + Brokerage/Taxes + No. of Shares (required); pairs with a Stocks account.
    - Commodity: a single gross amount + Grams (required); pairs with a Commodity (digital gold/silver)
      account. Commodity has no invested-vs-charges split.
    The transaction is described automatically after the holding account (e.g. the fund or stock name),
    and switching type clears any account or quantity that no longer applies.
  - A "Trade" toggle under Investment Type switches between BUY and SELL (SELL / REDEEM for mutual
    funds). A sell is the buy in reverse: the holding account is debited the units/shares/grams and
    the bank or wallet is credited what actually arrived. The Amount is that received figure; for funds
    and stocks the form also takes the gross Sale / Redemption Value, and the difference is the
    Brokerage/Taxes or Exit Load/Charges. Flipping the toggle keeps both picked accounts in their roles.
  - On a sell the form shows what was held on the sale date and its average price, a SELL ALL chip,
    and a live Cost basis / Received / Realized P&L preview. It refuses to sell more than was held on
    that date. The holding is reduced by the COST of the units sold (units × average price), not by the
    proceeds, so the average buy price of what remains is unchanged; the difference to the proceeds is
    the realized P&L. A full exit takes the holding to exactly zero.
  - The holding's detail screen in Wealth shows a "Realized P&L" row once it has a sell, and the
    returns row above it is then labelled "Unrealized Returns". Ask Vault sees the realized figure too.
  - Deleting either leg of an investment (buy or sell) deletes its other leg as well.
- Cashback (instant): on a debit with instant cashback, an extra credit posts to the chosen rewards
  account (category "Cashback"). Offered on ANY debit from a bank or e-wallet — including transfers,
  card bill payments and NCMC recharges — because it is the payment app (super.money, CRED, …) that
  rebates the payer, whatever the money was for. It needs a rewards/e-wallet account to deposit into.
  It appears from either side of a transfer or card bill payment: logged as a Debit from the bank,
  or as a Credit to the card with the bank as "Debit From". Either way the cashback is recorded
  against the bank's (paying) row, and editing either row shows and changes the same cashback.
  One payment can earn cashback into SEVERAL wallets (e.g. 308 Cheq Chips and ₹10 of CRED coins):
  fill the first card, then "+" in the Cashback Earned header adds another, each with its own
  amount, ₹ | % | PTS toggle and Deposit To; swipe or tap the dots to move between them, and "×"
  removes the card on screen. Each wallet gets its own "Cashback" row in the ledger, grouped under
  the payment, and the panel shows the combined total when there is more than one.
  Card cashback is the other kind: paid by the issuer for spending on the card. It is offered on ANY
  debit from a cashback-enabled card, including one filed as a Transfer, CC Payment, NCMC recharge
  or fund purchase, because every card charge is a merchant purchase to the issuer (loading an AJIO
  wallet with a card is an AJIO purchase to the bank), and whether it earns depends on the issuer's
  rules for that merchant, not on the category. Its Cashback Mode starts at None, so a charge that
  earned nothing records nothing; picking a rate files it in the Cashback Vault like any other spend.
  ITS PERCENTAGE IS OF WHAT THE ACCOUNT ACTUALLY PAID, not of the full price. On a ₹100 purchase
  with ₹20 coming from a wallet, the account is debited ₹80, so ₹2 of cashback is 2.5% — the rate
  the payment app really applied — and typing 2.5% gives ₹2. The "Primary Account Debit" line in the
  split panel is that base. Adding or changing a split recomputes the cashback, rather than leaving
  a percentage standing over a figure that has moved beneath it. Card rewards work the same way
  against the amount the card was charged (see Rewards).
  Each cashback's amount can be typed in ₹, as a %, or — when its Deposit To wallet counts in a unit
  such as Cheq Chips — in that unit: the toggle reads ₹ | % | PTS and starts on PTS. 308 Chips at
  10 Chips = ₹1 is saved as ₹30.80, and the wallet shows exactly 308 more Chips.
- Cashback (delayed): see Rewards — confirming realized cashback posts a "Cashback" credit
  into the chosen account.
- NCMC Travel Recharge: on an NCMC-enabled debit card, moves money from the card's payments balance
  into its separate travel balance (and travel purchases draw it back down).

# Categories & Budgets
- Fuel, Fund, Bank Charges, Loans, Cashback, Lending & Borrowing and Investments are re-added
  automatically if missing, so they can reappear after you delete them.
"Bank Charges" is a standard spend category (badge-with-minus icon), auto-added just after "Fuel" on upgrade.
Use it for fees a bank or card takes: SMS alert charges, debit-card annual fees, ATM / non-home-branch
withdrawal fees, minimum-balance penalties, cheque-book and NEFT/IMPS charges, card late fees and
GST on any of these. It is a real spend, not stats-excluded, so it counts toward Spends and can carry
a monthly budget.
Spending is grouped by category. Add, delete and reorder categories in Settings → Categories (drag a
row by its handle to reorder; "Other/Misc" always stays last). Set or change a monthly ₹ budget per
category in the Insights screen (not Settings), which shows actual-vs-budget progress. Deleting a
category leaves existing transactions with their old category text.
"Fuel" is a standard spend category (with its own fuel-pump icon) and is auto-added just after "Rent"
for existing users on upgrade, so it may appear without you creating it.
"Fund" is a standard spend category (piggy-bank icon), auto-added just above "Fuel" on upgrade. It is
for contributions to a pooled/committee fund — a real spend, NOT stats-excluded, so it counts toward
Spends and can carry a monthly budget. Use it when a contribution is settled by offsetting someone's
debt instead of paying cash: log the offset as a repayment in the Debt ledger (which moves the account
balance but counts as neither Spend nor Income) plus a Fund debit on the same account and date, so the
account nets to zero and the contribution still shows in that month's Spends. An Offset Ledger account
(type 'offset') is the account to use for that pair when no real account of yours was touched.
System categories (internal bookkeeping, EXCLUDED from spend totals so transfers/payments/investments
don't look like spending): Transfer, CC Payment, NCMC Travel Recharge, Investments, and
Lending & Borrowing. Lending & Borrowing is auto-excluded from both Spends and Income everywhere
(Dashboard, Insights, Ask Vault) because money lent out or borrowed is expected to be returned — it's
not a real spend or income. The "Cashback" category is a credit (income into a rewards/account), not spend.
"Refunds" is for money a merchant gives back. It is excluded from both Spends and Income everywhere, so a
refund never inflates Income; the original purchase still counts in Spends, and a refund on a credit card
is still netted off that card's statement. Refunds is an ordinary category you can rename, reorder or
delete; it is added once for existing users and not re-added after deletion.

# Credit cards & billing cycles
A card has a statement day and a due day.
- Statement day: the day the cycle closes. A transaction dated ON or AFTER the statement day rolls
  into NEXT month's statement; before it, it stays in the CURRENT one.
- Billed = the most recently generated statement (what's due). Unbilled = the cycle in progress.
  On the Accounts tab a credit card's tiles are labelled UNBILLED (the cycle in progress) and PREV BILL
  (the latest closed statement, less anything already paid against it).
- A statement left unpaid when the NEXT one is cut does not disappear: it stays in the card's
  outstanding balance and in its credit utilisation as arrears, named by the month it came from, and
  the Bills row for that card shows it in a red band above the current statement.
- Due day: shown for reference (when payment is due); it does not lock anything.
- Rounding rule (round/floor/ceil/none) is applied to the BILL — spend less credits that adjust what
  you were charged (cashback paid in rupees, refunds, reversals) — and payments are then subtracted
  from that rounded figure. That is the order a bank uses: it prints ₹1,538 and you clear it by
  paying ₹1,538, so the paise the rounding dropped must not come back as a balance.
- Money sent OUT of a card as a Transfer is read by where it went. Loading a wallet or buying a gift
  card with the card (a Transfer from the card to an e-wallet such as Myntra or Amazon Pay) is a
  CHARGE: it counts in the Statement Amount like any purchase, while the purchases later made from
  the wallet are the spend in Spends/Income. A Transfer from the card back to an account that has
  paid the card before (usually the bank the bill is paid from) is a RETURNED PAYMENT: the bank sent
  an overpayment back. It raises what is still owed but is not a purchase, so it stays out of the
  Statement Amount. A transfer out with no other side linked is read as a returned payment.
  How to log a returned payment: a debit on the CARD and a credit on the bank it went to, as a
  Transfer or as CC Payment (a CC Payment debit on a card always means a returned payment). Do NOT
  log it as Refunds and do NOT log it as a credit on the card: Refunds is for a shop giving money
  back for a purchase, and a credit on the card would show it as overpaid by twice the amount.
- A residue of ₹1 or less left behind by that rounding is NOT called arrears — a statement is
  rounded and the payment against it is not, so a rupee is noise rather than a debt. It is still
  COUNTED: it stays in the card's outstanding balance (shown under Billed, since it is money on a
  statement that was cut) and simply never triggers an overdue badge, band or status. The proper fix
  for a cycle whose figure disagrees with the bank is to correct it outright (see below), which
  drives the residue to zero.
- Correcting a statement by hand: on the statement screen, LONG-PRESS the big Statement Amount
  figure. A "Statement Amount" sheet opens showing the month, its date range and the app's
  "Calculated:" figure; type what your bank actually printed and press "Save statement amount".
  Banks do not always round the way they say they do, and the printed bill wins. It changes THAT
  cycle only — every other cycle keeps following the card's rounding rule — and once set the sheet
  offers "Reset to <calculated figure>" to drop the override again.
- Where a statement stands is said in one word, the same word on the Statements list and on the
  statement screen: "Nothing billed" (an unused month), "Overdue", "Overpaid" (more was paid against
  it than it billed — the money sits as credit on the card), "Settled", "Partially paid", "Unpaid",
  and "Open" for the cycle still running. Overdue outranks partially paid, and overpaid outranks
  settled, so the row always shows the stronger of two true statements.
- Which statement a credit lands on: only a CC PAYMENT gets to choose. Logging one shows "Apply
  Payment To" — Previous Statement (reduce already-billed dues) or Current Cycle (an early payment
  against the cycle in progress). Both are named for the payment's OWN date, not for today, and once
  a card is picked each option carries the cycle it resolves to ("Previous Statement · August 2026",
  with the 13 Jul – 12 Aug range beneath it) so an old payment opened for edit says which statement
  it actually went to. Every OTHER credit on a card — a merchant refund, a
  reversal, a cashback credit — simply falls in the cycle its own date belongs to, exactly like a
  spend does. So a refund dated the 12th appears on the statement covering the 12th.
- Settlement lag (an entry near the cut landing on the NEXT statement): banks bill by POSTING date,
  not the date you spent. A card swipe is an authorisation; the charge posts when the merchant
  submits its batch, often 1–3 days later, and e-commerce is the slowest (an Amazon order can post
  on dispatch). Refunds are slower still — the merchant raises one, then the network settles it. So
  an entry a day or two before the statement day may be billed a month later than the app assumes —
  the real statement shows it as "yet to be settled".
  - The app flags this instead of guessing: on either statement surface, an entry dated within 3 days
    of the cut carries a dashed "MAY SETTLE NEXT" tag. There are two such surfaces and they behave
    identically: the statement opened by the "Statement" button on the Accounts tab, and the statement
    screen inside Cards (Statements → a cycle).
  - To correct it: LONG-PRESS that entry in the statement's transaction list. A sheet offers "Move
    to <next month> statement", "Move to <previous month> statement", and (once moved) "Reset to
    transaction date". An undo appears for a few seconds after each move.
  - Spends AND refunds/reversals can be moved, but only to the month either side of the one their
    own date puts them in — moving repeatedly cannot push an entry further than one month out.
  - Two kinds are excluded — not long-pressable, and never tagged — because their cycle is decided
    rather than observed: CC PAYMENTS (which choose theirs through "Apply Payment To" when logged)
    and CASHBACK credits (generated to the card's own same-cycle/next-cycle policy).
  - A moved entry is tagged "FROM <month>" on the statement it lands on, and the move applies
    everywhere at once: the statement, the card's outstanding balance, and the bill reminder.
# Cards (the Dashboard's Cards plaque)
The home screen shows total outstanding across every live card — billed, unbilled, credit utilisation
against the cards' limits, and which card's bill lands soonest — then up to four categories. The
first three, and that hero, are about CREDIT cards only:
1. **Credit Cards** (called "My Cards" before debit cards got their own row) — one tile per card, painted in that card's own colours, showing what it owes and
   when its bill is due. A card at ₹0 keeps its tile; its statement and due dates are still
   information. Each tile carries ONE date line, and which one says whether there is a bill to pay:
   - "Due 4th · in 2 days" — this card has a BILLED statement outstanding. The date is the payment
     due date, and the phrase after it counts down to it ("Due today", "Overdue by 3 days").
   - "Statement 5th" — nothing is billed yet. The whole figure on the tile is still accruing on the
     OPEN cycle, so there is no bill and a due date would be a date with nothing behind it. The 5th
     is the card's statement day: the day the cycle closes, that amount becomes billed, and the tile
     switches to a "Due …" line. It is always the NEXT occurrence of that day, and the figure can
     still change until then, because anything spent before the 5th joins the same cycle.
   So a card showing "Statement …" is not part of the bill-due banner's count either — that banner
   counts billed statements, and this card has none.
   Cards are listed in WALLET ORDER — the same order as the Accounts tab, the order they were added —
   not by whose bill falls due first, so a card sits in the same position on every screen that names
   it. (Bills and the bill-due banner still rank by urgency: those two ARE lists of what falls due
   next.) The hero above them leads with the combined credit limit and the number of cards held — or,
   when no card has a limit recorded, with total outstanding and which card owes it — then two
   figures: "LTF", how many of the cards are LIFETIME FREE, as a COUNT ("All", "None", or "2 of 5")
   and not a rupee fee total; and "Earned", what the wallet has earned back all-time. A card with no
   annual fee recorded counts as lifetime free. What one card costs, and how far its waiver has got,
   is on that card's own summary screen — the hero deliberately doesn't sum fees, because a total
   across the wallet doesn't say whether the next renewal charges you.
2. **Statements** — opens on each card's RUNNING cycle, one row per card, with the hero reading
   "Running across N cards". Tap a card's pill to see THAT card's closed statements, grouped under
   collapsible year headings (the current year open, its running cycle on top) and the hero switches
   to what the card was charged that year. The hero total is the sum of what's listed.
3. **Rewards** — the cashback vault (see "Cashback / Rewards"). The category row shows a COUNT of
   rewards awaiting credit, not a rupee figure, because cards can pay in different units.
4. **Debit Cards** — shown once any debit card exists (linked to a bank or standalone, archived ones
   excluded). The category row shows how many debit cards there are. Inside, the hero (drawn as an
   ATM screen) leads with the MONEY HELD ON the cards: the balances of the standalone cards added up,
   captioned "1 card · held on cards" or "Held on 1 of 5 cards" when some are linked; under it "Spent
   in <month>" across all debit cards and, when any of them earns cashback, the cashback received
   all-time. With only linked cards (which hold no money) the hero leads with this month's spend.
   Below the hero each card is a painted TILE like the Credit Cards tiles — three or fewer cards get
   one wide tile each, four or more pair up two to a row, both lists alike. A STANDALONE card (one
   that holds its own money, like TIDE) shows its balance — both wallets added together when it has
   an NCMC travel wallet — over "Valid thru 01/30"; a LINKED card shows what it spent this month,
   because the money is its bank's, over "Spent in <month>". Within three months of expiry either
   tile says "Expires in 2 months" / "Expires this month" / "Expired 10/26" instead.
   A debit card's spend is its purchases (NCMC travel-wallet rides included); top-ups, transfers,
   credit card bill payments and NCMC travel recharges are money moving, not spending. A linked card's spend is the purchases on
   its bank made through it, net of refunds — the same figure as its "VIA CARD" line on Accounts.
   Tapping one opens its SUMMARY SCREEN, which opens with the CARD ITSELF — its painted front with
   chip, bank mark, name and network. Tapping that card flips it over right there to show the full
   number, expiry and CVV (tap any of them to copy it); tap again to turn it back. There is no
   separate "View card" button on this screen, and sharing card details is done from the card viewer
   opened elsewhere (Accounts, or a credit card's View card). Below the card: name, network and last
   four digits; for a standalone card its balance (split into Payments and Travel wallet when it has
   one), for a linked card this month's spend and the bank it's linked to (not the bank's balance, which is on the bank's own screens); a CARD VALIDITY heading —
   where a credit card shows its membership year — reading "Valid thru 08/29 · 2 yrs 9 mos left",
   turning amber at three months or less ("expires in 2 months"), red once expired ("Expired 10/26
   · update card details"), or "expiry not set" when no expiry was saved; "Spent this month" (not
   repeated for a linked card, whose hero already is that); and, when the card earns cashback, the
   cashback RECEIVED this month and all-time — the Cashback credits that landed on the card. A
   debit card that pays cashback straight back onto itself (TIDE does) has no pending rewards, so
   it doesn't appear under Rewards; its cashback lives here.
   At the bottom, RECENT ACTIVITY shows the card's five newest transactions, like an asset screen's
   Recent Activity. For a LINKED card that is only the purchases made with the card (logged on the
   bank "via" it), not everything on the bank; for a STANDALONE card it is everything on the card:
   spends, top-ups and travel-wallet rides. When the card has more, "View all N in Transactions"
   underneath opens the Transactions tab filtered to that card (any other filters are cleared), where
   the full history can be searched, filtered and edited. The rows are read-only on the card screen.
   "Nothing logged with this card yet", centred in the space, when there are none.
Tapping a tile in Credit Cards opens that card's SUMMARY SCREEN — the card as a whole rather than any one
month: its name, network and last four digits, its outstanding with the billed/unbilled split, credit
utilisation and when the bill is due; a "View card" button that opens the rotatable card; what the card
costs to hold; for a card that earns in its own unit (Jewels, points, ...), its current balance of
that unit — "Jewels balance: 3278 jewels", earned minus redeemed, the same figure as the card's row on
Accounts — directly under the fees; how far this membership year's spend has got toward a fee waiver,
if it has one; and what the card has been spent and earned back, this year and all-time.

Tapping a cycle in Statements opens that card's STATEMENT SCREEN instead: month pills for its recent
cycles, the selected cycle's date range labelled "Open cycle" or "Closed statement", that cycle's
spends / credits / statement total, and its full ledger. Long-press any entry there to move it between
statements; long-press the statement AMOUNT to correct the figure by hand when the printed bill and the
derived one disagree (a sheet offers the typed figure, and "Reset" hands the cycle back to the card's
rounding rule). A corrected cycle says so on screen.
Archived cards are excluded from all of this, as they are from balances everywhere else.

## What a card costs to hold
A credit card's fees are set when adding or editing it on the Accounts tab. "Card Fees" is a picker
with three shapes — Lifetime free, Annual fee, or Joining + Annual fee — and only the amounts that
shape implies are asked for; picking a fee-charging shape and leaving the amount blank will not save.
Alongside the amounts sit "First year free?" and "Annual Fee Waived On Yearly Spend", which is the
spend inside one membership year that cancels the next annual fee.
"Card Opened On" anchors the MEMBERSHIP YEAR — the twelve months from the card's own anniversary,
which is the window a bank actually measures a fee waiver over. A card's summary screen reports its
waiver progress, spend and rewards over that year and prints its exact dates. Without an opening date
the app falls back to the calendar year (1 Jan – 31 Dec) and says so on screen rather than quoting the
wrong window.
Not sure when a card was opened? The form says where to look while the date is unset: the credit
report — CIBIL and Experian list every credit card's "Date Opened", and apps like CRED and OneScore show
the report free. (The annual-fee statement month or the card's welcome email/SMS also give it away.)
A card with no fees recorded is treated as lifetime free.

## Adding a credit card that is already in use
A credit card has no "Opening Balance" field. When ADDING one, below Statement Generation Day and
Payment Due Day the form asks where the card stands today, naming the dates from the statement day:
- "Last bill (cut 5 Nov) — still due": what is still owed on the latest statement already cut — 0 if
  it is paid. It is saved as that statement's amount (the same thing long-pressing a statement and
  typing the bank's figure does), so Cards, Bills and the Accounts tile show it as billed, due on the
  card's due day, OVERDUE once that passes; a CC Payment applied to "Previous Statement" clears it.
- "Unbilled spends since 5 Nov": spent since that bill — 0 if none. It becomes ONE ledger entry on the
  card dated the day it was added, "Unbilled spends before tracking", category "Opening Balance". It
  counts in unbilled and rolls into the next bill with everything logged after it, and can be edited or
  deleted like any entry. It is NOT counted in Spends, Insights or the Dashboard, since what it was
  spent on is unknown.
- "Total spent since 14 Jul 2026" — shown only when the card has a spend-based fee waiver: the TOTAL
  spent on the card this card year (since its "Card Opened On" anniversary, or since 1 January if no open
  date is set), INCLUDING the bill and unbilled above. The line under the box spells it out ("Includes
  the ₹8,000 bill and ₹3,500 unbilled above, plus ₹38,500 of earlier spends") and warns when the
  figure is smaller than bill + unbilled. The waiver bar and "Spent this year / all-time" start from
  it; spends logged from that day on are added, logged spends dated BEFORE it are not (the total
  already holds them), and the "Opening Balance" entry is never counted toward the waiver. It stops
  counting once the card year renews.
  Left BLANK, the waiver bar and spend figure count only what is logged on the card (the "Opening
  Balance" entry included); the last bill never counts toward the waiver, as it is a bill figure and
  not purchases. A card added after its membership year began then says so: the card screen reads
  "Spent since 24 Nov" instead of "Spent this year", and under the waiver bar "Counting from 24 Nov —
  add 'Spent before tracking' in Accounts → Edit to include earlier spends". (Cards added before this
  existed have no add date and keep the old wording.)
EDITING a card asks none of the first two (the "last bill" moves on every cycle): correct a bill by
long-pressing it on the Statements screen, and unbilled spends in the ledger. The third stays editable
— as "Spent before tracking (added <date>)" once set, or "Spent before tracking (before <date the card
was added>)" if it was skipped: a total entered later covers the spends from before the card was
added, and everything logged since keeps counting. Clearing it goes back to counting only what is
logged. Editing a card keeps any bill figures entered on the Statements screen.
- The card screen's "Earned this year & all-time" row shows only for a card with cashback/rewards on,
  or one that has earned before (switching cashback off does not hide past earnings).

# Cashback / Rewards
- Cards → Rewards opens on pending only; the pill switches to "Showing All", which adds a year picker
  and collapses each card to its name (tap to reveal its cycles). The ⓘ beside a row opens the
  transaction that earned it.
- A statement screen shows only its top transactions at first — "View all N transactions" opens the
  full cycle ledger, "Show fewer transactions" collapses it back.
Cards can earn cashback at a default rate or per-mode rates (e.g. UPI, swipe). A rate is applied to
what the CARD WAS CHARGED, not to what the purchase cost: on a ₹187 order part-paid with ₹81 of
wallet money the card was charged ₹106, so a 50% mode expects 53 jewels, not 93. The issuer never
sees the other ₹81 — the same reason it stays off the statement and out of the card's dues. (An
existing entry keeps whatever figure was stored with it; re-picking its Cashback Mode recomputes.)
The app tracks expected vs. realized cashback per card per billing cycle. Cashback can be instant or delayed, credited in the
same cycle or the next, as rupees or as reward points, and deposited into a chosen account. In
Cards → Rewards the user confirms realized cashback, which posts a consolidated "Cashback"
credit into that account. The screen leads with what is still pending, and rupees are kept SEPARATE
from every other reward unit — a card paying in points is listed in its own unit and never converted
into the ₹ figure, because a conversion rate is what a point is worth if you spend it a particular
way, not what you are owed. Before confirming you can tap the pencil to edit a cycle's cashback amount;
you can also undo a confirmed cashback. When a cycle has two or more pending cashbacks, a "Confirm
All" button in that cycle's header confirms them all at once (at their expected amounts).
Confirming already merges a cycle's cashbacks into one credit automatically. A "Merge Credits" button
appears only on a FULLY confirmed cycle whose credited entries aren't covered by a single credit —
that means something went wrong (the confirmed amounts totalled zero, or the data came from an
import), and tapping it repairs them. It is always safe to press; it never shows mid-confirmation.

# Group Splits
- "Your Balance Per Person" shows the Settle Up payments that involve YOU (so the two always agree:
  if Settle Up says only two people pay you, only those two are listed). It lists only the people you
  personally owe or who owe you — anyone square
  with you, or whose debt is with another participant, is left out, and the heading disappears when
  nobody qualifies. Tapping a name there marks that person paid; tick everyone listed and the event
  settles.
- "+ Add Expense" opens "Select Transaction" first: search your ledger and tap a real debit to split
  it, or tap "Add Custom / Manual Expense" for something paid directly by you or a friend.
  A part-paid (split-payment) purchase lists ONCE at its full price, exactly as in Link Ledger (see
  Lending & Borrowing): tap it to split the whole bill, or open its "N sub logs · pick one" toggle to
  split just one part. Splitting the whole purchase carves the Passive Log below across all its parts
  — the primary account's part first, then each other source's in turn — so the purchase reopened in
  Log Transaction shows the same combined passive amount.
- ONLY YOUR SHARE COUNTS AS SPEND: with Settings → Smart Features → Passive Logs on, splitting a
  ledger debit turns that entry into a partial Passive Log automatically — everything except your
  share is excluded from Spends (a ₹812 locker split four ways counts ₹203; split among others
  without you, the whole entry is excluded). A line above "Confirm Split" previews the amount
  before you save. Changing your share re-adjusts it; deleting the expense, deleting the event, or
  switching it to another transaction puts the entry back to how it was — unless you've edited
  its passive amount in the ledger since, in which case your edit stays. Custom expenses and
  system categories (Transfer, CC Payment, investments, Lending & Borrowing) are never touched. Expenses
  added before this existed pick it up the next time you open and save them.
- Each expense records who paid (Me or any participant), whether to include yourself, and which
  subset it is shared among; the pencil/trash on its card edit or delete it, and both disappear once
  the event is settled.
- MORE THAN ONE PAYER: when several people paid toward one bill (e.g. a ₹1,000 dinner where one
  friend paid ₹400 and another ₹600), tap "Multiple payers" beside "Who Paid?". The name buttons then
  toggle, and everyone picked gets a "₹ … paid" box; the status line shows whether the amounts add
  up to the bill, and "Fill Remaining" puts the uncovered amount on whoever has no amount yet.
  Confirm stays disabled until the payers' amounts equal the bill. Picking just one person there is
  the same as a single payer; "Single payer" switches back. Each payer is credited with what they
  actually paid, and the bill is still divided among the people it is split among — so in that
  example, split among 10, everyone's share is ₹100, the ₹400 payer is owed ₹300 and the ₹600 payer
  ₹500. The expense, the shared text and the image read "Paid by: Ravi ₹400.00 + Me ₹600.00".
Split shared expenses among people. Create an event with a name and people. Each item can be split
equally or unequally, among any subset of people, and tracks who paid and who has settled. An event
is a NAME plus a list of people — there are no recurring splits, cycles, frequencies or start dates;
every event is one-off, mark people paid as they settle and close the whole thing with the tick
(Mark as Settled) in its header, which can be re-opened. In the events list a settled event shows
a check-circle icon in place of the group icon. Unequal splits have an "Auto-Split
Remaining" helper. Amounts are divided in whole paise so the shares always add up exactly to the
expense: ₹613.73 among 6 is five shares of ₹102.29 and one of ₹102.28 (the extra paise go to the first
people in the list, you last). This applies to equal splits and to Auto-Split Remaining alike.
The detail screen has a "Settle Up · Who Pays Whom" section that simplifies everyone's balances into
the fewest payments across ALL participants (including friend-to-friend debts, not just yours), plus
a per-person balance list. One share button in the header shares the summary — there is no
image-only or text-only option: the image shows settle-up and the itemized expenses; a large split
is split into a Settle-Up image plus paginated Expenses images. With ONE image the itemized text is
sent along with it as the caption. With SEVERAL images only the images are shared (apps like WhatsApp
drop the files if text is attached) and the itemized text is copied to the clipboard instead — send
the images, then paste the text as the next message.
Each expense says who it was split among, and an expense covering the WHOLE event reads
"Split (3): Everyone" rather than repeating the roster — so on a trip where most things are shared
by all, the expenses that were not are the only rows carrying names, which is the difference worth
seeing. The count stays either way. It has to be the same people, not merely the same number.
IN ANYTHING SHARED, YOU ARE NAMED. The app calls you "Me" on screen, where the reader is you, but
the shared text and image both use your FIRST name from Settings → User Details instead —
"Tribhuvan pays Balaji", not "Me pays Balaji", which in a group chat tells everyone somebody owes
Balaji and leaves them guessing who sent it. First name only, so you appear the way everyone else
in the split does; a name that begins with an initial ("K S Tribhuvan") is kept whole instead, since
a lone "K" would be no more use than "Me". It falls back to "Me" if no name is set at all.

# Lending & Borrowing (Debts)
- New entries are logged with the Lent Money / Borrowed / Repayment buttons under the balance. In the
  entry form, "Log in Ledger" is what creates the matching transaction and moves an account balance,
  while "Link Ledger" attaches an EXISTING transaction instead (tap again to unlink); leave both off
  for a ledger-only record.
  The "Link Ledger" picker lists a part-paid (split) purchase ONCE, at its FULL price, with every
  account that paid for it ("Shopping · Canara + Myntra Wallet"). Tapping it fills the entry with the
  full price (₹1,095, not the ₹19 the primary account paid). Under it a small "2 sub logs · pick one"
  toggle opens the separate parts — the primary account's own share and each "Paid toward:" entry —
  and tapping one of those links just that part at its own amount. The same picker is used by "Link"
  on Upcoming Bills and by "+ Add Expense" in Splits.
- ONLY YOUR PART COUNTS: with Settings → Smart Features → Passive Logs on, linking an entry to an
  ordinary transaction with "Link Ledger" leaves the entry's amount out of that transaction's stats
  automatically, as a Passive Log — no carving by hand. Money going out (Lent, Repayment Sent) on a
  spend leaves Spends: a ₹1,000 movie booking with "Lent ₹500" to a friend linked to it counts ₹500 as
  your spend. Money coming in (Borrowed, Repayment Received) on a credit leaves Income: a friend's
  ₹500 repayment that arrived as a bank credit filed under Income stops counting as income; on a
  ₹1,500 credit only the linked ₹500 leaves, the rest stays income. Several entries on one
  transaction add up (₹250 each from two friends leaves ₹500 out), never more than its amount. The
  entry form says what will happen under the amount ("₹500 of this row will be left out of Spends").
  Nothing is left out when the direction doesn't match (a Lent entry on money coming in), when the
  transaction is already outside the stats (Lending & Borrowing — every "Log in Ledger" entry —
  transfers, refunds…), or when a group split already carves it. A Passive Log you set by hand is
  respected: if it already covers the entry nothing is added, and unlinking or deleting the entry
  only takes back what the app added, so your own carve stays. Changing the entry's amount re-carves.
  Links that existed before this, and had never been carved by hand, were carved once when the
  update arrived; links you had carved yourself were left exactly as they were.
- The entry forms' Description (Optional) suggests as you type, like Log Transaction: after 2 letters,
  up to 5 past descriptions — people's debt entries first, then the Transactions log — and the list
  scrolls itself into view. Picking one fills in the text only, not an amount or account. The default
  words ("Repayment", "Dad: Repayment") are never suggested.
- An entry marked done is locked — the pencil and trash answer "Untick to edit"/"Untick to delete",
  so un-tick it first. Deleting the last entry left removes that person entirely.
- A person's header carries share, tick (mark all done), pencil (rename) and trash (delete the whole
  history, irreversible); the main list has a search-by-name box.
- List order: open debts come first and settled ones sink to the bottom, where a settled person shows
  a check-mark icon instead of the plain person icon. Within each group the person whose ledger was
  changed most recently is on top; only a person whose entries actually changed moves up — editing
  some unrelated transaction no longer bumps everyone. People touched at the same moment are ordered
  by their latest entry date.
- Deleting a whole person removes only their ledger of entries — any real transactions those entries
  created stay in the Transactions tab, just unlinked.
- Logging one from Transactions: category Lending & Borrowing, description "Name: Lent", "Name: Borrowed"
  or "Name: Repayment", with your own words after it if you like. "Dad: Lent movie tickets" adds a Lent
  entry under Dad described "movie tickets"; with nothing after the word, the entry reads "Lent". A dash,
  comma or colon after the word is optional. The Transactions row keeps the whole text. Editing that
  text on the row updates the entry; editing only the amount or date leaves the entry's wording alone.
- If the name in a "Name: Lent/Borrowed/Repayment" description doesn't exist yet, the ledger creates
  that person; renaming it later moves the entry to the other person.
A per-person ledger of money lent or borrowed, plus repayments. Add a person/debt, log repayments
(received or sent), mark individual entries done, and settle a debt. Each person shows a
net balance: they owe you, or you owe them. This feature supports 2-way sync: logging an entry in the
Debt ledger can automatically create a transaction, and conversely, logging, editing, or deleting a
transaction under the "Lending & Borrowing" category with a description format of "<PersonName> : <Lent/Borrowed/Repayment>"
automatically creates or updates the corresponding entry in the Debt ledger in real-time. Editing such a row into another
description or category never deletes its entry; deleting the row (or the entry) does. An entry logged from a person's screen
with "Log in Ledger" gives its row the person, the kind and your text ("Dad: Lent movie tickets"), while the entry itself reads
"movie tickets"; left blank, the row reads "Dad: Lent". Editing the text on either side updates the other. Rows made before this
that carry only the typed text keep it, and a transaction joined with Link Ledger keeps its own description. While
the row's category is Lending & Borrowing its amount and the entry's stay equal, edited from either side; under any other
category (e.g. an expense linked by hand) each keeps its own amount. Ledger
entries can be linked to real transactions; when you delete a linked entry you can choose to delete both
or keep the ledger transaction ("Remove from History Only"). Settling a debt that still has a balance
offers "Settle Now", which adds a closing Final Settlement entry. The tick in the debt's header is
"Mark all as done": it marks every entry done and settles the debt in one tap, and ticking all the
entries yourself settles it too. It only works one way — to re-open a settled debt, un-tick any entry.
A debt whose net balance reaches zero settles on its own, with all its entries marked done. Entries logged to the main ledger use the
"Lending & Borrowing" category, so they never count toward Spends or Income (see Categories & Budgets) —
only the account balance moves.
Sharing a person's history: the share icon in that person's header (left of the tick) sends the
whole history as PNG image(s) — image only, no accompanying message, since every figure a message
would repeat is already on the picture. Each image carries the person's name, the net balance and
which way it points in words ("Balaji owes you" / "You owe Balaji"), then the entries newest-first,
twelve to a page. Each entry shows its amount and, beneath it, the RUNNING BALANCE as of that entry
— the same "as of this date" figure the add/edit form previews — so a row says both what moved and
what it left owing. Read down the column it counts backwards, the log being newest-first, so the top
entry's balance is the net at the top of the image; a long history simply becomes several images rather than one very tall one, and
each one repeats the header so it stands alone. When some entries are ticked and some are not, the
share icon first asks: "Open items only" or "Full debt summary". Open items only lists just the
un-ticked entries under an OPEN ITEMS heading; because a tick does not change the balance, the
ticked entries' combined effect appears as a final "Brought forward from ticked-off entries" row,
so the rows still add up to the net at the top. If nothing is ticked, or everything is, it shares
the full history straight away. There is no date-range option, because this ledger is cumulative.
On a phone this opens the share sheet; on a desktop browser
that cannot share files, the PNGs download instead.
The add/edit entry form previews the balance AS OF THAT ENTRY'S OWN DATE — the running balance just
before it, then after it — not the debt's final net. So editing the 2nd of 10 entries shows what the
balance was back then, and changing the date re-slots the entry and updates the figures. When that
differs from the final net, the form also shows "Net after all entries".
When editing an entry you can switch its direction (e.g. a repayment received becomes a repayment
sent, or lent becomes borrowed) — both direction options stay available while editing, even if the
debt has no history in that direction. If the entry auto-created a mirror transaction in the main
ledger, retyping flips that transaction between debit and credit to match. A transaction you linked
manually keeps its own debit/credit.

# Bills
- Bills created under the old "SIP" category are removed automatically on upgrade because the
  fund-linking they relied on no longer exists; logged transactions and fund accounts are untouched.
Recurring bills — rent, utilities, subscriptions, credit card statements — with an amount, frequency
(daily/weekly/monthly/quarterly/half-yearly/yearly/custom), and a next due date. Each bill offers LOG
(create a new transaction), LINK (attach an existing transaction instead), or PAID (record it
without a transaction). All three do the same thing to the bill: they roll it to its next
occurrence. That is for MANUAL bills: an auto-generated credit-card row offers only LOG, which
fills the row — LINK and PAID are not shown, since a card's dues only clear when a payment
transaction is recorded — and it has no edit or delete button because the app generates it from
the card itself.
A recurring bill has no "paid" or "done" state — it is only ever due again. There is no tick to
clear and no completed list; the countdown IS the status. Pay a 90-day recharge on its due date and
it immediately reads "in 90 days" for the next cycle. A bill that has passed its due date reads as
overdue and stays that way until LOG, LINK or PAID rolls it forward, so an overdue bill means the
payment was never recorded against it — paying in real life is not enough on its own.
The next due date advances from the OLD due date, not from the day it was recorded, so a cycle
stays anchored even when paid early or late. LOG and LINK date the payment from the transaction;
PAID dates it today.
Credit card statement dues appear here automatically from each card's due day. Those DO settle —
a statement genuinely closes — so a card with nothing outstanding shows "No Dues". Only credit
cards ever show that; a manual bill never does.
There is exactly ONE row per credit card, never two. A card is not one row per statement, so an
unpaid statement and a newly generated one do not appear side by side — they are added together on
the card's single row, and the row breaks the total down. A card carrying money from an older
statement shows a red band naming the months it is from, with that amount and an OVERDUE badge
inside it ("Jul statement ₹5,000 OVERDUE"). The current statement and its countdown sit beneath it,
outside the band because they are not late yet ("This statement ₹7,240" with the same clock badge
other bills use, "IN 2 DAYS"), and then the
sum as "To clear ₹12,240", with no badge of its own since only part of it is overdue. When the
current statement is ₹0, the band is the whole row ("Jul statement ₹5,000 OVERDUE"): there is no
separate figure under it, because the band's amount is everything owed. The figure LOG prefills is that
total, not the current statement alone. A card whose latest statement has simply gone past its
date, before the next one is cut, shows the same band with the day count as its badge ("Nov
statement ₹5,667 6 DAYS OVERDUE"); if older statements are also unpaid, all of them are named in
the one band with the total and an OVERDUE badge. So every overdue card reads the same way.
An unpaid statement therefore stays in the card's outstanding balance and in its credit utilisation
after the next statement is cut, instead of dropping out of both. Anything at or under ₹1 is still
counted in that balance but is not called overdue — it is rounding residue, since a statement is
rounded and the payment against it is not.
Any category can be picked for a bill, INCLUDING Mutual Funds — so a fund instalment can still be
tracked here purely as a due-date reminder. What no longer exists is the dedicated SIP wiring: a bill
can NOT be linked to a mutual fund account, and logging it does NOT auto-credit that account. A
Mutual Funds bill behaves like any other bill; its LOG button opens the normal investment form where
the user chooses the funding account and the fund account themselves. Holdings and returns are
tracked in Wealth, not here.
A bill's LOG button opens the SAME form as "Log Transaction" on the Ledger, so everything available
there is available here — tags, instant cashback, Split Payment, investment fields, NCMC travel,
the passive-log toggle. The only differences are deliberate: logging from a bill also advances that
bill's next due date and marks the entry recurring, and SMS auto-fill is a Ledger-only entry point.

# Wealth
The top-level screen showing everything the user owns. It opens on a summary total ("<Name>'s Wealth")
followed by up to three category cards, each with a chevron that opens its own sub-view:

1. **Portfolio** — market investments: Stocks, Mutual Funds, Commodities (gold/silver).
2. **Assets** — liquid money: Bank Accounts, Physical Cash, E-Wallets, plus an "Other" group holding
   Debit Cards, Rewards wallets, Offset Ledgers and any user-created custom account types. A debit card
   linked to a bank is left out of this list (its money is the bank's), unless it has an NCMC travel
   wallet, which is still counted.
3. **Retirement** — EPF (Employee Provident Fund).

The headline Wealth total = Portfolio current value + Assets liquid balance + Retirement balance. It is
GROSS wealth: credit cards are excluded entirely (they're a liability) and tracked Debts are NOT
subtracted, so this figure is not a net-worth number. A rewards wallet denominated in points/miles
(it has a reward unit) IS counted, at its rupee worth: its ledger is kept in rupees and the unit
figure is that value read at the wallet's rate, so counting it adds no estimate — and the same money
in a rewards wallet that names no unit was always counted, so excluding it made the total disagree
with itself. Its row states both ("500 Chips" with "= ₹50" beneath). An NCMC debit card's
travel-wallet balance IS counted too, on top of its main balance. Only an Offset Ledger is left out.

A category with no accounts is hidden — no card, no sub-view — and a muted hint below the cards names
what's missing and points to the Accounts tab. A user with nothing at all sees a single empty state.

## Portfolio sub-view
Invested vs. current value with gain/loss, today's gain/loss, a "Refresh prices" button and a "Last
refresh at" timestamp. Prices: stocks/funds are fetched online; gold/silver are AI-estimated via the
optional Gemini integration or set manually (₹/gram). Filter pills (All / MF / Stocks / Metals) appear
only for the asset classes the user actually holds, and only when there's more than one. With a single
class selected — or when only one class is held, so there are no filter pills — a pill on that section's header cycles what every row shows on its right — Current
(Invested), 1D Change, or Returns — tap the label to step forward or the ‹ › chevrons to move either
way. Metals offer only Current (Invested) and Returns, having no dependable previous close; on All the
pill is hidden and rows show Current (Invested). Each class
can be expanded/collapsed, and tapping a holding opens its performance chart, range selector,
allocation and transactions. A stock's ranges are 1D / 5D / 1MO / 3MO / 1Y / 5Y (1D and 5D are
intraday, so the chart's tooltip names a time rather than a date); a fund's are 1M / 6M / 1Y / ALL.
Every chart opens on the leftmost range in its own row and does not remember the last one you picked
— reopening any holding or account starts fresh. An individual holding can also be refreshed from its
account card in the Accounts tab.

### Average buy price
Every market holding shows what it cost per unit: "Avg. Buy Price" (stocks), "Avg. Buy NAV" (funds) or
an average ₹/gram (metals), on the holding's detail sheet directly under its unit count, and on that
account's card in the Accounts tab. There the card has two rows under CURRENT VALUE / INVESTED, laid
out the same way (left = worth now, right = what you paid): first the live price on the left
(CURRENT NAV, LTP or PRICE / GRAM, with its refresh button beside it) and the average on the right
(AVG NAV, AVG / SHARE or AVG / GRAM); then TOTAL UNITS / TOTAL SHARES / TOTAL GRAMS on the left and
P&L on the right. It is
DERIVED — total invested ÷ total units — and never entered by the user, so there is no field for it in
the Add/Edit Account form and it cannot be edited directly; correct it by correcting the invested value
or the unit count. Because it needs no market price, it still reads when a live quote fails to fetch.
The mutual-fund form's optional "Average NAV" is NOT this figure: it is only a fallback used to
estimate invested value when that field is left blank.
Caveat to state if asked how accurate it is: total invested is net cash flow, and a sell subtracts the
full sale proceeds rather than the cost of the units sold — so after a partial sale at a profit the
average sits BELOW the true cost basis. For a holding that has only ever been added to, it is exact.

## Assets sub-view
Total cash and funds available, with filter pills (All / Bank / Cash / Wallets / Other) shown only for
the groups present. Each row shows the account's running balance and its type. Tapping a row opens
that account's detail screen: its balance, what the month did to it, a balance trend (1M / 6M / 1Y /
ALL — 1M is day by day, the longer windows month by month), the month's Income and Spends, and the
five most recent transactions under Recent Activity, latest first: newest day first, and within a day
the reverse of the Transactions log's order (the log runs morning at the top to night at the bottom), so
reordering a day in the log reorders this list too. When the account has more than five, "View all N in
Transactions" underneath opens the Transactions tab filtered to that account (other filters cleared), as
a debit card's screen does. Income and Spends there follow the same rule as the Transactions
screen's: transfers, card bill payments, investment legs, lending & borrowing, NCMC recharges and
Passive Logs are excluded, so the two figures state money genuinely earned and spent through that
account rather than every rupee that crossed it — which is also why they do NOT add up to the balance
change stated above them (that one counts every movement).
A REWARDS WALLET IS THE EXCEPTION to that rule, and says "Earned" and "Redeemed" rather than Income
and Spends. Those two count EVERY movement of the wallet, exclusions ignored, because they ask a
different question: what came into the wallet and what left it. Redeeming rewards against a card
bill is category "CC Payment", which the rule above excludes — so under it "Redeemed" always read
zero for the commonest redemption there is, while the redemption itself sat in the same screen's
Recent Activity. This applies to every rewards wallet, whether or not it names a unit.
A points wallet additionally reads in its own unit, states its rupee worth beneath the headline
("= ₹50"), and has no 1M window — its trend needs at least two months of history, so a wallet
created this month shows no chart at all. An NCMC card also shows its travel wallet. To see every transaction on an account, or to edit one, use the Transactions
and Accounts tabs.

## Retirement sub-view
Total EPF running balance and interest earned this financial year, plus the monthly credit breakdown
(12% employee + 3.67% employer EPF + 8.33% EPS pension) — shown as "Monthly Credit" with ONE bar
under it split into Employee, Employer and Pension (amber) parts, each with its amount, so it reads
as the parts of that one monthly figure rather than more on top of it — the 1-year projected balance
and projected annual growth. Interest accrues monthly and is credited March 31st, on the EPF part only — the
pension (EPS) share earns none. When a pension share is entered on the account, the breakdown opens
with the balance split into "EPF Balance (Earns Interest)" and "Pension (EPS) Balance". Tapping an EPF account row opens
Wealth's read-only breakdown of it; to change anything, edit the account on the Accounts tab.

# Commodity (gold / silver) prices
Gold/silver per-gram prices are approximate AI estimates fetched from a vendor (price reference) using
the Gemini key, and may lag the live rate. Supported vendors include MMTC-PAMP, SafeGold, Augmont, and other digital gold/silver vendors. To fix or change them:
- Change the vendor (price source): Settings → Commodity AI → "Vendor (price reference)" dropdown/field →
  select or type the vendor name (MMTC-PAMP, SafeGold, Augmont, etc.) → Save. The next fetch uses that source.
- Set an exact price: open the commodity account's editor and set a manual ₹/gram override, which
  takes precedence over the AI estimate.
- Auto-fetch needs the Gemini key (Settings → AI Features); without it, use the manual ₹/gram. Until a
  key is saved, the Vendor field and its "Popular" chips are greyed out and can't be changed.
There's a daily safety cap on AI price/logo lookups, and prices are cached for about an hour.

# Insights
- Also shows Savings Rate (the share of income kept, with the net rupee figure), Velocity (average
  spend per day) and a Spend Trends bar chart of recent months whose bars you can tap to highlight.
- Category Budgets: add with "+ Add a budget for a category", change with the pencil (or by tapping
  its spent/budget figure), remove with the trash; the bar turns orange past 80% and red past 100%.
Insights opens on the current month (the latest month that has started; the previous one when the
current month has nothing logged yet). A month that hasn't started, holding only scheduled rows, is
still in the picker but is never the one it opens on.
Pick a month to see: total spend and income (vs. the previous month), top category, top account,
biggest transaction, transaction count, spend by category / account / tag, weekend spend, recurring
spend, a daily spend streak, and budget-vs-actual per category. All spend figures exclude the system
categories above, respect exclude-from-stats, and count gift card spends net of their Gift Card
Discount. Under Total Spend, "Gift Card Savings" is how much those discounts took off the month's
spend (a fully excluded passive spend saves nothing there). The Top Category and Biggest Expense highlights also
exclude the "Rent" category (a predictable recurring bill) so they surface your most notable
unplanned spend — total spend and the category breakdown still include Rent.

Transaction count (and the per-category / per-account / per-tag counts beside each breakdown) counts
only real spending activity: system categories (transfers, CC payments, investments, NCMC travel
recharge), auto-logged cashback, reward-split legs, and fully excluded passive logs are all left out.
A partially excluded transaction still counts as one — only the excluded rupees are dropped, not the
transaction. So the count can be lower than the number of rows you see on the Ledger for that month.

# SMS auto-log (Android only)
- Turn it on at Settings → Smart Features → "Auto-Log SMS". It first explains exactly what it does
  with your SMS (checked on the phone, non-transaction messages dropped, the inbox never read, nothing
  uploaded unless the AI SMS filter is on) and asks you to "Agree & Continue"; then Android asks for
  SMS permission, then optionally notification permission so background detections can alert you.
On Android the app can read bank SMS on-device and create transactions automatically (opt-in:
autoLogSms). OTPs and personal messages are excluded on-device and never sent anywhere. Paired bank
messages (e.g. a payment and its confirmation) are de-duplicated. An optional AI second filter
(Settings → AI Features → "Smarter SMS Filter"; Gemini, opt-in) drops EMI offers, promos, and
reward-point "credits" before logging; if it errors it
fails open (keeps the SMS). The same check also READS each SMS it keeps and fixes the prefilled log
form: the vendor as the bank wrote it (e.g. "MURALI", not "at MURALI."), the transaction amount (not
the available limit or balance), debit or credit, and which of your accounts it's about, so a
"Swiggy x HDFC" card spend is not put on the "HDFC" bank account. It only ever uses an amount and a
vendor that actually appear in the SMS and an account you have; anything else keeps what the
on-device parser read. A number match still wins over its account pick: when an SMS gives the last
digits of a card or account ("A/c XX6789", "card ending 5678"), the account whose saved card number
or saved bank account number (Bank Details) ends in those digits is picked; if two do, the bank
named in the SMS decides. Save a bank account's number in its Bank Details for its SMS to land on it. For this, your account
names and types go with the SMS (never saved balances or card numbers). The SMS itself goes as the
bank wrote it, masked digits and any balance it mentions included. With the filter off, the
on-device parser fills the form on its own. New SMS appear as a preview queue to confirm before adding, and they
arrive whether the app is open or closed — with the app on screen the pending card appears live.
While the AI filter is deciding (a couple of seconds) the Ledger shows one card for the whole batch —
"Checking 4 SMSes" — never one card per message, so a drain of ten notifications cannot push the
transaction list off the screen. When the batch finishes, that card reports the result for a few
seconds before retiring: how many were detected as transactions, and how many were dropped as not
real ones (the dropped count appears nowhere else — a filtered SMS leaves no other trace). If there
are also messages waiting to be confirmed, the pending card and the screening card share a single
row, half the width each, rather than stacking. The merchant
name parsed out of the SMS becomes the transaction's description (kept in the bank's original casing);
the bank's safety footer (helpline numbers, "if not done by you…") and your own account number ("Ac XX1234")
are never taken as the merchant.
That preview queue is saved on-device, encrypted with a key that never leaves the phone, so it survives
closing/restarting the app but is device-local: it is deliberately NOT included in a backup/export and
does not carry over to a new phone — confirm or discard pending items before restoring a backup elsewhere.

# Profile & appearance
- Tapping the avatar in Settings → User Details opens a sheet to view, change or remove the photo
  (it opens the picker straight away when no photo is set).
- Profile: tap your profile card in Settings → User Details to set your name and a profile photo (with
  a cropper).
- Theme: switch light/dark in Settings → App Theme (Dark Slate / Light Mist).
- App version: Settings → App About shows the app version and build; Settings → Help Center opens an
  email to the developer for support.

# First launch (onboarding)
On first launch you enter your name, then choose "Set up a PIN" or "Use without a lock"; if you set a
PIN you confirm it and are shown a 16-character recovery key to save. Instead of setting up fresh you
can tap "Restore from backup" on the first step to import an existing backup file.

# Security & app lock
- With a PIN set, SpendVault re-locks when you return to it after more than 30 seconds in the
  background; quicker app-switches skip the lock screen, and with no PIN it never locks.
- With biometrics enabled the fingerprint/FaceID prompt appears by itself whenever the lock screen
  opens, and the fingerprint key on the keypad re-triggers it if you dismiss it.
- Any PIN change, not just setting the first one, ends by dropping you on the lock screen to re-enter
  the new PIN.
- App lock is OPTIONAL. During setup you can choose "Use without a lock" (no PIN), and such users never
  see a lock screen.
- PIN: an optional 4-digit PIN, stored only as a salted hash. When you set a PIN a 16-character recovery
  key is shown once — save it.
- Wrong PINs: five wrong PINs in a row lock the keypad for 30 seconds, and each further wrong PIN
  doubles the wait, up to 15 minutes. The lock screen shows how long is left. Biometrics and "Forgot
  PIN?" (the recovery key) still work while it is locked, and a correct PIN resets the count. The same
  count applies to the CURRENT PIN field in Settings.
- Setting a PIN later: Settings → User Details → type it under SET PIN and again under CONFIRM PIN.
  Nothing else is asked for when the app has no lock yet — the CURRENT PIN field only appears once one
  exists. "Save Changes" appears as soon as the two match, then a recovery key is generated for you to
  save, and you are taken to the lock screen to unlock with the PIN you just chose.
- Biometrics: can be enabled (Settings → User Details) once a PIN is set — including in the same pass
  as a first PIN, since the toggle comes alive as soon as the two PIN fields match.
- Remove the PIN: Settings → User Details → "Remove PIN (use without a lock)" (authorized by your
  current PIN or biometrics); this clears the PIN, recovery key, and biometrics.
- Forgot PIN: on the lock screen tap "Forgot PIN?" — either enter your recovery key, or
  "Wipe & Reset" to erase everything if the key is lost.
- What the recovery key does: it proves who you are, it does NOT unlock the app on its own. A correct
  key opens a "set a new pin" screen — enter a new 4-digit PIN, confirm it, and you go straight in
  with that PIN in force from then on. Your recovery key stays the same; there is no new one to save.
  The screen has no close button on purpose, because the old PIN is the one you have just told us you
  forgot. The other way off it is "Use without a lock", which removes the PIN, the recovery key and
  biometrics together — the same set Settings' "Remove PIN" clears — and you can set a fresh PIN any
  time from Settings → User Details. Closing the app mid-way changes nothing: the old PIN and the same
  recovery key still work.

# Backup, restore & data
- A backup carries your finances and settings but NOT your Gemini API key or logo.dev token (those
  live in the device keystore/local storage), so re-enter them after restoring on a new device.
- Backups never contain card CVVs (card numbers and expiry are included). On the phone, card details
  are encrypted with a key that can't leave it, so after a restore, re-enter each card's CVV in its
  edit form.
- Wipe Data also erases your saved Ask Vault conversations, after which the app restarts into
  first-launch setup.
- Backups are ENCRYPTED. Every export (file or clipboard code) asks for a passphrase of at least 8
  characters, typed twice, and restoring asks for it again. If the passphrase is forgotten nobody can
  open that backup, SpendVault included — there is no reset. Each export can use a different one.
- Older backups made before encryption still restore, but without the app lock: their PIN and
  recovery key are left out, as are biometric unlock and the AI SMS filter / Ask Vault switches, so
  set a new PIN in Settings afterwards. An encrypted backup brings the PIN back with it.
- Export: Settings → Export Data, with two different outcomes:
  - "Save to Documents" writes the backup file into the device's Documents folder — a real file that
    stays there. The screen then confirms "Backup saved!" and offers "Share File".
  - "Share Directly" only hands the file to the OS share sheet. NOTHING is saved to the device:
    whether a copy survives depends on the app picked (Files or a cloud app keeps one, a messaging
    app just sends it). The screen says "Backup shared!" and offers "Save to Device".
  - "Alternative: Copy Backup Code" (collapsed, at the bottom) copies it to the clipboard as an encrypted code
    (starts with SV_ENC_), for when saving a file doesn't work.
  - If the direct save fails, the app says so and falls back to the share sheet.
  Field names are minified to shrink the file.
- Import: Settings → Import Data — restore from a backup file, or paste a copied code under "Alternative:
  Paste Backup Code". Importing OVERWRITES current data.
- Sample data is only ever loaded by the guided tours and cleared when they end — there is no manual
  "load demo data" button.
- Wipe data: Settings → Wipe Data → "delete forever" button clears all accounts, transactions, and settings after confirmation.

# AI features & integrations
- The Commodity AI tile appears under Settings → Smart Features only once you own a commodity
  account, and Asset Logos only once you own a stock or mutual-fund account.
- The Gemini key is written to the device keystore, so saving it fails on a phone with no screen
  lock — set a device PIN/biometric and try again.
- The optional Gemini API key powers commodity prices, brand logos, the SMS filter, the gift card scan
  check, and this assistant.
  It's stored in the device keystore (never bundled); removing it disables all those AI features.
  Saving a key tests it straight away and says whether it works (a failing key is still kept, since
  the cause can be temporary); the Test button re-checks a saved key any time. Settings → AI Features
  has a bar of today's AI requests from every feature against 50, SpendVault's own daily safety
  limit. That limit is not Google's quota and only pauses automatic price/logo lookups until
  tomorrow; the SMS filter, gift card check and this assistant keep working past it.
  When the Gemini model is busy or too slow to answer, every AI feature automatically moves to a
  backup Gemini model with the same key, so "Gemini is busy" or "took too long" only shows when none
  of them can answer.
- Asset Logos: Settings → Asset Logos — optionally add a logo.dev token for sharper brand logos.
  CO-BRANDED CREDIT CARDS show the PROGRAMME's logo, not the bank's, wherever the name mentions it —
  Amazon, Flipkart, Myntra, Tata Neu, Swiggy, Zomato, EazyDiner, IndiGo, Air India, Vistara, Marriott
  Bonvoy, MakeMyTrip, IRCTC, IndianOil, BPCL, HPCL, Airtel, Paytm, PhonePe, super.money, Jupiter,
  OneCard, Scapia and more; "HDFC Marriott Bonvoy" shows Marriott, "IndiGo IDFC" shows IndiGo. A plain
  bank card ("HDFC Millennia") shows the bank. Viewing the card and turning it over, a co-brand's logo
  sits bottom-right of the back, as the super.money mark does on its card. With a logo.dev SECRET key
  saved in Settings → Logos → Co-brand Logos, co-branded cards take BOTH their round logo and their
  wordmark from logo.dev's Brand API instead of the publishable token. logo.dev decides which of a
  brand's images is the logo and which is the wordmark, so for some brands the round logo is the
  brand's name in text rather than its symbol. The round logo shows everywhere the card is shown,
  the wordmark on the back in the light or dark version that suits the card's colour. Each brand is fetched once (up to 5 logo.dev credits; the
  free plan includes $5 a month) and kept on the device. It is fetched automatically when a
  co-branded card is added (or renamed, or restored from a backup), and for every existing
  co-branded card when the key is saved, so cards added before the key switch over too. Until a
  brand's Brand API logo arrives, or if logo.dev has none, the card keeps the token's logo. The
  section reports how many logos and wordmarks were found, or that the key was refused / credits ran
  out. There is no manual fetch button. Removing the key keeps logos already fetched. Brands logo.dev
  has no wordmark for keep the round icon on the back. super.money, Swiggy and Jupiter are never
  looked up: they keep their built-in wordmarks and the token's round logo, as do plain bank cards,
  banks, wallets, stocks and funds. With the secret key saved, tapping a co-branded card's logo on its
  detail screen offers a third tile, "Wordmark", beside Brand and Bank: View Wordmark (on the card's
  own colours), Custom Wordmark (a domain fetches that brand's wordmark from logo.dev for 3 credits;
  an image URL is used as it is), Use Round Logo Instead (the back shows the round logo), and Reset
  to Default Wordmark. The choice is saved on the card and included in backups. Without the key the
  tile is hidden, unless the card already has a wordmark choice to reset. The secret key is stored in the phone's secure storage, separate from
  the publishable logo.dev token, and is never included in backups. The secret key also finds the
  website of a bank, wallet, gift card or stock whose name SpendVault doesn't know (say "Apollo
  Pharmacy", or a smaller company outside its list of about 500 NSE stocks),
  using logo.dev's name search (1 credit per 1,000 searches), once per name and before Gemini is asked;
  without the key, Gemini looks it up, and without either it shows initials. The Settings tile is "Logos"
  (shown when you hold stocks/funds or a co-branded card).
  A co-branded card shows BOTH marks, on its tile and its detail screen: the brand fills the circle and
  the issuing bank sits on its lower-right rim as a small round stamp; the detail screen's line under
  the name also names the bank ("Credit card · HDFC Bank · VISA · •••• 3456"). Tap (or long-press) the
  logo on a credit card's detail screen for logo options, as on Wealth: View Logo, Custom Logo (a
  domain like iocl.com or an image URL, previewed as you type) and Reset to Default Logo. On a
  co-branded card the sheet ("Logos") shows the two logos side by side — Brand and Bank — with the
  Brand selected; tap the other to select it, and the options underneath act on whichever is selected
  (a "custom" tag marks one you have overridden). Setting a bank logo on any card gives it
  the two-logo mark.
  Real brand logos are shown for stocks/funds AND for liquid accounts (banks, e-wallets, debit cards,
  rewards wallets) on Wealth → Assets, resolved from the account's NAME: a built-in registry first, then
  a cached background Gemini lookup for brands the registry misses (cached permanently, so it's a
  one-time lookup per name and counts against the daily AI cap), then a conservative domain guess.
  Stocks resolve from their market SYMBOL instead: the built-in registry covers every NIFTY 500
  company, so those holdings get a logo with no Gemini key and no AI lookup.
  If no logo resolves it falls back to a Google favicon and finally a 2-letter coloured monogram (on
  Android, a domain Google has no icon for shows the monogram rather than a grey globe);
  physical-cash accounts always show a wallet icon. No API keys are required — without them the chain
  still yields favicons or initials, and logos already loaded are cached on-device for offline use.
  In Wealth detail screens, long-pressing the account/asset logo mark opens options to View Logo enlarged,
  set a Custom Logo (by website domain e.g. cheq.one, image URL, or SVG data URL), or reset back to default.
  The Custom Logo sheet previews the logo as you type (once you pause): "Looking up logo…", then
  "Logo found — Save to use it" or "No logo found for <domain>" — nothing changes until Save, and
  Cancel leaves the old logo. A custom logo also replaces the EPF shield and the gold/silver bar.
  If the logo found belongs to the wrong company, the same options (Wealth and Cards) offer Use Initials
  Instead, which shows the name's initials; Reset to Default Logo brings the found logo back, and saving
  a Custom Logo replaces the initials. An account named only with general words ("Investment",
  "Emergency Fund", "FD") names no brand, so no logo is looked up for it and it shows initials.
- Android Back (button or swipe) closes whatever is open on top first — a card view, picker, form,
  confirmation or sheet — then steps back through the screens underneath.
- Background Guide (Android): Settings → Background Guide gives per-brand battery-optimization steps so
  SMS auto-log keeps working in the background.

# This assistant (Ask Vault)
It explains the app and reports on your data. By default it is read-only. With "Let Ask Vault prepare
entries" turned on (Settings → AI Features, inside the Ask Vault card; off by default, and turned off
again whenever Ask Vault itself or the Gemini key is removed), it can PREPARE entries when you ask it
to log something: expenses, income, transfers between your accounts, bill payments (which roll the
bill to its next due date, like LOG on the Bills screen) and Lending & Borrowing entries. Each appears
as a card under the reply. "Review & log" opens the usual log form pre-filled, and only its Save logs
it; a Lending & Borrowing card's "Log it" saves it directly, exactly as the Lending & Borrowing screen
would. Cancel drops the card. A card that names an account, category, bill or person that doesn't
exist, or a future date, says what's wrong and can't be logged. A card whose entry looks already logged
(same date, amount and account, or the same person and kind) shows a yellow "already logged" warning;
it can still be logged ("Log anyway" on a Lending & Borrowing card) in case it's a separate entry.
It never edits or deletes anything.
If a question mixes app or money questions with something else, it answers the app and money parts
and says it can't help with the rest.
It can't read attached files or photos; log stock buys and sells from the transaction log. This needs
the Gemini key. It's opt-in (Settings → AI Features), and the first time you open it you must tap
"Enable & continue" to consent. It sends a summary of your finances plus your question to Gemini to
answer; card numbers, CVVs and the PIN are never sent.
- Report an answer: every answer has a small "Report" link under it. It opens your email app with a
  report to the developer, prefilled with the question and the answer — edit it, say what was wrong
  (offensive, harmful or inaccurate), and send. Nothing is sent until you send that email.
`.trim();
