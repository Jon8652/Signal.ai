# Signal.ai for Android

Track a USD portfolio, see which holdings moved the day, and read a market brief built around the companies you own or follow.

📲 **[Download Signal.ai 1.0.15 for Android (.apk)](https://github.com/Jon8652/Signal.ai/releases/download/v1.0.15/Signal.ai-1.0.15.apk)** · [Release notes and checksum](https://github.com/Jon8652/Signal.ai/releases/tag/v1.0.15)

Open the download on your phone and tap **Install**. If Signal or Signal.ai is already on the phone, tap **Update** to keep your portfolio and settings. If Android asks, allow the browser or file manager you used to install this app.

## First run

1. Open **Settings**, enter your DashScope base URL, model ID and API key, then tap **Save settings**. The default URL is `https://dashscope-intl.aliyuncs.com/compatible-mode/v1`. With `qwen4-max`, try **Test chat** for a basic reply and **Test web search** for a headline, publisher and publication date. [DashScope web search](https://www.alibabacloud.com/help/en/model-studio/web-search)
2. Go to **Portfolio → Add holding**, select the listing and enter your share count and average purchase price. Use **Watchlist → Add stock** to follow a company. Check the exchange when choosing a listing, particularly for OTC names such as BYDDY. Holdings use USD. Watchlist quotes use the listing’s trading currency.
3. Optionally, add an **Alpha Vantage** key for US closing prices or a contact email under **SEC filings** for earnings lookups. The app stores API keys in Android SecureStore.

## 📊 Portfolio and daily brief

- **See your portfolio weights.** Swipe left on **Portfolio value** for the heatmap. Tile area shows each holding’s share of priced portfolio value. Darker green means a larger daily gain and darker red a larger loss. Small holdings have tappable labels in the same card. The app remembers your last view.
- **Check the overnight total.** Tap the counts under the value to see the price, shares and contribution for each holding. During regular trading the card uses verified intraday trades. Outside market hours it uses the session’s overnight trade when available and the last known close otherwise. If a holding has no usable price, the card identifies it and withholds the total.
- **Read news about your companies.** The daily brief brings together market news and coverage of your holdings and watchlist. **Normal** is the default. **Strict** focuses on established newsrooms and official releases. **Flexible** also includes relevant independent blogs, public social posts and foreign-language reporting translated into English. Normal and Flexible look back 48 hours and prioritize newer stories. Change modes in **Settings → News sources**.
- **Follow earnings.** **Coming up** lists confirmed events in the next 90 days. Event times use your phone’s time zone. Open a stock for its **Latest earnings report** and tap the original release or **Summarize with Qwen** for reported revenue, margins and guidance.
- **Ask a follow-up.** **Analyze Stock** covers company news and price performance over the latest session, five trading sessions and the year to date. **Analyze my portfolio** explains what drove the move and shows your largest holdings and industry weights. Use **Discuss in Chat** on a story, then tap the source count under the reply to open its references.

<details>
<summary>Where quotes, headlines and filings come from</summary>

The app checks batched CNBC quotes on open and verifies the exchange, listing and observation time. When a quote is missing or old, it tries another structured source. Qwen search can locate a listing page on CNBC, Yahoo Finance or Nasdaq. The app reads the price from the page’s data. Check the timestamp for infrequently traded stocks, particularly on OTC markets. Ordinary intraday refreshes use no Alpha Vantage calls. If a key is configured, this installation caps Alpha Vantage at 25 attempts per rolling 24 hours. [Alpha Vantage quote reference](https://www.alphavantage.co/documentation/#latestprice)

All news modes include outlets such as Bloomberg, the Financial Times and Handelsblatt. Normal and Flexible also look for Investing.com coverage and Yahoo Finance partner reporting. Pull to refresh for fresh headlines. On a quick reopen, a completed news search is reused for up to 15 minutes. If a story is paywalled or blocked, Chat looks for other coverage of the same event.

Adding a stock starts a search for its official investor-relations page. You can review or override the saved link in **Settings → Issuer sources**. If an issuer page is unavailable, the app can use its latest earnings-related SEC filing. XIACY and BYDDY also map to Xiaomi and BYD filings on HKEX. These lookups use no Alpha Vantage calls. [SEC public submissions API](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)

</details>

## 🔒 Privacy, backups and refresh

Positions, cost bases and preferences stay on your phone, along with quotes and up to 30 briefs per news mode. Chat sends your question, recent conversation and relevant source material to your configured AI provider. Portfolio questions can also include relative holding weights. Enable **Private mode** to hide portfolio and overnight totals and their gains or losses. Tap to reveal them. The app follows Android’s light or dark theme.

**Moving phones?** In **Settings → Export encrypted backup**, choose a passphrase and save the file. On the new phone, open **Settings → Import information**, enter the passphrase, choose the file, review the counts and tap **Replace and restore**. The backup includes holdings, quantities, average costs, watchlist, issuer URLs and preferences. Enter API keys again on the new phone. Quotes, news caches and chat history are excluded.

**Daily background refresh** is enabled by default. Open the app once to schedule a refresh for around 5 am local time each day. Android can delay it when the phone is idle, offline or conserving battery. Check the last successful run in **Settings → Daily background refresh**. Under **Refresh arriving late?** you can check battery settings and, on supported phones, background autostart. Background runs use no Alpha Vantage calls. [Android background scheduling](https://developer.android.com/develop/background-work/background-tasks/persistent/getting-started/define-work) · [Xiaomi autostart settings](https://www.mi.com/uk/support/faq/details/KA-507608/)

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
