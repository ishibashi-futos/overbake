# `bake update` — 自己更新

`bake update` は GitHub Releases の最新リリースを取得し、現在のプラットフォーム向けアセットを
ダウンロードして、実行中の `bake` バイナリ（`process.execPath`）自身を置き換えます。

## 使い方

```bash
bake update          # 最新版を確認し、新しければダウンロードして置き換える
bake update --check  # 確認のみ。ダウンロード・置き換えは行わない
bake update --force  # 同一/新しいバージョンでも再インストールする
```

## 対応プラットフォーム

現在の `process.platform` / `process.arch` の組み合わせから、ダウンロードするアセット名を決定します。

| platform/arch | アセット名 |
|---|---|
| linux/x64 | `bake-linux-x64` |
| darwin/arm64 | `bake-darwin-arm64` |
| win32/x64 | `bake-windows-x64.exe` |

上記以外の組み合わせは非対応で、`exitCode = 2` で終了します。

## ダウンロードの検証

バイナリを置き換える前に次を確認します。1 つでも満たさなければ、既存のバイナリを変更せずに `exitCode = 1` で終了します。

1. ダウンロード URL が HTTPS で、ホストが `github.com` / `objects.githubusercontent.com` /
   `release-assets.githubusercontent.com` のいずれかである（リダイレクト先のホストは確認しません）
2. 期待する SHA-256 を取得できる。次の順に探します
   1. GitHub Releases API がアセットごとに返す `digest`
   2. 同じリリースに添付された `<アセット名>.sha256`、`checksums.txt`、`SHA256SUMS`、`SHA256SUMS.txt`
3. ダウンロードした内容の SHA-256 が期待値と一致する

`digest` は [GitHub がアップロード時に自動計算する値](https://github.blog/changelog/2025-06-03-releases-now-expose-digests-for-release-assets/)
なので、リリース側でチェックサムファイルを用意する必要はありません。

この検証で分かるのは、ダウンロード中の破損や差し替えです。期待値も同じ GitHub Release から取得するため、
リリース自体が改ざんされた場合は検出できません。v0.2.0 以前の `bake update` はこの検証を行いません。

## 置き換え方式

一時ディレクトリを置き換え先と同一ディレクトリに作り、検証済みのバイナリをその中へ書き出します（`rename` はファイルシステムをまたぐと
原子的でなくなる/`EXDEV` になるため）。

- **Unix**: `rename` は原子的なため、一時ファイルを直接ターゲットへ `rename` するだけで置き換えられます。
  実行中のバイナリであっても安全に置換でき、旧 inode は開いたまま残ります。
- **Windows**: 実行中の `.exe` へは上書き `rename` ができません。そのため次の順で置換します。
  1. 旧ファイルを `<binary>.old-<pid>` へ `rename`（退避）
  2. 新ファイルをターゲットの位置へ配置
  3. 新ファイルの配置に失敗した場合は、退避した旧ファイルを元の位置へ `rename` し直してロールバックする

  退避ファイルは実行中ロックにより削除できないことがあります。その場合は次回 `bake update` 実行時に
  同一ディレクトリの `<binary>.old-*` を掃除します。

## バージョン比較

リリースタグは `vX.Y.Z` 形式である前提の最小比較です。完全な SemVer 2.0 の prerelease 順序は実装せず、
数値トリプル（`X.Y.Z`）が同値の場合のみ prerelease の有無で比較します。prerelease 付きのバージョン
（例: dev ビルドの `0.1.0-dev`）は、同じ数値トリプルのリリース版より古いものとして扱います。

## 終了コード / エラー時の挙動

- ネットワーク失敗・リリース未公開・アセット欠落: `exitCode = 1`
- 期待する SHA-256 がない・取得できない・一致しない、または許可していないダウンロード元: `exitCode = 1`
- 非対応プラットフォーム: `exitCode = 2`
- `bun src/cli/main.ts update` のように、単体バイナリ以外から実行した場合: `exitCode = 2`
  （`process.execPath` が Bun 本体を指すため、置き換えを拒否します。`--check` は使えます）
- バイナリの置換に書き込み権限がない場合: 権限不足であることを伝えるエラーメッセージを表示し、
  `exitCode = 1` で終了します

### ネットワークエラーの原因を調べる

通信に失敗すると、接続先と原因（Bun の `fetch` が返したメッセージとエラーコード）を表示します。

```text
ネットワークエラー: 最新リリースを取得できませんでした
  接続先: https://api.github.com/repos/ishibashi-futos/overbake/releases/latest
  原因: self signed certificate (DEPTH_ZERO_SELF_SIGNED_CERT)
  プロキシ設定: HTTPS_PROXY
```

`プロキシ設定` は、プロキシを指定する環境変数があるときだけ、その変数名を表示します。
URL は認証情報を含むことがあるため表示しません。

| 原因に含まれる文字列 | 意味 | 確認すること |
|---|---|---|
| `CERT` / `certificate` | 証明書を検証できない（社内 CA など） | 環境変数 `NODE_EXTRA_CA_CERTS` に CA 証明書（PEM）のパスを指定する |
| `ENOTFOUND` | ホスト名を解決できない | DNS。メッセージ中のホスト名がプロキシのものなら、プロキシの設定 |
| `ECONNREFUSED` | 接続を拒否された | `プロキシ設定` が表示されていれば、プロキシのホストとポート |
| `ERR_PROXY_TUNNEL` | プロキシが中継を拒否した（407 は認証が必要） | プロキシの認証情報と許可リスト |
| `ECONNRESET` | 通信の途中で切断された | プロキシやファイアウォールの制限 |

## リリース側の仕組み

`v*` タグを push すると `.github/workflows/build.yml` が起動し、linux/x64・darwin/arm64・win32/x64 の
3 プラットフォーム分のバイナリをビルドして GitHub Release に添付します。ここで使うアセット名は
`src/update/platform.ts` の `ASSET_LINUX_X64` / `ASSET_DARWIN_ARM64` / `ASSET_WINDOWS_X64` と
一致させる必要があります。
