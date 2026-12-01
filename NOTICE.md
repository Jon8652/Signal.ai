# Project origins

Signal.ai builds on **Signal**, the React Native and Expo market-intelligence app by Artakarak. The original project provided personalized daily and weekend market briefs, market signals, educational callouts, onboarding and sign-in. It used Alpha Vantage for market data and Supabase Edge Functions for Gemini generation. [Original project at the reference revision](https://github.com/Artakarak/signal-market-intelligence/tree/ec0bac62d04200c7b32b72d67813b033585aa189)

## Inherited material

The upstream copyright notice reads **Copyright (c) 2025 Signal**. Six PNG files in `assets/images/`, including the original logo, and both editor settings files in `.vscode/` match the reference revision. The Signal.ai launcher and splash artwork in `assets/images/signal-ai.png` adapts that logo with an updated wordmark. The project also shares Expo setup and app entry-point history with upstream. Its MIT license covers inherited material wherever it appears, including within a file that has since been edited. [Original MIT license](LICENSES/Upstream-MIT.txt)

## Signal.ai contributions

This edition adds the on-device portfolio and watchlist, value-weighted heatmap, intraday and overnight pricing, and local quote caching. It introduces direct Qwen chat and search, verified company news, issuer discovery and SEC earnings lookup. The personal Android workflows include scheduled background refresh, privacy controls and encrypted backup and restore.

Original contributions to this edition are subject to the rights reservation in the repository license. Dependencies retain their own terms. [Repository license](LICENSE)
