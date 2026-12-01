# Signal.ai for Android

A personal Android market brief, USD portfolio and watchlist. Signal.ai stores positions, preferences, quotes and up to 30 daily briefs per news mode on the phone.

Signal.ai builds on Artakarak’s **Signal**, an Expo app for personalized market briefs. Upstream material retains its MIT license. The contributors reserve all rights in their original Signal.ai additions. [Project origins](NOTICE.md) · [License terms](LICENSE)

## Install and configure

Signal.ai follows Android’s light or dark theme automatically, including changes made while the app is open.

1. Build the APK using the instructions below. Transfer `artifacts/Signal.ai.apk` to the phone and open it. To keep an existing Signal or Signal.ai installation’s portfolio and settings, install an update signed with the same key and tap **Update**.
2. In **Settings**, enter your DashScope base URL, model ID and API key. The default URL is `https://dashscope-intl.aliyuncs.com/compatible-mode/v1`. With `qwen4-max`, **Test chat** uses Chat Completions and **Test web search** uses the Responses API with the same key. A successful search test shows the publisher, date and headline of an article checked on the publisher’s site. Tap **Save settings** if you changed any fields. [DashScope web search documentation](https://www.alibabacloud.com/help/en/model-studio/web-search)
3. Optionally enter an Alpha Vantage key on the same screen for US closing prices. Both keys use Android SecureStore. Share quantities, individual cost bases and dollar position values are calculated on the phone. Chat sends your question and recent conversation to the configured AI provider, together with relevant reporting, market observations, and relative portfolio weights when needed.
4. Choose **Portfolio → Add holding** or **Watchlist → Add stock**. Select a verified listing before entering a quantity and average purchase price. Examples include META, NVDA, BYDDY on OTC, SAP-DE on Xetra and ASML-NL in Amsterdam. An empty installation has no assumed positions. Holdings use USD and the watchlist displays each listing in its trading currency.

## Back up or move to another phone

In **Settings → Export encrypted backup**, enter a passphrase twice and choose where Android should save the file. Copy the file somewhere accessible from the replacement phone and keep the passphrase. The backup contains holdings, exact share quantities and average costs, watchlist entries, issuer URLs and saved preferences. API keys, quotes, news caches and chat history are excluded.

On the other phone, open **Settings → Import information**, enter the passphrase and choose the file. Check the holdings and watchlist counts, then tap **Replace and restore**. The app writes the restored data together. A fresh phone also needs your API keys entered in Settings.

## Quotes and briefs

- **Coming up** lists issuer-confirmed events in the next 90 days. Timed events use the phone’s time zone. A date without a published time stays on the issuer’s calendar day.
- Open a holding or watched stock for its **Latest earnings report**. Signal.ai selects one official report and shows its publication date. Tap the source to read it or **Summarize with Qwen** for revenue, margins and guidance supported by readable HTML or a text PDF.
- Adding a holding or watched stock starts an issuer lookup. For an unknown issuer, Signal.ai checks company records and uses Qwen web search to find an official investor-relations page. Confirmed links are saved on the phone and shown under **Settings → Issuer sources**, where you can override a link. With a contact email under **Settings → SEC filings**, Signal.ai can show the latest earnings-related SEC filing when an issuer page is unavailable. The stock page displays one report. XIACY and BYDDY also use Xiaomi and BYD filings on HKEX. These checks use no Alpha Vantage requests. [SEC public submissions API](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)

- The portfolio lists holdings by position value. Swipe left on **Portfolio value** or tap **Heatmap**. Signal.ai remembers which view you last used. Each tile’s area shows the holding’s share of priced portfolio value. Larger gains appear darker green and larger losses darker red. Small holdings have tappable labels inside the heatmap card.
- Enable **Private mode** in Settings to conceal the portfolio and overnight totals and their gains or losses. Tap an amount to reveal the totals. Tapping **overnight · at close ›** opens the holding-by-holding breakdown directly, even with the card masked. Leaving Portfolio or sending Signal.ai to the background hides the totals again.

- Every cold open and return to foreground starts a refresh. Concurrent requests share the current refresh. CNBC supplies batched regular-session trades, currency and their actual market timestamps. A delayed or infrequently traded OTC security may have an older last trade. Read the observation time below the quote.
- On a quick reopen, quotes refresh and a completed foreground news search stays fresh for 15 minutes. Pull to refresh to check for headlines immediately. Changes to the holdings, news mode or search topics trigger a new search.
- The app checks an alternate structured quote source for missing or older intraday observations. Qwen can search for CNBC, Yahoo Finance or Nasdaq listing pages when ordinary lookups fail to establish freshness. The app verifies the exact listing and independently reads published numeric fields. It preserves the most recent verified observation. Daily closes have an explicit date. Market data availability depends on the exchange and source.
- Alpha Vantage's free quote is a daily close. The app reserves each Alpha request before sending and enforces at most 25 attempts per rolling 24 hours on this install. Ordinary batched intraday refreshes use zero Alpha requests. [Alpha Vantage quote reference](https://www.alphavantage.co/documentation/#latestprice)
- The session value uses each open listing’s latest verified regular-session trade. Outside regular hours it uses a verified overnight trade for the session when available. Holdings without an applicable trade use the last known close. Tap the counts below the value to see each holding’s price, shares and contribution. The gain/loss compares the same shares against their closing baselines. A missing price is identified by ticker and withholds the basket total.
- Choose **Settings → News sources** and tap **Save settings**. **Normal**, the fresh-install default, includes business, industry and investing coverage. **Flexible** also admits relevant independent blogs, public social posts and foreign-language articles translated into English. Both search by issuer and ticker and use a rolling 48-hour window, prioritizing newer relevant stories. Tap **Show more** under a stock to expand its coverage. **Strict** keeps its established newsroom and official-release filter. Saved briefs and searches respect the selected mode.
- Open a holding or watchlist entry and tap **Analyze Stock** for recent company news and sourced technical performance. The analysis covers the latest regular session, five trading sessions and the year to date, with the observed dates. Where available it also shows the session range and the 20-session moving average.
- **Analyze my portfolio** explains which holdings drove the session, which offset the move, and where industry exposure overlaps. It uses verified reporting for company developments. A compact summary underneath shows portfolio value, session P/L, the three largest holdings and industry weights as a share of priced holdings. Classifications come from the issuer’s listing on Yahoo Finance. Holdings without a verified classification appear as unclassified. A short pricing note identifies partial coverage when relevant.
- All news modes accept reporting from outlets including The Wall Street Journal, Bloomberg, Financial Times, Handelsblatt and Les Echos, alongside SEC filings and central-bank releases. Normal and Flexible also search Investing.com company and earnings feeds and Yahoo Finance partner reporting. Syndicated articles show the originating publisher when available.
- Chat checks quotes before answering. If a provider cannot return a newer trade, portfolio analysis can use the last verified price saved for that listing and shows its observation date. As the reply streams, scrolling stops when the beginning of the reply reaches the top of the chat. Scroll to read at your own pace. Tap the source count for publishers, headlines and links. Tap **Discuss in Chat** beside a story or paste a supported article link. If the original is restricted, Chat searches for accessible coverage of the same event. Changing news mode or tapping **New chat** clears the conversation.
- Reinstalling after uninstalling starts a fresh portfolio. To keep local data when updating, install the new APK over the old one using the same signing identity.

## Background refresh

**Daily background refresh** is enabled by default. Open the app once after installation or update to schedule it. Signal.ai asks Android to run the first refresh around 5 am on the phone’s local clock and repeat about every 24 hours. Android can shift the time when the phone is offline, low on battery, idle or restricted. Saved results display on open, and quotes refresh again. The background run uses public quote sources and can use the saved Qwen configuration for news. It uses zero Alpha Vantage calls. [Android background scheduling](https://developer.android.com/develop/background-work/background-tasks/persistent/getting-started/define-work)

In **Settings → Daily background refresh**, check the last successful run or turn it off and tap **Save settings**. Open Signal.ai once after a force stop. Under **Refresh arriving late?**, you can open Signal.ai’s Android settings to check its battery policy. Some phones also have a **Background autostart** switch for individual apps. [Xiaomi’s instructions](https://www.mi.com/uk/support/faq/details/KA-507608/)

## Build and verify

Install dependencies with `npm ci`. Use Node 22.18 or newer for the built-in TypeScript tests. Run `npm run typecheck`, `npm run lint` and `npm test`.

On Windows, set `JAVA_HOME` to a full JDK 17 and `ANDROID_HOME` to an SDK with Android 36, build-tools 36.0.0, NDK 27.1.12297006 and CMake 3.22.1. Run `./scripts/build-android.ps1` from PowerShell. The script generates the native project if needed, embeds the JavaScript and produces `artifacts/Signal.ai.apk`. It verifies the final APK signature.

The script keeps the personal update keystore under `%LOCALAPPDATA%/SignalBuild/signing`. The password is protected for the current Windows user with DPAPI. Preserve access to that signing identity for updates.
