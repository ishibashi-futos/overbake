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
2. リリースに添付された `bake.sigstore.json`（署名付きの来歴。[artifact attestation](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations)）が、
   このリポジトリの `.github/workflows/build.yml` を**そのリリースのタグで**実行して署名されたものである
3. ダウンロードした内容の SHA-256 が、来歴に記録された自分のプラットフォーム向けの値と一致する

GitHub Release の配布ファイルを差し替えても、CI の署名は作れないため更新されません。
署名者にタグを含めて照合するので、古いバージョンの正規のファイルを新しいリリースに見せかけることもできません。

防げないのは、リポジトリに `v*` タグを push できる権限を奪われ、CI で不正なコードをビルドされた場合です。

### 署名の信頼の起点

検証は [Sigstore](https://docs.sigstore.dev/) の公式ライブラリで行います。`gh` は不要で、GitHub 以外への通信もしません。
信頼の起点（認証局と透明性ログの公開鍵）は、[sigstore/root-signing](https://github.com/sigstore/root-signing/blob/main/targets/trusted_root.json) の写しを
`src/update/trusted-root.json` としてバイナリへ埋め込みます。

Sigstore が鍵を切り替えると、古い `bake` は新しい署名を検証できず、更新を中止します。
その場合は下の「手動で検証する」の手順で確認し、入れ直してください。鍵の切り替えが告知されたら、
切り替え前に `trusted-root.json` を更新したバージョンをリリースします。

### 手動で検証する

[GitHub CLI](https://cli.github.com/) があれば、`bake update` を使わずに確認できます。

```bash
gh attestation verify ./bake-linux-x64 --repo ishibashi-futos/overbake \
  --signer-workflow ishibashi-futos/overbake/.github/workflows/build.yml
```

### 対応するバージョン

| 更新前の `bake` | 検証する内容 |
|---|---|
| v0.2.0 以前 | なし |
| v0.3.0 | GitHub が返す SHA-256 との一致だけ |
| v0.3.0 より後 | 上記の署名と SHA-256 |

v0.3.0 以前からもそのまま更新できます。v0.3.0 以前のリリースには署名がないため、
それより後の `bake update` は、それらを最新として取得しても更新しません。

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
- 署名がない・取得できない・検証できない、SHA-256 が一致しない、または許可していないダウンロード元: `exitCode = 1`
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

`v*` タグを push すると `.github/workflows/build.yml` が次の順に実行します。

1. linux/x64・darwin/arm64・win32/x64 の 3 プラットフォーム分をビルドする
2. 3 つのバイナリに対する来歴に署名し、`bake.sigstore.json` として保存する
3. `scripts/verify-release.ts` で、`bake update` と同じ検証に通ることを確かめる
4. 配布ファイルを揃えた GitHub Release の**下書き**を作る

途中で失敗すると下書きは作られず、利用者には影響しません。

アセット名は `src/update/platform.ts` の `RELEASE_ASSETS`、署名ファイル名とワークフローのパスは
`src/update/attestation.ts` の定数と一致させる必要があり、`test/contract/release.test.ts` が検証します。

### リリース手順

リポジトリでは [immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases) を有効にして使います。
公開した時点でタグと配布ファイルが固定され、以後は追加も差し替えもできません（タイトルとノートは編集できます）。

1. `package.json` の `version` を更新して master に入れる
2. master の CI（Linux / Windows）の成功を確認し、同じコミットを手元の Mac（Apple Silicon）で確認する。
   CI の macOS ジョブはタグの push でしか動かないため、macOS だけの不具合はここで見つける:
   `bun install --frozen-lockfile && zsh scripts/sanity.sh`
3. 確認したコミットに、`version` と同じバージョンのタグを付けて push する:
   `git tag vX.Y.Z && git push origin vX.Y.Z`
4. CI の完了後、[Releases](https://github.com/ishibashi-futos/overbake/releases) にできた下書きのノートを編集する
5. 下書きを公開する

「Draft a new release」の画面から先に公開しないでください。配布ファイルのないリリースが固定され、
そのバージョンは使えなくなります。CI をやり直すと下書きのノートは自動生成の内容に戻るため、ノートは CI の完了後に編集します。
