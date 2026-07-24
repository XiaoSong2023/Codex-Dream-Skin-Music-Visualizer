# Third-party notices

## Codex Dream Skin

This repository is derived from
[Fei-Away/Codex-Dream-Skin](https://github.com/Fei-Away/Codex-Dream-Skin).
The original project and this repository's independently authored software
changes are distributed under the MIT License unless a file or section states
otherwise.

Codex Dream Skin is an unofficial customization project. It is not affiliated
with, endorsed by, or sponsored by OpenAI. OpenAI, Codex, and related product
names, logos, binaries, and trade dress remain the property of their
respective owners.

## Sonic Topography visualizer

The `Sonic Topography · 声学地形` background is a non-commercial adaptation
inspired by
[yin-yizhen/sonic-topography](https://github.com/yin-yizhen/sonic-topography).

Copyright (c) 2026 Sonic Topography contributors.

The upstream **Non-Commercial Learning License** permits learning, research,
and personal non-commercial use. Without the copyright holder's explicit
written permission, it may not be used for commercial projects,
performances, exhibitions, paid services, resale, advertising, sublicensing,
or other profit-making activities. Copyright and license notices must remain.

The corresponding files in this repository are:

- `windows/assets/music-visualizer.js`
- `windows/assets/visualizer-skin.css`
- `windows/presets/preset-sonic-topography/`
- visualizer-specific integration in the Windows injector and tray scripts

Those files and derivative portions remain subject to the upstream
non-commercial restriction and are not relicensed under the root MIT License.
The adaptation does not include upstream account login, cookies, analytics,
music search, or player services.

## Bundled SoundCard source

The Windows audio bridge includes the Python
[SoundCard](https://github.com/bastibe/SoundCard) package source and its
license under `windows/scripts/vendor/`. Its own license governs those files.

## Bundled ws source

The Windows injector includes the MIT-licensed
[ws](https://github.com/websockets/ws) WebSocket client under
`windows/scripts/vendor/ws/`. Its license is preserved alongside the
vendored source. The stable client replaces Node's experimental built-in
WebSocket for the long-running local CDP connection.

## User-supplied and preview artwork

User-supplied wallpapers, character likenesses, franchise material,
trademarks, and preview images are not covered by the software license.
Redistributors are responsible for verifying the rights to every bundled
artwork asset.
