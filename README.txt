OPTION P&L, OFFLINE WEB APP

WHAT IT DOES
You give it two screenshots of an option. One shows the option title, days left and current price. The other shows the option details, with the Greeks, implied volatility, bid and ask prices and the underlying stock price. It reads the numbers, lets you check them, and then estimates your profit or loss if the stock moves up or down by an amount you choose within a number of days you choose. It also shows the break-even stock price and a grid of profit or loss across stock prices and days. Everything runs on your phone. Nothing is uploaded anywhere, and after the first visit it works with no internet connection.

HOW THE PHOTO READING WORKS
The app uses Tesseract.js, an open source text recognition engine that runs inside the browser. The English language data is included in the app, which is why the first download is around 15 MB.

What happens when you tap Read screenshots:
1. Each image is shown to the text reader. Very large photos are first shrunk to a longest side of 2800 pixels so the phone does not run out of memory. Normal phone screenshots are not changed.
2. The reader turns each image into plain text, line by line. It does not use screen positions or colors, only the words and numbers it finds.
3. The app searches that text for known labels and number patterns, such as Bid, Ask, Mid, Underlying, Imp. Vol and the title line.
4. The results from both screenshots are merged. If a value appears in both, the screenshot that gave more complete results is trusted. Gaps are filled from the other one.
5. The merged values fill the form in step 2 of the app. You can edit any field.
6. The app runs sanity checks and shows a yellow warning box if something looks wrong.

Screenshot 1: the option price page, showing the option title, the days left, the current option price and a chart
- The title line. From it the ticker, the expiry month and day, the strike, and whether it is a call or a put.
- The small days-left tag next to the title, such as 9d.
- The large headline option price. It has four decimals, so it is used as the precise mid price.

Screenshot 2: the option details page, showing the Greeks, implied volatility, bid and ask prices, mid, last price and underlying stock price
- Bid and ask prices, with their sizes.
- Mid, last price and the underlying stock price.
- Implied volatility, delta, gamma, theta and vega.
- If the Holdings section is visible, the number of contracts and the average price. The average price becomes your entry price. Otherwise the entry price is set to the ask, which is what buying right now costs.

What it reads but does not use in the math, and why:
- Delta is used only as a cross-check: the app calculates its own delta from the strike, stock price, implied volatility and days left. If that does not match the delta on the screenshot, a warning appears, because a mismatch usually means one of those values was misread. The screenshot delta does not price anything. The app reprices the option in full for each scenario, and a delta-only estimate is accurate only for small moves and breaks down for big ones, especially for cheap or short-dated options.
- Gamma, theta and vega are read but not used. The full repricing already works out the curvature, the time decay and the effect of volatility by itself.
- Volume and open interest describe how busy the option is. They do not change its value in the model. They could be used later for a liquidity warning.
- High and low are today's trading range. They are history and not an input to a future price.
- Rho is the sensitivity to interest rates. The app sets the rate to zero, and over a few days the effect is tiny.

Known reading problems and how they are handled:
- Text readers often turn the dollar sign into a 5 or an S, so $0.85 can come out as 50.85. The app tries both readings and keeps the one closest to the mid price.
- Values that are cut off or hidden, for example behind a button bar at the bottom of the screen, are left blank on purpose instead of guessed. The app then warns you and you can type them in.
- If the title line is missing, the app guesses call or put from the sign of the delta.
- If the days-left tag is missing, the days are counted from today's date to the expiry date. The year is assumed to be the current year, or next year if the date has clearly passed.
- The app warns you if the bid is above the ask, if the mid is outside the bid and ask, if the stock price and strike are very far apart, or if the delta on the screenshot does not match what the numbers imply. A delta mismatch usually means one value was misread.
Always glance at the values in step 2 before trusting the result. The text that was read is available under Show the text that was read in step 1.

DOES IT ONLY WORK WITH ONE KIND OF SCREENSHOT?
It was built and tested only with one layout of option screenshots from a mobile trading app, in light and dark mode on an iPhone. That layout has a price page with the option title and a chart, and a details page showing the bid and ask prices, mid, last price, underlying stock price, implied volatility and the Greeks. It was not tested with screenshots from any other app.

Because the reader looks for words and number patterns and not for screen positions, screenshots from other apps may partly work if they use the same labels in a similar form. Things that often differ between apps and can stop the reader:
- The title format: the app expects something like ABCD Dec 18 $40 Call, meaning a ticker, a month, a day, a strike with a dollar sign, and Call or Put.
- The bid and ask format: the app expects a size, an x and a price, such as 19 x $0.85.
- The labels: the app expects Bid, Mid, Ask, Last, Underlying, Imp. Vol, Delta, Gamma, Theta and Vega.
- Prices with a different number of decimals, or in another currency format.

