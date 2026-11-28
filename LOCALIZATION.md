# BaiBai Book: English localization

Based on upstream 1.3.5, commit `0a3a1cdfe92bf5ff1b822b6b6588cb694090d0da`.

Version 1.3.5 includes full-condition replacement and legacy replay fixes, per-character knowledge lists, server-proxied query rewriting, shared prompt rules, more reliable NPC locations, optional location descriptions, and clearable NPC fields. The English interface, prompts, compatibility readers, and layout overrides are retained. All seven custom commits through e6272fa are preserved, including NPC Codex actor ownership, source-bound scene presence, scene preparation/Turn Queue, timestamp handling, and embedding reliability.

## Install the built extension

The English fork can be installed through SillyTavern's extension installer with `https://github.com/fadust/ST-BaiBai-Book`. It includes the built `dist/` files; no local build is needed. To replace an existing installation manually, follow the steps below.

1. Close SillyTavern and back up its data directory.
2. Extract the supplied ZIP into the same `third-party/ST-BaiBai-Book` extension directory used by the original. The folder must directly contain `manifest.json` and `dist/`.
3. Replace the original extension files with this build, then restart SillyTavern and refresh the browser.
4. Enable **BaiBai Book · Memory Engine** in Settings. Existing chat memory and settings use the same storage keys.

Do not enable the Chinese original and English build simultaneously: they share storage and generation hooks. Do not install the GitHub upstream URL expecting an English build; it serves the original version.

## Coverage

The English catalog covers UI text, dialogs, settings, tooltips, notifications, error messages, macro descriptions, and the six prompt/protocol text files. It also covers inline summary rules, batch summaries, NPC affinity and tracking, protagonist profiles, inventory, plans, life details, timeline instructions, compression, query rewriting, and injected context.

Generated descriptive memory and retrieval queries default to English. Proper names, verbatim evidence, JSON keys, enum values, variable paths, XML tags, and macros retain their original meaning and spelling. The five-query `INTENT:` / `Q:` protocol remains intact.

Every summary path explicitly requires English output, including single-message summaries, batch summaries, and both compression levels. The rule is repeated in the final generation checklist and applies even when source material, previous memories, or a custom template requests another language. Custom template text remains stored verbatim. Existing Chinese summaries are preserved; refresh after installing, then use the summary's regenerate action to replace one with a fresh English summary.

Batch summarize runs the full single-message extraction sequentially, so inventory, locations, NPCs, plans, and variables are recorded alongside summaries. Upstream's cheaper summary-only batch path omitted those fields. This English build uses one request per message and can cancel between messages. On the Summaries page, **Rebuild memory** repairs existing summary-only leaves by regenerating from the original story, oldest first. It retains leaf IDs and replaces a leaf only after a successful request; affected compressed parents are invalidated and eligible compression is rebuilt. Back up the chat before rebuilding if you want to retain the old generated wording.

English summary budgets are measured in words, with matching character ceilings of 2,100 for detailed and 1,050 for concise summaries. Higher-level compression counts input words rather than characters; its original ratios remain unchanged. This avoids applying Chinese character budgets to English prose.

English layout overrides live in `localization/layout.css`. Character and situation labels reserve space for English words, message editors use wider labels, and navigation, toolbars, dialogs, and settings controls wrap on narrow screens. Inline descriptive labels include spacing after colons. These styles are included in both the main book and message-panel shadow roots.

## Saved-data compatibility

There is no saved-chat translation or schema migration. Existing `baibai_book` settings, `bbs_leaf` message extras, chat metadata, IDs, variable keys, and public interfaces stay unchanged. Unicode character names and custom variable paths are not rewritten.

Item and variable annotations accept both their legacy Chinese verbs and the English verbs. Newly generated annotations use English. Variable removals are written as `Removed`; the `Delete` lines written by earlier English builds are still recognized, hidden and replaced on rewrite. Chinese date and age readers remain available; the age reader also accepts English forms such as `20 years old` and `about 20`.

An exact saved copy of any of the five current upstream default templates, or the previous 1.3.2 summary/compression defaults, is recognized without changing the stored text, including Windows line endings. Runtime requests and the prompt editor use the English built-in version. Customized templates, summaries, notes, variable meanings, lorebooks, character cards, and past chats remain as written; use **Restore default** in the prompt editor if you want to replace a customized Chinese template.

## Build and verify

Requires the same Node version as upstream Vite (Node 20.19+ or 22.12+).

```sh
npm install --ignore-scripts --package-lock=false
npm test
npm run test:english
npm run build
```

The resulting `dist/index.js`, `dist/index.css`, and source map are ready to copy to the extension directory. No translation service or localization network request runs in the extension. The original runtime dependencies are unchanged.

The upstream type check currently reports missing Node type declarations in its Vite config. Upstream 1.3.5 retires new `conditionPatch` output while retaining legacy replay. The English source check validates all transformed TS/Vue syntax; the remaining existing type errors are documented rather than changed as part of localization.

## Merge future upstream updates

All translation data and compatibility logic live in `localization/`. `vite.english.config.mjs` applies them at build time. Translation remains a build-time layer. Custom continuity integration changes also exist in `src/`; preserve the commits listed above when merging.

1. Merge the next upstream commit using Git, preserving `localization/`, the English Vite config, and the English build commands.
2. Run `npm install --ignore-scripts --package-lock=false` if upstream dependencies changed.
3. Run `node localization/extract.mjs` to add new literal entries while retaining existing translations. Fill any empty entries in `localization/en.json`.
4. Review `localization/preserved.json`: its Chinese strings are legacy parser/discriminator tokens, not untranslated UI. New preservation exceptions require a compatibility reason.
5. Run `npm test`, `npm run test:english`, and `npm run build`. Checked source patches intentionally fail if their upstream anchors changed.
6. Distribute the rebuilt English `dist/` and manifest together.

The one-click upstream updater is blocked in this English build because it would install the Chinese bundle without rebuilding the localization. Version checks remain available.

The generated source map points at upstream source; build-time translation edits do not provide a separate mapping for translated literal columns.

## Verification limits

Automated checks cover translation coverage, TS/Vue syntax, identifier and schema-key stability, macro names, prompt structure, explicit English output rules, Unicode data, bilingual annotation readers, and timeline display. Live installation and UI checks are recorded in localization/LIVE-TEST.md. Model output quality and layout on every mobile theme require separate checks.
# Latest stable scene before generation

With automatic summaries enabled, the generation interceptor waits for the latest completed assistant reply's summary and refreshed memory injection. Previously it could release generation as soon as that summary started, leaving the next story prompt with an older scene. Regenerate/swipe still skip the reply being rewritten; quiet, continue and impersonation keep their existing behavior. Retention, saved schemas and Codex actor ownership are unchanged.
Turn Queue can call the same guard through `bbs_prepareTurn` before TunnelVision assembles canon prompts. The normal BaiBai interceptor remains the fallback and performs recall in its usual host stage; preparation does not start another writer.
