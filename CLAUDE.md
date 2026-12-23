## Overview

Bun 製 TypeScript による型補完で快適に書けるタスクランナー。

## Reference

- 設計情報: `@docs/design.md`

## 作業ルール

- コードは常にメンテナンス製とテスト容易性を最も重要視する
- 時間の節約・開発スループットよりも、確実とトレーサビリティを優先する
- 後方互換性や例外処理のために処理を複雑にせず、シンプルで唯一の正解のために `DRY` な実装を行う

## Folder Rule

- `@src/ `- Bunのコード本体
- `@test/` - テストコードを格納する

## ツールチェーン

- フォーマットと Lint は Bun 内蔵の `bun fmt` / `bun lint` に統一する。設定は `bunfig.toml` のみに置き、Biome / Prettier / ESLint などは追加しない
- コマンドは `Bakefile.ts` の `fmt` / `lint` を使う。自動整形は `bun fmt --no-script --no-config`
- Bun のバージョンは `mise.toml`・CI の `setup-bun`・`@types/bun` で一致させる
- これらは `test/contract/toolchain.test.ts` が検証する

## Definition of Done

- `scripts/sanity.sh` を実行し、型エラー・フォーマット・Lint・全件テストが全てパスすること