If something is not read, nothing breaks. The form simply stays blank for that value and you type it in. The calculator needs only these inputs, and it works with no screenshots at all:
- Call or put
- Strike
- Days to expiry
- Stock price
- Implied volatility
- Current option price (the mid)
- Your entry price per share
Bid and ask are optional; they are only used for the sell at the bid line.

The app also assumes standard US style equity options with 100 shares per contract. If you want another app supported, the reading rules are in the function parseScreen in core.js, and they can be extended using example screenshots.

HOW THE ESTIMATE IS CALCULATED
The model is Black-Scholes with the interest rate and dividends set to zero and time measured in calendar days divided by 365.
- The app first prices the option with the model today and again at the new stock price and the new time left. The difference is added to the current mid price. This keeps the starting point equal to the real market price even when the model price is slightly different.
- The result is never allowed to fall below the option's intrinsic value. At expiry the value is exactly the intrinsic value.
- Profit or loss is the new value minus your entry price, multiplied by 100 shares and the number of contracts.
- The sell at the bid line assumes the gap between mid and bid stays the same as it is now.
- The break-even price is the stock price where the new value equals your entry price. It is found by repeated halving.
- The grid uses the same method for seven stock prices (three steps above and below the current price) and for now, half of the time you chose, the time you chose, and expiry.

Implied volatility choices:
- Flat: the implied volatility on the screenshot is held constant. This is the default.
- Moves with the stock: you give the number of IV points that are added for each 1 percent rise in the stock. A negative number means IV rises when the stock falls.
- Smile with slope and curvature: IV depends on how far the strike is from the stock price. You give a slope and a curvature, and a stickiness percentage from 0 to 100. At 0 the option keeps its own IV. At 100 its IV follows its place on the smile as the stock moves. You can also fit slope and curvature from other strikes by typing them in, one strike and one IV percent per line.
- IV drift per day: a number of points added each day, on top of any model, to let IV fade or build.
- One-time IV change: a single shift in points on top of everything else.

Limits to keep in mind:
- Options are priced as if they cannot be exercised early. Deep in the money options, dividends and early assignment can make real prices differ.
- Gaps, wide spreads and thin trading are not modeled. Quoted prices can move more or less than the model.
- The result is an estimate and not financial advice.

SET UP ON YOUR IPHONE (GitHub Pages, free)
Step 1: Unzip this folder. On an iPhone, press and hold the zip file in the Files app and choose Uncompress.
Step 2: Sign in at github.com and create a new public repository named option-pnl.
Step 3: Click Add file, then Upload files, and choose or drag in every file from the unzipped folder. There are no subfolders, so this works from a phone as well as a computer. Commit the upload.
Step 4: Open Settings, then Pages. Under Build and deployment choose Deploy from a branch, pick main and the root folder, and save.
Step 5: After a minute the app is at https://YOUR-USERNAME.github.io/option-pnl/
Step 6: Open that address in Safari on your iPhone. Wait until the label at the top right says Ready for offline use.
Step 7: Tap Share, then Add to Home Screen.
Step 8: Turn on airplane mode and open the app once to confirm it works.

Easier hosting option:
Drag the unzipped folder onto app.netlify.com/drop and sign in so the site is kept.

USING THE APP
Step 1: Tap Choose screenshots and pick the price page and the details page together, or one after the other. Tap Read screenshots.
Step 2: Check each value in the Option details section and fix anything that is wrong or blank. Set your entry price and the number of contracts.
Step 3: In Scenario, enter how far the stock moves, in dollars or percent, and within how many days. Choose a volatility model if you want one.
Step 4: Read the result cards, the break-even price and the grid.

OFFLINE AND PRIVACY
The first time you open the app online, it saves all of its files on the phone, including the text reader. After that no internet connection is needed. Screenshots are processed on the phone and are never sent anywhere. The app does not collect or store your data.

UPDATING
If you change any file, also change the VERSION value at the top of sw.js so phones fetch the new copy the next time they are online.

FILES
Everything sits in one folder with no subfolders, so it can be uploaded in a single step.
- index.html: the page and its styling.
- app.js: the screen logic and the text reading control.
- core.js: the screenshot parser and the option math.
- sw.js: the offline cache.
- manifest.webmanifest and icon-180.png, icon-192.png, icon-512.png: let it be added to the home screen.
- tesseract.min.js, worker.min.js, the three tesseract-core files and eng.traineddata.gz: the text reader and its English data.
- LICENSE-tesseract-js.md and LICENSE-tesseract-core.txt: licenses for the text reader.
