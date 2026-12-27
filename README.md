# Signal.ai for Android

Track a USD portfolio, see which holdings moved the day, and read a market brief built around the companies you own or follow.

📲 **[Download the latest Signal.ai APK for Android](https://github.com/Jon8652/Signal.ai/releases/latest/download/Signal.ai.apk)** · [Release notes and checksum](https://github.com/Jon8652/Signal.ai/releases/latest)

Open the download on your phone and tap **Install**. If Signal or Signal.ai is already on the phone, tap **Update** to keep your portfolio and settings. If Android asks, allow the browser or file manager you used to install this app.

## First run

1. **Explore the brief.** Publisher feeds work without an API key. Tap a headline to read the original story.
2. **Add a holding.** Go to **Portfolio → Add holding**, select the listing and enter your share count and average purchase price. On a fresh install, **Watchlist** starts with Tesla, Amazon, Alphabet (GOOGL), Microsoft, NVIDIA, Apple and Meta. Use **Watchlist → Add stock** to follow another company, or remove any starter stock. Updates keep your saved list. Check the exchange when choosing a listing, particularly for OTC names such as BYDDY. Holdings use USD. Watchlist quotes use the listing’s trading currency.
3. **Try Chat** when you want analysis. Tap **Open Settings**, enter your provider’s HTTPS base URL, model ID and key, choose Chat Completions or Responses, then tap **Test chat** and **Save settings**.
4. Optionally, add an **Alpha Vantage** key for US closing prices or a contact email under **SEC filings** for earnings lookups. The app stores API keys in Android SecureStore.

## Chat and optional web search

**Web search** is separate from **Chat and analysis**. Choose **Off** to rely on publisher feeds and the saved brief. Chat can still use that coverage if a provider rejects a search request. The app sends requests directly to your selected provider. Changing the host clears the key field.

| Provider | Base URL | What **Auto** does for web search |
| --- | --- | --- |
| DashScope | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` | Uses Responses for `qwen4-max` and DashScope Chat Completions search for other models. |
| OpenAI | `https://api.openai.com/v1` | Uses Responses for standard models and Chat Completions for dedicated search models. |
| Other OpenAI-compatible providers | Use the full base path supplied by the provider, including any `/api/v1` or `/v1` prefix. | Uses publisher feeds. Select **Responses** or **Chat Completions** explicitly to try provider search. |

If web search needs a different model, enter its ID in **Search model**. It uses the same base URL and key. Tap **Test web search** to check for a recent article, publisher and date. Search availability depends on the model and account. [OpenAI web search](https://developers.openai.com/api/docs/guides/tools-web-search) · [DashScope web search](https://www.alibabacloud.com/help/en/model-studio/web-search)

**Summarize the US trading day** checks the latest completed session, including saved market-close reports. If the app has too little reporting from that session, it checks publisher feeds and, when enabled, searches the web for market drivers. Chat also checks for gaps in company, market and portfolio news before searching. Progress messages show which sources it is checking. Market prices still come from verified quote data.

## 📊 Portfolio and daily brief

- **Catch up on your last visit.** At the top of the brief, **Since you last checked** shows which comparable holding moved your portfolio value the most and highlights one relevant unread story. Opening a story or asking Chat about it marks it read. It stays in the regular news list.
- **Track performance over time.** Open **Portfolio → Performance history** for value and price return over a week, a month, the year to date or all recorded dates. **Compare with S&P 500** compares returns on dates with verified index closes. Tracking begins with the first verified price for each position. For example, 10 shares bought at $40 and first tracked at $100 already have $600 of unrealized gain. A subsequent move to $102 adds $20 to tracked performance. Adding shares or correcting their average cost does not create a trading gain.
- **See your portfolio weights.** Swipe left on **Portfolio value** for the heatmap. Tile area shows each holding’s share of priced value. During regular hours, colour shows the day’s move. Outside regular hours, tile size and colour follow the same prices as the overnight total. Darker green and red show larger gains and losses against the last close. A holding carried at its close shows a neutral 0.00%. Small holdings have tappable labels in the same card. The app remembers your last view.
- **Check the overnight total.** Tap the counts under the value to see the price, shares and contribution for each holding. Outside regular hours, the newest verified after-hours, overnight or pre-market trade counts once toward “overnight.” Holdings without a trade in that window use their last known close. During regular trading, the card uses verified intraday trades. If a holding has no usable price, the card identifies it and withholds the total.
- **Read news about your companies.** The daily brief brings together market news and coverage of your holdings and watchlist. **Normal** is the default. **Strict** focuses on established newsrooms and official releases. **Flexible** also includes relevant independent blogs, public social posts and foreign-language reporting translated into English. Normal and Flexible look back 48 hours and prioritize newer stories. Change modes in **Settings → News sources**.
- **Open a stock.** **Latest coverage** starts with its two newest headlines. Tap **Show more** for the remaining stories. **Latest earnings report** links the original release. Tap **Summarize with AI** for revenue, margins and guidance, with prior-quarter and prior-year comparisons when supported.
- **Check the earnings calendar.** **Coming up** in the brief checks issuer calendars and advance announcements for the next 90 days, even when a past SEC filing is already on the stock page. Confirmed call times appear in your phone’s time zone. The card shows how many listings had verifiable calendar coverage when some sources are unavailable.
- **Record a trade.** Choose **Buy** or **Sell** in the position editor and enter shares and execution price. **Balance** records an opening holding or a correction. **Portfolio → Position activity** includes closed holdings and shows when each entry was saved.
- **Ask a follow-up.** **Analyze Stock** covers company news and price performance over the latest session, five trading sessions and the year to date. **Analyze my portfolio** explains what drove the move and shows your largest holdings and industry weights. Use **Discuss in Chat** on a story, then tap the source count under the reply to open its references. Star a conversation to keep its replies and sources. Open **Chat → Saved chats** to read it again or continue it.

<details>
<summary>Where quotes, headlines and filings come from</summary>

The app checks batched CNBC quotes on open and verifies the exchange, listing and observation time. When a quote is missing or old, it tries another structured source. Optional AI web search can locate a listing page on CNBC, Yahoo Finance or Nasdaq. The app reads the price from the page’s data. Check the timestamp for infrequently traded stocks, particularly on OTC markets. Ordinary intraday refreshes use no Alpha Vantage calls. If a key is configured, this installation caps Alpha Vantage at 25 attempts per rolling 24 hours. [Alpha Vantage quote reference](https://www.alphavantage.co/documentation/#latestprice)

All news modes include outlets such as Bloomberg, the Financial Times and Handelsblatt. Normal and Flexible also look for Investing.com coverage and Yahoo Finance partner reporting. Pull to refresh for fresh headlines. On a quick reopen, a completed news search is reused for up to 15 minutes. If a story is paywalled or blocked, Chat looks for other coverage of the same event.

Adding a stock starts a search for its official investor-relations page. You can review or override the saved link in **Settings → Issuer sources**. If an issuer page is unavailable, the app can use its latest earnings-related SEC filing. XIACY and BYDDY also map to Xiaomi and BYD filings on HKEX. These lookups use no Alpha Vantage calls. [SEC public submissions API](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)

</details>

## 🔒 Privacy, backups and refresh

Positions, cost bases and preferences stay on your phone, along with quotes and up to 30 briefs per news mode. Chat sends your question, recent conversation and relevant source material to your configured AI provider. Portfolio questions can also include relative holding weights and dated position edits, purchases and sales. Exact trade quantities and execution prices are displayed locally. Enable **Private mode** to hide portfolio and overnight totals and their gains or losses. Choose **Hide all personal amounts** to also mask individual positions, trades and personal Chat facts. Tap to reveal them. Changing tabs or leaving the app hides them again. The app follows Android’s light or dark theme.

**Moving phones?** In **Settings → Export encrypted backup**, choose a passphrase and save the file. On the new phone, open **Settings → Import information**, enter the passphrase, choose the file, review the counts and tap **Replace and restore**. The backup includes holdings, quantities, average costs, position activity, portfolio performance history, watchlist, issuer URLs, preferences and starred conversations with every reply and source. Reopen them under **Chat → Saved chats**. Older backups preserve conversations already on the phone. Enter your API keys again on the new phone.

**US market close recap** is optional. Turn it on in **Settings**, allow Android notifications and tap **Save settings**. After the US close, including scheduled early closes, the app waits for delayed market data before sending a short recap. Tap the notification for that session’s summary in Chat. Android can delay delivery while the phone is offline or conserving battery.

**Daily background refresh** defaults to 7:00 am local time. In **Settings → Daily background refresh**, tap a time to change it or **Add refresh time** for another daily check. Tap **Save settings** to apply. One catch-up refresh covers multiple missed times. Open Signal.ai once after installing or updating to register the schedule. If the phone is off or offline, missed work stays eligible when Android can run it on Wi-Fi or mobile data with sufficient battery. Settings shows the next eligible run, last Android attempt and last successful refresh. Opening the app also checks for news, and verified headlines can appear while quotes and the rest of the brief are still loading. Background runs use no Alpha Vantage calls. [Android background scheduling](https://developer.android.com/develop/background-work/background-tasks/persistent/getting-started/define-work)

**Switching apps during a news refresh.** You can leave Signal.ai while the brief is loading, even with the morning schedule off. Android keeps a one-time job for the pending update. If the process stops or the connection drops, the job can resume from saved headlines when connected. Temporary provider failures get up to three retries. Android’s battery and background restrictions can delay the work.

## Release versions

Signal.ai uses **major.minor.patch** version numbers. Patch releases cover bug fixes and performance optimisations. Minor releases add features or substantial improvements. Major releases introduce a major redesign or breaking changes.

After a verified release, the maintainer’s release command keeps the latest APK and the previous stable APK for rollback. It removes verified older local copies and temporary test output for that release. Older releases remain available on GitHub.

## Build from source

<details>
<summary>Windows prerequisites, checks and APK signing</summary>

Use Node 22.18 or newer, JDK 17, Android SDK 36, build-tools 36.0.0, NDK 27.1.12297006 and CMake 3.22.1. Set `JAVA_HOME` and `ANDROID_HOME`, then run these commands in PowerShell from the project directory.

```powershell
npm ci
npm run typecheck
npm run lint
npm test
./scripts/build-android.ps1
```

The build script embeds the JavaScript, writes `artifacts/Signal.ai.apk` and verifies the APK signature. It saves the personal update keystore under `%LOCALAPPDATA%/SignalBuild/signing` and protects the password with Windows DPAPI. Keep the same signing identity for future updates to your own build.

</details>

## Credits and license

Signal.ai builds on **Signal**, Artakarak’s Expo app for personalized market briefs. The original material retains its MIT license. The contributors reserve all rights in their original Signal.ai additions. [Original project](https://github.com/Artakarak/signal-market-intelligence) · [Project origins](NOTICE.md) · [License terms](LICENSE)
