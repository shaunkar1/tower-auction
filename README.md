# Tower Auction

Live auctions with anonymous bidding, in the same look as the Tower sites. People make an account, bid on items, and get an alert when someone outbids them. Other bidders only ever see a paddle number. Admins see names and emails.

The site is static, served by GitHub Pages. Everything that changes lives in a Google Sheet:
- the items up for auction
- every bid
- everyone's account
- the alerts people see

An Apps Script web app on that sheet (`apps-script/Code.gs`) is the only thing that writes to the sheet. The site checks it for updates every 5 seconds.

- `index.html` has the auctions, your bids and your alerts.
- `login.html` is where people sign in or create an account (name, email, password).
- `admin.html` is where admins post items and see who's bidding.
- `js/config.js` holds the web app's URL.

## Setting up the server (once)

1. Make a Google Sheet. Use a personal Google account, since a school account may not allow "Anyone" access in step 4.
2. Open Extensions > Apps Script. Replace the starter code with `apps-script/Code.gs`, then save.
3. Pick `setup` in the function menu and press Run. Allow the access Google asks for (the sheet, sending email, and a timer). This makes five tabs: Auctions, Bids, Accounts, Notices and Settings.
4. Choose Deploy > New deployment > Web app. Set "Execute as" to Me and "Who has access" to Anyone, then Deploy.
5. Put the web app URL (it ends in `/exec`) in `js/config.js`, run `python3 stamp.py`, and push.
6. Open the site and create your account straight away. **The first account created becomes the admin.**

If you change `Code.gs` later, go to Deploy > Manage deployments > Edit > Version: New version > Deploy. The URL stays the same.

## Running an auction

Open `admin.html` (the Admin link shows once you're signed in as an admin).

- **Post an item:** what it is, its type, a starting bid, the minimum raise, and how long bidding stays open. It goes live at once, or at the start time you set.
- **Who's bidding:** each item lists its bids with real names and emails. You can add an hour, end it now (the top bid wins), cancel it (nobody wins), or remove a bid that shouldn't count.
- **People:** everyone with an account. Make someone else an admin here.
- **Join code:** set one and only people who know it can create an account. Leave it empty to let anyone sign up.

You can also edit the sheet directly. Type `cancelled` in an auction's status column to pull it, or `admin` in an account's role column.

## How bidding works

- The highest bid wins when the clock runs out. Each bid must beat the top bid by at least the item's minimum raise.
- A bid in the last 2 minutes keeps the auction open 2 more minutes.
- Bidders are shown to each other as "Paddle 1", "Paddle 2" and so on, numbered per item in the order they first bid.

## Alerts

- **Outbid:** the person who was winning gets an alert on the site and an email.
- **New top bid:** everyone else who has bid on that item gets an alert on the site.
- **Auction over:** the winner and the other bidders get an alert and an email. Admins get the winner's name and email.
- People with the site open also get a pop-up, and a browser notification if they turn those on.

Emails are sent from the Google account that owns the script. A personal Google account can send about 100 a day; after that, alerts still show on the site but emails stop until the next day. A timer closes auctions every 5 minutes, so "auction over" emails can arrive a few minutes after the clock runs out.

## Limits

- Emails aren't verified. Someone could sign up with another person's email address. Use a join code to keep strangers out.
- Passwords are stored only as a salted hash. There's no "forgot password": to reset someone, delete their row in Accounts and have them sign up again (their old bids stay in Bids under their email).
- Nothing takes payment. The site finds the winner; collecting the money is up to you.

## Trying it on your own computer

    node tools/dev-server.js

Then open http://localhost:4173. This runs `Code.gs` against a pretend sheet kept in memory, and prints emails instead of sending them. Nothing touches the real sheet.

After editing anything in `css/` or `js/`, run `python3 stamp.py`. That makes browsers load the new files instead of old cached ones.
